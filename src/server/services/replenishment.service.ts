import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  products,
  replenishmentAlerts,
  replenishmentApprovals,
  replenishmentEvents,
  replenishmentRequests,
  sites,
  stockBalances,
  stockTransfers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import { nextReference, variantCondition } from './stock.service';
import { findVariantForOrg } from './carton-catalog.service';

const signalSchema = z.object({
  productId: z.uuid(),
  packagingVariantId: z.uuid().nullable().optional(),
  siteId: z.uuid(),
  urgency: z.enum(['NORMAL', 'URGENT']).default('NORMAL'),
  indicatedQty: z.number().int().min(1).max(50_000_000).nullable().optional(),
  note: z.string().trim().max(300).default(''),
});

/** Signalement vendeur : crée une alerte, jamais un transfert. */
export async function createSellerSignal(actor: Actor, input: unknown): Promise<Result<{ alertId: string }>> {
  try {
    assertPermission(actor, 'SELLER_SIGNAL_CREATE', (input as { siteId?: string })?.siteId);
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = signalSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Signalement invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, parsed.data.siteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site || site.type !== 'SHOP') throw new BusinessRuleError('Boutique introuvable.');

      const [product] = await txDb
        .select()
        .from(products)
        .where(and(eq(products.id, parsed.data.productId), eq(products.organizationId, actor.organizationId)))
        .limit(1);
      if (!product) throw new BusinessRuleError('Produit introuvable.');

      // Phase 2 : un signalement peut viser un format précis (cartons) ;
      // absent/null, il reste le signalement legacy du produit entier.
      let variant: Awaited<ReturnType<typeof findVariantForOrg>> = null;
      if (parsed.data.packagingVariantId) {
        variant = await findVariantForOrg(txDb, actor, parsed.data.packagingVariantId);
        if (!variant || variant.productId !== product.id) {
          throw new BusinessRuleError('Format de carton introuvable pour ce produit.');
        }
      }
      const variantId = variant?.id ?? null;

      const [balance] = await txDb
        .select()
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.siteId, site.id),
            eq(stockBalances.productId, product.id),
            variantCondition(stockBalances.packagingVariantId, variantId)
          )
        )
        .limit(1);

      // Une seule alerte active par établissement et produit (regroupement).
      const [existing] = await txDb
        .select({ id: replenishmentAlerts.id })
        .from(replenishmentAlerts)
        .where(
          and(
            eq(replenishmentAlerts.siteId, site.id),
            eq(replenishmentAlerts.productId, product.id),
            variantCondition(replenishmentAlerts.packagingVariantId, variantId),
            eq(replenishmentAlerts.status, 'ACTIVE')
          )
        )
        .limit(1);

      if (existing) {
        await notify(
          {
            organizationId: actor.organizationId,
            type: 'SELLER_SIGNAL',
            title: 'Signalement vendeur (alerte existante)',
            description: `${product.name} — ${site.name} : ${parsed.data.note || 'besoin signalé'}.`,
            targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
            targetSiteId: site.id,
            businessRef: existing.id,
          },
          txDb
        );
        return ok({ alertId: existing.id });
      }

      const [alert] = await txDb
        .insert(replenishmentAlerts)
        .values({
          organizationId: actor.organizationId,
          siteId: site.id,
          productId: product.id,
          packagingVariantId: variantId,
          triggerType: 'SELLER_SIGNAL',
          urgency: parsed.data.urgency,
          indicatedQty: parsed.data.indicatedQty ?? null,
          currentQtySnapshot: balance?.availableQty ?? 0,
          thresholdSnapshot: 0,
          note: parsed.data.note,
          createdBy: actor.id,
        })
        .returning({ id: replenishmentAlerts.id });
      if (!alert) throw new BusinessRuleError('Création du signalement impossible.');

      await notify(
        {
          organizationId: actor.organizationId,
          type: 'SELLER_SIGNAL',
          title: parsed.data.urgency === 'URGENT' ? 'Besoin urgent signalé' : 'Besoin signalé',
          description: `${product.name} — ${site.name} : ${parsed.data.note || 'réapprovisionnement demandé'}.`,
          targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
          targetSiteId: site.id,
          businessRef: alert.id,
        },
        txDb
      );

      await recordAudit(
        {
          actor,
          action: 'SELLER_SIGNAL_CREATED',
          entityType: 'replenishment_alert',
          entityId: alert.id,
          summary: `Signalement ${product.name} par ${actor.name} (${site.name}).`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ alertId: alert.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const proposeSchema = z.object({
  targetSiteId: z.uuid(),
  productId: z.uuid(),
  packagingVariantId: z.uuid().nullable().optional(),
  proposedQty: z.number().int().min(1, 'Quantité proposée requise.').max(50_000_000),
  alertId: z.uuid().nullable().optional(),
  reason: z.string().trim().min(2, 'Motif requis.').max(300),
  centralNote: z.string().trim().max(300).default(''),
});

/** Proposition du responsable central : soumise, jamais auto-approuvée. */
export async function proposeReplenishment(actor: Actor, input: unknown): Promise<Result<{ requestId: string }>> {
  try {
    assertPermission(actor, 'REPLENISHMENT_PROPOSE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = proposeSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Proposition invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [site] = await txDb
        .select()
        .from(sites)
        .where(and(eq(sites.id, parsed.data.targetSiteId), eq(sites.organizationId, actor.organizationId)))
        .limit(1);
      if (!site || site.type !== 'SHOP') throw new BusinessRuleError('Boutique cible introuvable.');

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

      const reference = await nextReference(txDb, {
        table: 'replenishment_requests',
        prefix: 'REQ',
        organizationId: actor.organizationId,
      });

      const [request] = await txDb
        .insert(replenishmentRequests)
        .values({
          organizationId: actor.organizationId,
          reference,
          targetSiteId: site.id,
          productId: product.id,
          packagingVariantId: variant?.id ?? null,
          unit: variant ? 'CARTON' : product.stockUnit,
          alertId: parsed.data.alertId ?? null,
          proposedQty: parsed.data.proposedQty,
          status: 'PENDING_OWNER_APPROVAL',
          reason: parsed.data.reason,
          centralNote: parsed.data.centralNote,
          proposedBy: actor.id,
        })
        .returning({ id: replenishmentRequests.id });
      if (!request) throw new BusinessRuleError('Création de la demande impossible.');

      await txDb.insert(replenishmentEvents).values({
        requestId: request.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'PROPOSED',
        note: parsed.data.reason,
        fromStatus: 'NEED_REVIEW',
        toStatus: 'PENDING_OWNER_APPROVAL',
      });

      if (parsed.data.alertId) {
        await txDb
          .update(replenishmentAlerts)
          .set({ status: 'CONVERTED' })
          .where(eq(replenishmentAlerts.id, parsed.data.alertId));
      }

      await notify(
        {
          organizationId: actor.organizationId,
          type: 'REPLENISHMENT_REQUEST',
          title: 'Demande à approuver',
          description: `${reference} : ${parsed.data.proposedQty} ${variant ? 'carton(s)' : product.stockUnit === 'KG' ? 'g' : 'pcs'} de ${product.name} pour ${site.name}.`,
          targetRoles: ['OWNER'],
          targetSiteId: site.id,
          businessRef: reference,
        },
        txDb
      );

      await recordAudit(
        {
          actor,
          action: 'REPLENISHMENT_PROPOSED',
          entityType: 'replenishment_request',
          entityId: request.id,
          summary: `Proposition ${reference} : ${parsed.data.proposedQty} de ${product.name} pour ${site.name}.`,
          siteId: site.id,
        },
        txDb
      );

      return ok({ requestId: request.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const decideSchema = z.object({
  requestId: z.uuid(),
  decision: z.enum(['APPROVE', 'REJECT']),
  approvedQty: z.number().int().min(1).max(50_000_000).optional(),
  ownerNote: z.string().trim().max(300).default(''),
});

/**
 * Décision du propriétaire. L'approbation réserve le stock central et crée le
 * transfert en préparation. Le responsable central ne peut jamais approuver.
 */
export async function decideReplenishment(actor: Actor, input: unknown): Promise<Result<{ transferId: string | null }>> {
  try {
    assertPermission(actor, 'REPLENISHMENT_APPROVE');
  } catch (error) {
    return fail((error as Error).message);
  }
  if (actor.role !== 'OWNER') {
    return fail('Seul le propriétaire peut approuver ou refuser une demande de réapprovisionnement.');
  }
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Décision invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [request] = await txDb
        .select()
        .from(replenishmentRequests)
        .where(
          and(
            eq(replenishmentRequests.id, parsed.data.requestId),
            eq(replenishmentRequests.organizationId, actor.organizationId)
          )
        )
        .for('update')
        .limit(1);
      if (!request) throw new BusinessRuleError('Demande introuvable.');
      if (request.status !== 'PENDING_OWNER_APPROVAL') {
        throw new BusinessRuleError('Cette demande n’est pas en attente d’approbation.');
      }
      if (request.proposedBy === actor.id) {
        throw new BusinessRuleError('Le demandeur ne peut pas approuver sa propre demande.');
      }

      if (parsed.data.decision === 'REJECT') {
        await txDb
          .update(replenishmentRequests)
          .set({
            status: 'REJECTED',
            ownerNote: parsed.data.ownerNote,
            decidedBy: actor.id,
            decidedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(replenishmentRequests.id, request.id));

        await txDb.insert(replenishmentApprovals).values({
          requestId: request.id,
          decision: 'REJECT',
          proposedQty: request.proposedQty,
          approvedQty: null,
          note: parsed.data.ownerNote,
          decidedBy: actor.id,
        });

        await txDb.insert(replenishmentEvents).values({
          requestId: request.id,
          actorId: actor.id,
          actorName: actor.name,
          action: 'REJECTED',
          note: parsed.data.ownerNote,
          fromStatus: 'PENDING_OWNER_APPROVAL',
          toStatus: 'REJECTED',
        });

        await notify(
          {
            organizationId: actor.organizationId,
            type: 'REPLENISHMENT_REJECTED',
            title: 'Demande refusée',
            description: `${request.reference} refusée : ${parsed.data.ownerNote || 'sans motif.'}`,
            targetRoles: ['CENTRAL_MANAGER', 'SELLER'],
            targetSiteId: request.targetSiteId,
            businessRef: request.reference,
          },
          txDb
        );

        await recordAudit(
          {
            actor,
            action: 'REPLENISHMENT_REJECTED',
            entityType: 'replenishment_request',
            entityId: request.id,
            summary: `Demande ${request.reference} refusée.`,
            siteId: request.targetSiteId,
          },
          txDb
        );

        return ok({ transferId: null });
      }

      // Approbation : la quantité ne peut pas dépasser la proposition initiale.
      const approvedQty = parsed.data.approvedQty ?? request.proposedQty;
      if (approvedQty > request.proposedQty) {
        return fail(
          `La quantité autorisée (${approvedQty}) ne peut pas dépasser la quantité proposée (${request.proposedQty}).`
        );
      }

      const [central] = await txDb
        .select()
        .from(sites)
        .where(
          and(
            eq(sites.organizationId, actor.organizationId),
            eq(sites.type, 'CENTRAL_WAREHOUSE')
          )
        )
        .limit(1);
      if (!central) throw new BusinessRuleError('Entrepôt central introuvable.');

      const [centralBalance] = await txDb
        .select()
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.siteId, central.id),
            eq(stockBalances.productId, request.productId),
            variantCondition(stockBalances.packagingVariantId, request.packagingVariantId)
          )
        )
        .for('update')
        .limit(1);

      const availableAtCentral = centralBalance?.availableQty ?? 0;
      const reservedAtCentral = centralBalance?.reservedQty ?? 0;
      if (availableAtCentral - reservedAtCentral < approvedQty) {
        return fail(
          `Stock central insuffisant : ${availableAtCentral - reservedAtCentral} mobilisable(s) pour ${approvedQty} demandé(s).`
        );
      }

      await txDb
        .update(stockBalances)
        .set({ reservedQty: reservedAtCentral + approvedQty, updatedAt: new Date() })
        .where(eq(stockBalances.id, centralBalance!.id));

      const transferReference = await nextReference(txDb, {
        table: 'stock_transfers',
        prefix: 'TRF',
        organizationId: actor.organizationId,
      });

      const [transfer] = await txDb
        .insert(stockTransfers)
        .values({
          organizationId: actor.organizationId,
          reference: transferReference,
          replenishmentRequestId: request.id,
          sourceSiteId: central.id,
          destinationSiteId: request.targetSiteId,
          productId: request.productId,
          packagingVariantId: request.packagingVariantId,
          unit: request.unit,
          approvedQty,
          status: 'PREPARING',
        })
        .returning({ id: stockTransfers.id });
      if (!transfer) throw new BusinessRuleError('Création du transfert impossible.');

      await txDb
        .update(replenishmentRequests)
        .set({
          status: 'APPROVED',
          approvedQty,
          ownerNote: parsed.data.ownerNote,
          decidedBy: actor.id,
          decidedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(replenishmentRequests.id, request.id));

      await txDb.insert(replenishmentApprovals).values({
        requestId: request.id,
        decision: 'APPROVE',
        proposedQty: request.proposedQty,
        approvedQty,
        note: parsed.data.ownerNote,
        decidedBy: actor.id,
      });

      await txDb.insert(replenishmentEvents).values({
        requestId: request.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'APPROVED',
        note: parsed.data.ownerNote,
        fromStatus: 'PENDING_OWNER_APPROVAL',
        toStatus: 'APPROVED',
      });

      await notify(
        {
          organizationId: actor.organizationId,
          type: 'REPLENISHMENT_APPROVED',
          title: 'Demande approuvée',
          description: `${request.reference} approuvée : ${approvedQty} à préparer (${transferReference}).`,
          targetRoles: ['CENTRAL_MANAGER', 'SELLER'],
          targetSiteId: request.targetSiteId,
          businessRef: transferReference,
        },
        txDb
      );

      await recordAudit(
        {
          actor,
          action: 'REPLENISHMENT_APPROVED',
          entityType: 'replenishment_request',
          entityId: request.id,
          summary: `Demande ${request.reference} approuvée pour ${approvedQty}. Transfert ${transferReference} créé.`,
          siteId: request.targetSiteId,
        },
        txDb
      );

      return ok({ transferId: transfer.id });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const cancelSchema = z.object({
  requestId: z.uuid(),
  ownerNote: z.string().trim().max(300).default(''),
});

/** Annulation d'une demande non exécutée : la réservation centrale est libérée. */
export async function cancelReplenishment(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'REPLENISHMENT_APPROVE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Annulation invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [request] = await txDb
        .select()
        .from(replenishmentRequests)
        .where(
          and(
            eq(replenishmentRequests.id, parsed.data.requestId),
            eq(replenishmentRequests.organizationId, actor.organizationId)
          )
        )
        .for('update')
        .limit(1);
      if (!request) throw new BusinessRuleError('Demande introuvable.');
      if (!['PENDING_OWNER_APPROVAL', 'APPROVED', 'PREPARING'].includes(request.status)) {
        throw new BusinessRuleError('Cette demande ne peut plus être annulée.');
      }

      const transfers = await txDb
        .select()
        .from(stockTransfers)
        .where(eq(stockTransfers.replenishmentRequestId, request.id));
      const transfer = transfers[0];
      if (transfer && transfer.dispatchedQty > 0) {
        throw new BusinessRuleError('Un transfert déjà expédié ne peut pas être annulé.');
      }

      // Libération de la réservation centrale.
      if (request.approvedQty) {
        const [centralBalance] = await txDb
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.siteId, transfer?.sourceSiteId ?? ''),
              eq(stockBalances.productId, request.productId),
              variantCondition(stockBalances.packagingVariantId, request.packagingVariantId)
            )
          )
          .for('update')
          .limit(1);
        if (centralBalance) {
          await txDb
            .update(stockBalances)
            .set({
              reservedQty: Math.max(0, centralBalance.reservedQty - request.approvedQty),
              updatedAt: new Date(),
            })
            .where(eq(stockBalances.id, centralBalance.id));
        }
      }

      if (transfer) {
        await txDb
          .update(stockTransfers)
          .set({ status: 'CANCELLED', updatedAt: new Date() })
          .where(eq(stockTransfers.id, transfer.id));
      }

      await txDb
        .update(replenishmentRequests)
        .set({
          status: 'CANCELLED',
          ownerNote: parsed.data.ownerNote,
          decidedBy: actor.id,
          decidedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(replenishmentRequests.id, request.id));

      await txDb.insert(replenishmentApprovals).values({
        requestId: request.id,
        decision: 'CANCEL',
        proposedQty: request.proposedQty,
        approvedQty: request.approvedQty ?? null,
        note: parsed.data.ownerNote,
        decidedBy: actor.id,
      });

      await txDb.insert(replenishmentEvents).values({
        requestId: request.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'CANCELLED',
        note: parsed.data.ownerNote,
        fromStatus: request.status,
        toStatus: 'CANCELLED',
      });

      await recordAudit(
        {
          actor,
          action: 'REPLENISHMENT_CANCELLED',
          entityType: 'replenishment_request',
          entityId: request.id,
          summary: `Demande ${request.reference} annulée.`,
          siteId: request.targetSiteId,
        },
        txDb
      );

      return ok(null);
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
