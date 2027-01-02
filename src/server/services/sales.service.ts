import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  cashMovements,
  cashSessions,
  inventoryCartons,
  products,
  refunds,
  saleAllocations,
  saleCartonAllocations,
  saleLines,
  sales,
  sites,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import {
  reversePromotionUsages,
} from './promotion.service';
import {
  incrementLotWeight,
  returnCartonsToStock,
} from './carton-stock.service';
import { fail, ok, type Result } from './result';
import {
  applyBalanceDelta,
  recordMovement,
  restoreToLots,
} from './stock.service';

export type CreateSaleResult = {
  saleId: string;
  reference: string;
  netTotalFcfa: number;
  duplicate: boolean;
};

/** Ancienne commande conservée uniquement pour retourner un refus explicite. */
export async function createSale(actor: Actor, input: unknown): Promise<Result<CreateSaleResult>> {
  return fail('Seule la vente de cartons entiers physiques pesés sera autorisée dans le nouveau point de vente.');
}

/** Fermeture du POS à prix fixe pendant la migration vers l’encaissement physique. */
export async function createCartonSale(actor: Actor, input: unknown): Promise<Result<CreateSaleResult>> {
  try { assertPermission(actor, 'SALE_CREATE'); } catch (error) { return fail((error as Error).message); }
  return fail('Encaissement suspendu pendant la refonte : le nouveau POS de cartons pesés doit être raccordé. Aucun prix fixe par format n’est accepté.');
}

const refundSchema = z.object({
  saleId: z.uuid(),
  reason: z.string().trim().min(3, 'Motif du remboursement requis.').max(300),
});

/**
 * Remboursement (propriétaire) : opération inverse tracée.
 * Le stock est restauré sur les lots d'origine, le quota promotionnel est
 * recalculé et la vente initiale n'est jamais supprimée ni réécrite.
 */
export async function refundSale(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'SALE_REFUND');
  } catch (error) {
    return fail((error as Error).message);
  }
  if (actor.role !== 'OWNER') return fail('Seul le propriétaire peut valider un remboursement.');
  const parsed = refundSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Remboursement invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [sale] = await txDb
        .select()
        .from(sales)
        .where(and(eq(sales.id, parsed.data.saleId), eq(sales.organizationId, actor.organizationId)))
        .for('update')
        .limit(1);
      if (!sale) throw new BusinessRuleError('Vente introuvable.');
      if (sale.status !== 'COMPLETED') throw new BusinessRuleError('Cette vente est déjà remboursée.');

      const lines = await txDb.select().from(saleLines).where(eq(saleLines.saleId, sale.id));
      for (const line of lines) {
        const allocations = await txDb
          .select()
          .from(saleAllocations)
          .where(eq(saleAllocations.saleLineId, line.id));

        await restoreToLots(
          txDb,
          allocations.map((allocation) => ({ lotId: allocation.lotId, qty: allocation.qty }))
        );

        // Retour des cartons physiques de cette ligne : ils redeviennent
        // disponibles dans la boutique (poids réel préservé, jamais recalculé).
        const cartonRows = await txDb
          .select({
            inventoryCartonId: saleCartonAllocations.inventoryCartonId,
            netWeightGrams: saleCartonAllocations.netWeightGramsSnapshot,
          })
          .from(saleCartonAllocations)
          .where(eq(saleCartonAllocations.saleLineId, line.id));

        const restoredWeightGrams = cartonRows.reduce((sum, row) => sum + row.netWeightGrams, 0);
        if (cartonRows.length > 0) {
          await returnCartonsToStock(txDb, {
            cartonIds: cartonRows.map((row) => row.inventoryCartonId),
            siteId: sale.siteId,
          });
        }

        // Restauration dans l'unité de STOCK : somme des allocations réelles
        // (la quantité vendue peut être dans l'autre unité de tarification).
        const restoredStockQty = allocations.reduce((sum, allocation) => sum + allocation.qty, 0);
        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: sale.siteId,
          productId: line.productId,
          packagingVariantId: line.packagingVariantId,
          availableDelta: restoredStockQty,
          availableWeightDelta: restoredWeightGrams,
        });

        // Poids remis dans les lots d'origine (proportionnel aux cartons
        // retournés de chaque lot).
        const weightByLot = new Map<string, number>();
        if (cartonRows.length > 0) {
          const cartonDetails = await txDb
            .select({
              inventoryCartonId: inventoryCartons.id,
              inventoryLotId: inventoryCartons.inventoryLotId,
              netWeightGrams: inventoryCartons.netWeightGrams,
            })
            .from(inventoryCartons)
            .where(inArray(inventoryCartons.id, cartonRows.map((row) => row.inventoryCartonId)));
          for (const carton of cartonDetails) {
            if (!carton.inventoryLotId) continue;
            weightByLot.set(
              carton.inventoryLotId,
              (weightByLot.get(carton.inventoryLotId) ?? 0) + carton.netWeightGrams
            );
          }
        }
        for (const [lotId, grams] of weightByLot) {
          await incrementLotWeight(txDb, lotId, grams);
        }

        const [lineProduct] = await txDb
          .select({ stockUnit: products.stockUnit })
          .from(products)
          .where(eq(products.id, line.productId))
          .limit(1);

        for (const allocation of allocations) {
          await recordMovement(txDb, {
            organizationId: actor.organizationId,
            productId: line.productId,
            packagingVariantId: line.packagingVariantId,
            lotId: allocation.lotId,
            destinationSiteId: sale.siteId,
            qty: allocation.qty,
            unit: line.packagingVariantId ? 'CARTON' : (lineProduct?.stockUnit ?? line.unit),
            type: 'RETURN_ACCEPTED',
            businessRef: sale.reference,
            note: `Retour conforme — ${parsed.data.reason}`,
            createdBy: actor.id,
          });
        }
      }

      await reversePromotionUsages(txDb, sale.id, actor);

      await txDb.insert(refunds).values({
        saleId: sale.id,
        reason: parsed.data.reason,
        amount: sale.netTotal,
        createdBy: actor.id,
      });

      await txDb
        .update(sales)
        .set({ status: 'REFUNDED', refundReason: parsed.data.reason, refundedAt: new Date() })
        .where(eq(sales.id, sale.id));

      // Sortie de caisse uniquement si la session est encore ouverte : une
      // session clôturée n'est jamais réécrite (rectification tracée séparée).
      const [session] = await txDb
        .select()
        .from(cashSessions)
        .where(eq(cashSessions.id, sale.cashSessionId))
        .limit(1);
      if (session && session.status === 'OPEN') {
        await txDb.insert(cashMovements).values({
          sessionId: session.id,
          type: 'REFUND_OUT',
          amount: sale.netTotal,
          reference: sale.reference,
          note: `Remboursement — ${parsed.data.reason}`,
          createdBy: actor.id,
        });
        if (sale.paymentMethod === 'CASH') {
          await txDb
            .update(cashSessions)
            .set({ expectedCash: Math.max(0, session.expectedCash - sale.netTotal) })
            .where(eq(cashSessions.id, session.id));
        } else {
          await txDb
            .update(cashSessions)
            .set({ mobileMoneyTotal: Math.max(0, session.mobileMoneyTotal - sale.netTotal) })
            .where(eq(cashSessions.id, session.id));
        }
      }

      await recordAudit(
        {
          actor,
          action: 'SALE_REFUNDED',
          entityType: 'sale',
          entityId: sale.id,
          summary: `Vente ${sale.reference} remboursée (${sale.netTotal} FCFA) — ${parsed.data.reason}.`,
          siteId: sale.siteId,
        },
        txDb
      );

      return ok(null);
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
