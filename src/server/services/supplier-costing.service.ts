import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  inventoryLots,
  lotCostComponents,
  supplierDocuments,
  supplierReceiptCostAllocations,
  supplierReceiptCostComponents,
  supplierReceiptLines,
  supplierReceipts,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { fail, ok, type Result } from './result';

/**
 * Coût de revient des réceptions fournisseurs (Phase 7). Les frais annexes
 * réels (transport, douane, manutention, froid…) sont saisis comme
 * COMPOSANTES de la réception : CAPITALIZE les ventile dans les lots —
 * une ligne `lot_cost_components` par lot et le `unit_cost` du lot relevé
 * du prorata par carton (les ventes futures et la valorisation du stock
 * héritent du coût complet ; les COGS déjà figés ne changent jamais) ;
 * EXPENSE les laisse en charges de période suivies en analytique.
 * La ventilation est exacte au FCFA (plus fort reste) et idempotente :
 * une composante déjà ventilée n'est jamais retraitée.
 */

const addComponentSchema = z.object({
  receiptId: z.uuid('Réception invalide.'),
  label: z.string().trim().min(1, 'Libellé requis.').max(160),
  kind: z.enum(['TRANSPORT', 'CUSTOMS', 'HANDLING', 'COLD_STORAGE', 'OTHER']),
  treatment: z.enum(['CAPITALIZE', 'EXPENSE']),
  amountFcfa: z.number().int().positive('Montant positif requis.').max(1_000_000_000_000),
  documentId: z.uuid().optional(),
});

export async function addReceiptCostComponent(
  actor: Actor,
  input: unknown
): Promise<Result<{ componentId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_COSTING_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = addComponentSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Composante invalide.');
  const data = parsed.data;

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [receipt] = await txDb
        .select({ id: supplierReceipts.id, supplierId: supplierReceipts.supplierId, reference: supplierReceipts.reference })
        .from(supplierReceipts)
        .where(and(eq(supplierReceipts.id, data.receiptId), eq(supplierReceipts.organizationId, actor.organizationId)))
        .limit(1);
      if (!receipt) throw new BusinessRuleError('Réception introuvable dans votre organisation.');

      if (data.documentId) {
        const [doc] = await txDb
          .select({ id: supplierDocuments.id, supplierId: supplierDocuments.supplierId })
          .from(supplierDocuments)
          .where(and(eq(supplierDocuments.id, data.documentId), eq(supplierDocuments.organizationId, actor.organizationId)))
          .limit(1);
        if (!doc || doc.supplierId !== receipt.supplierId) {
          throw new BusinessRuleError('Le justificatif ne correspond pas au fournisseur de cette réception.');
        }
      }

      const [inserted] = await txDb
        .insert(supplierReceiptCostComponents)
        .values({
          organizationId: actor.organizationId,
          receiptId: data.receiptId,
          kind: data.kind,
          label: data.label,
          amountFcfa: data.amountFcfa,
          treatment: data.treatment,
          documentId: data.documentId ?? null,
          createdBy: actor.id,
        })
        .returning({ id: supplierReceiptCostComponents.id });
      if (!inserted) throw new BusinessRuleError('Enregistrement de la composante impossible.');
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_COST_COMPONENT_ADDED',
          entityType: 'supplier_receipt',
          entityId: receipt.id,
          summary: `Frais « ${data.label} » ${data.amountFcfa} FCFA (${data.treatment === 'CAPITALIZE' ? 'capitalisé' : 'en charge'}) sur ${receipt.reference}`,
          metadata: { componentId: inserted.id, kind: data.kind, treatment: data.treatment, amountFcfa: data.amountFcfa },
        },
        txDb
      );
      return ok({ componentId: inserted.id });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Enregistrement impossible pour le moment.');
  }
}

const removeComponentSchema = z.object({ componentId: z.uuid('Composante invalide.') });

