import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  cashMovements,
  cashSessions,
  payments,
  products,
  refunds,
  saleAllocations,
  saleLines,
  sales,
  sites,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { computeCogs, computeLineAmounts, convertSaleQtyToStockQty, validateSaleQty } from '@/lib/money';
import { recordAudit } from './audit.service';
import { getApplicablePrice } from './pricing.service';
import {
  consumePromotionQuota,
  findApplicablePromotion,
  recordPromotionUsage,
  reversePromotionUsages,
} from './promotion.service';
import { findOpenSessionForSeller } from './cash.service';
import { fail, ok, type Result } from './result';
import {
  allocateFromLots,
  applyBalanceDelta,
  checkLowStock,
  nextReference,
  recordMovement,
  restoreToLots,
} from './stock.service';

const saleSchema = z.object({
  siteId: z.uuid(),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY']),
  idempotencyKey: z.string().trim().min(8, 'Clé d’idempotence requise.').max(120),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        // Quantité dans l'unité de VENTE de la ligne : pièces entières si
        // PIECE, grammes entiers si KG. `unit` absent = unité de stock du
        // produit (compatibilité anciens clients) ; jamais devinée depuis
        // une ligne précédente.
        qty: z.number().int().min(1, 'Quantité invalide.').max(50_000_000),
        unit: z.enum(['PIECE', 'KG']).optional(),
      })
    )
    .min(1, 'Au moins un produit est requis.'),
});

export type CreateSaleResult = {
  saleId: string;
  reference: string;
  netTotalFcfa: number;
  duplicate: boolean;
};

/**
 * Validation d'une vente — opération atomique.
 *
 * Dans une seule transaction PostgreSQL :
 *  1. contrôle de permission et d'établissement ;
 *  2. idempotence (une même requête ne crée jamais deux ventes) ;
 *  3. prix central + promotion applicable (quota consommé atomiquement) ;
 *  4. consommation FEFO/FIFO des lots et décrémentation du stock ;
 *  5. ligne de vente, allocations de lots, paiement, mouvement de caisse ;
 *  6. détection du seuil d'alerte.
 */
