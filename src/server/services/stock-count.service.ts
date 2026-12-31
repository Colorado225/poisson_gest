import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  inventoryAdjustmentApprovals,
  products,
  sites,
  stockAnomalies,
  stockBalances,
  stockCountLines,
  stockCounts,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import {
  allocateFromLots,
  applyBalanceDelta,
  createLot,
  getBalance,
  recordMovement,
} from './stock.service';
import { findVariantForOrg } from './carton-catalog.service';

const countSchema = z.object({
  siteId: z.uuid(),
  productId: z.uuid(),
  // Phase 2 : comptage d'un format précis (cartons) ; absent = legacy produit.
  packagingVariantId: z.uuid().nullable().optional(),
  physicalQty: z.number().int().min(0, 'Quantité physique invalide.').max(50_000_000),
  comment: z.string().trim().max(300).default(''),
});

/**
 * Point journalier : enregistre l'écart et crée une anomalie.
 * Aucun écart ne modifie directement le stock disponible.
 */
export async function recordDailyCount(actor: Actor, input: unknown): Promise<Result<{ countId: string }>> {
  try {
    assertPermission(actor, 'DAILY_COUNT_CREATE', parsedSite(input));
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = countSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Point journalier invalide.');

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
      if (site.type !== 'CENTRAL_WAREHOUSE') {
        throw new BusinessRuleError('Le point journalier est réalisé à l’entrepôt central.');
      }

      const [product] = await txDb
        .select()
        .from(products)
        .where(and(eq(products.id, parsed.data.productId), eq(products.organizationId, actor.organizationId)))
        .limit(1);
      if (!product) throw new BusinessRuleError('Produit introuvable.');

      let variant: Awaited<ReturnType<typeof findVariantForOrg>> = null;
      if (parsed.data.packagingVariantId) {
        variant = await findVariantForOrg(txDb, actor, parsed.data.packagingVariantId);
        if (!variant || variant.productId !== product.id) {
          throw new BusinessRuleError('Format de carton introuvable pour ce produit.');
        }
      }
      const variantId = variant?.id ?? null;
      const countUnit = variant ? 'CARTON' : product.stockUnit;

      const balance = await getBalance(txDb, site.id, product.id, variantId);
      const theoreticalQty = balance?.availableQty ?? 0;
      const discrepancyQty = parsed.data.physicalQty - theoreticalQty;
      const hasAnomaly = discrepancyQty !== 0;

      const [count] = await txDb
        .insert(stockCounts)
        .values({
          organizationId: actor.organizationId,
          siteId: site.id,
          countedAt: new Date(),
          createdBy: actor.id,
          status: hasAnomaly ? 'HAS_ANOMALIES' : 'MATCHED',
        })
        .returning({ id: stockCounts.id });
      if (!count) throw new BusinessRuleError('Enregistrement du point journalier impossible.');

      await txDb.insert(stockCountLines).values({
        countId: count.id,
        productId: product.id,
        packagingVariantId: variantId,
        unit: countUnit,
        theoreticalQty,
        physicalQty: parsed.data.physicalQty,
        discrepancyQty,
        comment: parsed.data.comment,
      });

      if (balance) {
        await txDb
          .update(stockBalances)
          .set({ lastCountAt: new Date(), updatedAt: new Date() })
          .where(eq(stockBalances.id, balance.id));
      }

      if (hasAnomaly) {
        await txDb.insert(stockAnomalies).values({
          organizationId: actor.organizationId,
          siteId: site.id,
          productId: product.id,
          packagingVariantId: variantId,
          sourceType: 'DAILY_COUNT',
          sourceRef: count.id,
          unit: countUnit,
          theoreticalQty,
          observedQty: parsed.data.physicalQty,
          discrepancyQty,
          explanation: parsed.data.comment,
          status: 'PENDING_OWNER',
          createdBy: actor.id,
        });
        await notify(
          {
            organizationId: actor.organizationId,
            type: 'STOCK_ANOMALY',
            title: 'Écart au point journalier',
            description: `${product.name} : ${parsed.data.physicalQty} constaté(s) pour ${theoreticalQty} théorique(s). Décision propriétaire requise.`,
            targetRoles: ['OWNER'],
            targetSiteId: site.id,
            businessRef: count.id,
          },
          txDb
        );
      }

      await recordAudit(
        {
          actor,
          action: 'DAILY_COUNT_RECORDED',
          entityType: 'stock_count',
          entityId: count.id,
          summary: `Point journalier ${product.name} : théorique ${theoreticalQty}, physique ${parsed.data.physicalQty}.`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ countId: count.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

function parsedSite(input: unknown): string | undefined {
  if (input && typeof input === 'object' && 'siteId' in input) {
    const value = (input as { siteId?: unknown }).siteId;
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

const resolveSchema = z.object({
  anomalyId: z.uuid(),
  decision: z.enum(['APPROVE_ADJUSTMENT', 'REJECT']),
  note: z.string().trim().max(300).default(''),
});

/**
 * Décision du propriétaire sur une anomalie.
 * En cas d'approbation, un mouvement correctif documenté est créé : la
 * correction n'est jamais silencieuse.
 */
export async function resolveAnomaly(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'STOCK_ADJUSTMENT_APPROVE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = resolveSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Décision invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [anomaly] = await txDb
        .select()
        .from(stockAnomalies)
        .where(
          and(eq(stockAnomalies.id, parsed.data.anomalyId), eq(stockAnomalies.organizationId, actor.organizationId))
        )
        .for('update')
        .limit(1);
      if (!anomaly) throw new BusinessRuleError('Anomalie introuvable.');
      if (anomaly.status !== 'PENDING_OWNER') {
        throw new BusinessRuleError('Cette anomalie a déjà été traitée.');
      }

      if (parsed.data.decision === 'REJECT') {
        await txDb
          .update(stockAnomalies)
          .set({
            status: 'REJECTED',
            resolutionNote: parsed.data.note,
            resolvedBy: actor.id,
            resolvedAt: new Date(),
          })
          .where(eq(stockAnomalies.id, anomaly.id));

        await txDb.insert(inventoryAdjustmentApprovals).values({
          anomalyId: anomaly.id,
          decision: 'REJECT',
          approvedQty: 0,
          note: parsed.data.note,
          decidedBy: actor.id,
        });

        await recordAudit(
          {
            actor,
            action: 'STOCK_ANOMALY_REJECTED',
            entityType: 'stock_anomaly',
            entityId: anomaly.id,
            summary: `Anomalie de ${anomaly.discrepancyQty} refusée : ${parsed.data.note || 'sans motif.'}`,
            siteId: anomaly.siteId,
          },
          txDb
        );
        return ok(null);
      }

      // Approbation : correction explicite du stock, lot par lot.
      const delta = anomaly.discrepancyQty;
      if (delta > 0) {
        await createLot(txDb, {
          organizationId: actor.organizationId,
          lotCode: `ADJ-${anomaly.id.slice(0, 8)}`,
          productId: anomaly.productId,
          siteId: anomaly.siteId,
          receivedQty: delta,
          packagingVariantId: anomaly.packagingVariantId,
          unit: anomaly.unit,
          unitCost: 0,
        });
      } else if (delta < 0) {
        await allocateFromLots(txDb, {
          siteId: anomaly.siteId,
          productId: anomaly.productId,
          qty: Math.abs(delta),
          packagingVariantId: anomaly.packagingVariantId,
        });
      }

      // Une anomalie de transfert libère aussi la quantité en transit.
      if (anomaly.sourceType === 'TRANSFER_DISCREPANCY' && delta < 0) {
        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: anomaly.siteId,
          productId: anomaly.productId,
          packagingVariantId: anomaly.packagingVariantId,
          inTransitDelta: -Math.abs(delta),
        });
      } else if (delta !== 0) {
        await applyBalanceDelta(txDb, actor.organizationId, {
          siteId: anomaly.siteId,
          productId: anomaly.productId,
          packagingVariantId: anomaly.packagingVariantId,
          availableDelta: delta,
        });
      }

      if (delta !== 0) {
        await recordMovement(txDb, {
          organizationId: actor.organizationId,
          productId: anomaly.productId,
          packagingVariantId: anomaly.packagingVariantId,
          sourceSiteId: anomaly.siteId,
          destinationSiteId: anomaly.siteId,
          qty: Math.abs(delta),
          unit: anomaly.unit,
          type: 'INVENTORY_ADJUSTMENT_APPROVED',
          businessRef: anomaly.id,
          note: `Ajustement approuvé (${delta > 0 ? '+' : '-'}${Math.abs(delta)}) — ${parsed.data.note || 'décision propriétaire'}.`,
          createdBy: actor.id,
        });
      }

      await txDb
        .update(stockAnomalies)
        .set({
          status: 'APPROVED_ADJUSTMENT',
          resolutionNote: parsed.data.note,
          resolvedBy: actor.id,
          resolvedAt: new Date(),
        })
        .where(eq(stockAnomalies.id, anomaly.id));

      await txDb.insert(inventoryAdjustmentApprovals).values({
        anomalyId: anomaly.id,
        decision: 'APPROVE_ADJUSTMENT',
        approvedQty: Math.abs(delta),
        note: parsed.data.note,
        decidedBy: actor.id,
      });

      await recordAudit(
        {
          actor,
          action: 'STOCK_ANOMALY_APPROVED',
          entityType: 'stock_anomaly',
          entityId: anomaly.id,
          summary: `Ajustement de stock approuvé (${delta > 0 ? '+' : '-'}${Math.abs(delta)}).`,
          siteId: anomaly.siteId,
        },
        txDb
      );

      return ok(null);
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