/** Supprime une composante non encore ventilée (les ventilations sont irréversibles). */
export async function removeReceiptCostComponent(
  actor: Actor,
  input: unknown
): Promise<Result<{ componentId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_COSTING_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = removeComponentSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Composante invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [component] = await txDb
        .select()
        .from(supplierReceiptCostComponents)
        .where(and(eq(supplierReceiptCostComponents.id, parsed.data.componentId), eq(supplierReceiptCostComponents.organizationId, actor.organizationId)))
        .limit(1);
      if (!component) throw new BusinessRuleError('Composante introuvable.');
      if (component.allocatedAt) {
        throw new BusinessRuleError('Cette composante est déjà ventilée dans les lots : suppression impossible.');
      }
      await txDb.delete(supplierReceiptCostComponents).where(eq(supplierReceiptCostComponents.id, component.id));
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_COST_COMPONENT_REMOVED',
          entityType: 'supplier_receipt',
          entityId: component.receiptId,
          summary: `Composante « ${component.label} » supprimée avant ventilation`,
          metadata: { componentId: component.id },
        },
        txDb
      );
      return ok({ componentId: component.id });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Suppression impossible pour le moment.');
  }
}

const allocateSchema = z.object({
  receiptId: z.uuid('Réception invalide.'),
  method: z.enum(['BY_VALUE', 'BY_CARTON', 'EQUAL_LINES']),
});

type AllocationShare = { lineId: string; lotId: string; amountFcfa: number };

/** Répartition exacte au FCFA (plus fort reste), somme = montant ventilé. */
function distributeExact(totalFcfa: number, weights: number[]): number[] {
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  if (totalWeight <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (totalFcfa * w) / totalWeight);
  const floors = raw.map((value) => Math.floor(value));
  let remainder = totalFcfa - floors.reduce((sum, v) => sum + v, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  const shares = [...floors];
  for (const entry of order) {
    if (remainder <= 0) break;
    shares[entry.index] = (shares[entry.index] ?? 0) + 1;
    remainder -= 1;
  }
  return shares;
}

/**
 * Ventile toutes les composantes CAPITALIZE non encore traitées d'une
 * réception VALIDÉE : une écriture par ligne (allocation + composante de
 * lot) et le unit_cost du lot relevé du prorata par carton arrondi.
 * Idempotent : un second appel sans nouvelle composante ne fait rien.
 */
export async function allocateReceiptCosts(
  actor: Actor,
  input: unknown
): Promise<Result<{ allocatedComponents: number; capitalizedFcfa: number; method: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_COSTING_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = allocateSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Ventilation invalide.');
  const { receiptId, method } = parsed.data;

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [receipt] = await txDb
        .select()
        .from(supplierReceipts)
        .where(and(eq(supplierReceipts.id, receiptId), eq(supplierReceipts.organizationId, actor.organizationId)))
        .limit(1);
      if (!receipt) throw new BusinessRuleError('Réception introuvable dans votre organisation.');
      if (receipt.status !== 'VALIDATED') {
        throw new BusinessRuleError('Seules les réceptions validées peuvent être ventilées dans les lots.');
      }

      const lines = await txDb
        .select()
        .from(supplierReceiptLines)
        .where(eq(supplierReceiptLines.receiptId, receiptId));
      if (lines.length === 0 || lines.some((line) => !line.lotId)) {
        throw new BusinessRuleError('Les lignes de cette réception n’ont pas toutes leur lot.');
      }

      const weights =
        method === 'BY_VALUE'
          ? lines.map((line) => line.qtyCartons * line.unitCostFcfa)
          : method === 'BY_CARTON'
            ? lines.map((line) => line.qtyCartons)
            : lines.map(() => 1);
      if (weights.reduce((sum, w) => sum + w, 0) <= 0) {
        throw new BusinessRuleError('Clé de ventilation nulle (valeurs ou quantités à zéro).');
      }

      const pending = await txDb
        .select()
        .from(supplierReceiptCostComponents)
        .where(
          and(
            eq(supplierReceiptCostComponents.receiptId, receiptId),
            eq(supplierReceiptCostComponents.treatment, 'CAPITALIZE'),
            isNull(supplierReceiptCostComponents.allocatedAt)
          )
        );
      if (pending.length === 0) {
        return ok({ allocatedComponents: 0, capitalizedFcfa: 0, method });
      }

      let capitalizedFcfa = 0;
      for (const component of pending) {
        const shares = distributeExact(component.amountFcfa, weights);
        const allocations: AllocationShare[] = lines.map((line, index) => ({
          lineId: line.id,
          lotId: line.lotId as string,
          amountFcfa: shares[index] ?? 0,
        }));
        for (const allocation of allocations) {
          if (allocation.amountFcfa <= 0) continue;
          await txDb.insert(supplierReceiptCostAllocations).values({
            organizationId: actor.organizationId,
            componentId: component.id,
            receiptLineId: allocation.lineId,
            lotId: allocation.lotId,
            amountFcfa: allocation.amountFcfa,
          });
          await txDb.insert(lotCostComponents).values({
            lotId: allocation.lotId,
            label: component.label,
            amount: allocation.amountFcfa,
            createdBy: actor.id,
          });
          const [lot] = await txDb
            .select({ receivedQty: inventoryLots.receivedQty, unitCost: inventoryLots.unitCost })
            .from(inventoryLots)
            .where(eq(inventoryLots.id, allocation.lotId))
            .limit(1);
          if (!lot) throw new BusinessRuleError('Lot introuvable pendant la ventilation.');
          const perCarton = lot.receivedQty > 0 ? Math.round(allocation.amountFcfa / lot.receivedQty) : 0;
          if (perCarton > 0) {
            await txDb
              .update(inventoryLots)
              .set({ unitCost: lot.unitCost + perCarton })
              .where(eq(inventoryLots.id, allocation.lotId));
          }
        }
        await txDb
          .update(supplierReceiptCostComponents)
          .set({ allocatedAt: sql`now()`, allocationMethod: method })
          .where(eq(supplierReceiptCostComponents.id, component.id));
        capitalizedFcfa += component.amountFcfa;
      }

      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_COSTS_ALLOCATED',
          entityType: 'supplier_receipt',
          entityId: receipt.id,
          summary: `Frais capitalisés ventilés sur ${receipt.reference} : ${capitalizedFcfa} FCFA (${pending.length} composante(s), méthode ${method})`,
          metadata: { method, capitalizedFcfa, components: pending.length },
        },
        txDb
      );
      return ok({ allocatedComponents: pending.length, capitalizedFcfa, method });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Ventilation impossible pour le moment.');
  }
}