export async function createSale(actor: Actor, input: unknown): Promise<Result<CreateSaleResult>> {
  const parsed = saleSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Vente invalide.');

  try {
    assertPermission(actor, 'SALE_CREATE', parsed.data.siteId);
  } catch (error) {
    return fail((error as Error).message);
  }

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;

      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, parsed.data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site) throw new BusinessRuleError('Établissement introuvable.');
      if (site.type !== 'SHOP') throw new BusinessRuleError('L’entrepôt central n’a pas de caisse commerciale.');

      // Idempotence : la vente existante est renvoyée telle quelle.
      const [existing] = await txDb
        .select()
        .from(sales)
        .where(
          and(
            eq(sales.organizationId, actor.organizationId),
            eq(sales.idempotencyKey, parsed.data.idempotencyKey)
          )
        )
        .limit(1);
      if (existing) {
        return ok({
          saleId: existing.id,
          reference: existing.reference,
          netTotalFcfa: existing.netTotal,
          duplicate: true,
        });
      }

      const session = await findOpenSessionForSeller(txDb, actor.id);
      if (!session) throw new BusinessRuleError('Ouvrez votre caisse avant d’enregistrer une vente.');
      if (session.siteId !== site.id) {
        throw new BusinessRuleError('Votre caisse ouverte appartient à un autre établissement.');
      }

      const reference = await nextReference(txDb, {
        table: 'sales',
        prefix: 'VTE',
        organizationId: actor.organizationId,
      });

      const [sale] = await txDb
        .insert(sales)
        .values({
          organizationId: actor.organizationId,
          reference,
          siteId: site.id,
          sellerId: actor.id,
          cashSessionId: session.id,
          paymentMethod: parsed.data.paymentMethod,
          subtotalNormal: 0,
          discountTotal: 0,
          netTotal: 0,
          totalCogs: 0,
          idempotencyKey: parsed.data.idempotencyKey,
          createdBy: actor.id,
        })
        .returning({ id: sales.id });
      if (!sale) throw new BusinessRuleError('Création de la vente impossible.');

      let subtotalNormal = 0;
      let discountTotal = 0;
      let netTotal = 0;
      let totalCogs = 0;
      const soldProducts: string[] = [];

      for (const item of parsed.data.items) {
        const [product] = await txDb
          .select()
          .from(products)
          .where(and(eq(products.id, item.productId), eq(products.organizationId, actor.organizationId)))
          .limit(1);
        if (!product) throw new BusinessRuleError('Produit introuvable.');
        if (!product.isActive) throw new BusinessRuleError(`Le produit ${product.name} est désactivé.`);

        // Unité de vente de CETTE ligne : choix explicite du vendeur, sinon
        // l'unité de stock canonique du produit. Qty validée selon l'unité
        // (pièces entières obligatoires en PIECE, grammes en KG).
        const saleUnit = item.unit ?? (product.stockUnit === 'KG' ? 'KG' : 'PIECE');
        validateSaleQty(item.qty, saleUnit);

        const normalUnitPrice = await getApplicablePrice(txDb, product.id, saleUnit);
        if (normalUnitPrice <= 0) {
          throw new BusinessRuleError(
            `Aucun tarif ${saleUnit === 'KG' ? 'au kilogramme' : 'à la pièce'} applicable pour ${product.name} : contactez le propriétaire.`
          );
        }

        // Rapprochement physique : quantité de stock réellement décrémentée,
        // dans l'unité de stock canonique (conversion cross-unit via le poids
        // de référence mesuré ; refusée si ce poids n'est pas configuré).
        const stockQty = convertSaleQtyToStockQty({
          qty: item.qty,
          saleUnit,
          stockUnit: product.stockUnit,
          referenceWeightGramsPerPiece: product.referenceWeightGramsPerPiece,
        });

        const promotion = await findApplicablePromotion(txDb, {
          siteId: site.id,
          productId: product.id,
          categoryId: product.categoryId,
          unit: saleUnit,
        });
        if (promotion && promotion.remainingQuota < item.qty) {
          throw new BusinessRuleError(
            `Quota promotionnel restant (${promotion.remainingQuota}) inférieur à la quantité demandée.`
          );
        }

        let discountPerUnit = 0;
        let discountAmount = 0;
        if (promotion) {
          const consumed = await consumePromotionQuota(txDb, {
            actor,
            promotion,
            qty: item.qty,
            normalUnitPrice,
          });
          discountPerUnit = consumed.discountPerUnit;
          discountAmount = consumed.discountAmount;
        }

        const amounts = computeLineAmounts({
          qty: item.qty,
          unit: saleUnit,
          normalUnitPrice,
          discountPerUnit,
        });

        // Stock physique : décrémentation de la quantité CONVERTIE sur les
        // lots, jamais de stock négatif, jamais de double consommation.
        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: site.id,
          productId: product.id,
          availableDelta: -stockQty,
          touchOut: true,
        });
        const allocations = await allocateFromLots(txDb, {
          siteId: site.id,
          productId: product.id,
          qty: stockQty,
        });
        const cogs = computeCogs(allocations, product.stockUnit);

        const [line] = await txDb
          .insert(saleLines)
          .values({
            saleId: sale.id,
            productId: product.id,
            productNameSnapshot: product.name,
            unit: saleUnit,
            qty: item.qty,
            normalUnitPrice,
            promotionId: promotion?.promotionId ?? null,
            promotionNameSnapshot: promotion?.name ?? null,
            discountPerUnit,
            finalUnitPrice: amounts.finalUnitPrice,
            lineTotalNormal: amounts.lineTotalNormal,
            lineDiscountTotal: amounts.lineDiscountTotal,
            lineTotal: amounts.lineTotal,
            cogs,
          })
          .returning({ id: saleLines.id });
        if (!line) throw new BusinessRuleError('Création de la ligne de vente impossible.');

        for (const allocation of allocations) {
          await txDb.insert(saleAllocations).values({
            saleLineId: line.id,
            lotId: allocation.lotId,
            lotCode: allocation.lotCode,
            qty: allocation.qty,
            unitCost: allocation.unitCost,
          });
          await recordMovement(txDb, {
            organizationId: actor.organizationId,
            productId: product.id,
            lotId: allocation.lotId,
            sourceSiteId: site.id,
            qty: allocation.qty,
            unit: product.stockUnit,
            type: 'SALE',
            businessRef: reference,
            note: `Vente ${reference} — lot ${allocation.lotCode}.`,
            createdBy: actor.id,
          });
        }

        if (promotion) {
          await recordPromotionUsage(txDb, {
            promotionId: promotion.promotionId,
            saleId: sale.id,
            saleLineId: line.id,
            productId: product.id,
            siteId: site.id,
            qty: item.qty,
            unit: saleUnit,
            discountAmount,
          });
        }

        subtotalNormal += amounts.lineTotalNormal;
        discountTotal += amounts.lineDiscountTotal;
        netTotal += amounts.lineTotal;
        totalCogs += cogs;
        soldProducts.push(product.id);
      }

      await txDb
        .update(sales)
        .set({ subtotalNormal, discountTotal, netTotal, totalCogs })
        .where(eq(sales.id, sale.id));

      await txDb.insert(payments).values({
        saleId: sale.id,
        cashSessionId: session.id,
        method: parsed.data.paymentMethod,
        amount: netTotal,
        createdBy: actor.id,
      });

      await txDb.insert(cashMovements).values({
        sessionId: session.id,
        type: parsed.data.paymentMethod === 'CASH' ? 'CASH_SALE' : 'MOBILE_MONEY_SALE',
        amount: netTotal,
        reference,
        note: `Vente ${reference}`,
        createdBy: actor.id,
      });

      await txDb
        .update(cashSessions)
        .set(
          parsed.data.paymentMethod === 'CASH'
            ? { expectedCash: session.expectedCash + netTotal }
            : { mobileMoneyTotal: session.mobileMoneyTotal + netTotal }
        )
        .where(eq(cashSessions.id, session.id));

      for (const productId of soldProducts) {
        await checkLowStock(txDb, {
          organizationId: actor.organizationId,
          siteId: site.id,
          productId,
        });
      }

      await recordAudit(
        {
          actor,
          action: 'SALE_COMPLETED',
          entityType: 'sale',
          entityId: sale.id,
          summary: `Vente ${reference} : ${netTotal} FCFA (${parsed.data.paymentMethod}).`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ saleId: sale.id, reference, netTotalFcfa: netTotal, duplicate: false });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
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
        // Restauration dans l'unité de STOCK : somme des allocations réelles
        // (la quantité vendue peut être dans l'autre unité de tarification).
        const restoredStockQty = allocations.reduce((sum, allocation) => sum + allocation.qty, 0);
        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: sale.siteId,
          productId: line.productId,
          availableDelta: restoredStockQty,
        });

        const [lineProduct] = await txDb
          .select({ stockUnit: products.stockUnit })
          .from(products)
          .where(eq(products.id, line.productId))
          .limit(1);

        for (const allocation of allocations) {
          await recordMovement(txDb, {
            organizationId: actor.organizationId,
            productId: line.productId,
            lotId: allocation.lotId,
            destinationSiteId: sale.siteId,
            qty: allocation.qty,
            unit: lineProduct?.stockUnit ?? line.unit,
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