export type ReceiptLandedCost = {
  purchaseFcfa: number;
  capitalizedFcfa: number;
  expensedFcfa: number;
  landedFcfa: number;
};

/** Coût complet d'une réception : achat déclaré + frais capitalisés (+ frais en charge séparés). */
export async function computeReceiptLandedCost(
  db: Database,
  organizationId: string,
  receiptId: string
): Promise<ReceiptLandedCost> {
  const [purchaseRow] = await db
    .select({ total: sql<number>`coalesce(sum(${supplierReceiptLines.qtyCartons} * ${supplierReceiptLines.unitCostFcfa}), 0)` })
    .from(supplierReceiptLines)
    .where(eq(supplierReceiptLines.receiptId, receiptId))
    .limit(1);
  const componentRows = await db
    .select({ treatment: supplierReceiptCostComponents.treatment, total: sql<number>`sum(${supplierReceiptCostComponents.amountFcfa})` })
    .from(supplierReceiptCostComponents)
    .where(and(eq(supplierReceiptCostComponents.organizationId, organizationId), eq(supplierReceiptCostComponents.receiptId, receiptId)))
    .groupBy(supplierReceiptCostComponents.treatment);
  let capitalizedFcfa = 0;
  let expensedFcfa = 0;
  for (const row of componentRows) {
    if (row.treatment === 'CAPITALIZE') capitalizedFcfa = Number(row.total ?? 0);
    if (row.treatment === 'EXPENSE') expensedFcfa = Number(row.total ?? 0);
  }
  const purchaseFcfa = Number(purchaseRow?.total ?? 0);
  return { purchaseFcfa, capitalizedFcfa, expensedFcfa, landedFcfa: purchaseFcfa + capitalizedFcfa };
}
