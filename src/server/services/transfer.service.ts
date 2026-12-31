import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  inventoryCartons,
  inventoryLots,
  products,
  replenishmentEvents,
  replenishmentRequests,
  sites,
  stockAnomalies,
  stockBalances,
  stockTransferCartonItems,
  stockTransferDiscrepancies,
  stockTransferEvents,
  stockTransferLines,
  stockTransfers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import { allocateFromLots, applyBalanceDelta, checkLowStock, recordMovement } from './stock.service';
import { totalWeightGrams } from './carton-stock.service';

const dispatchSchema = z.object({
  transferId: z.uuid(),
  dispatchQty: z.number().int().min(1).max(50_000_000).optional(),
  /**
   * Cartons physiques nommément expédiés (optionnel). Chaque carton réel
   * conserve son poids pesé à la réception fournisseur : un transfert de
   * 2 cartons de 15 kg et 20 kg reste 2 cartons / 35 kg, jamais une moyenne.
   */
  cartonIds: z.array(z.uuid()).min(1).max(2_000).optional(),
});

/**
 * Expédition : le stock central est débité, les lots d'origine sont conservés,
 * la quantité part en transit vers la boutique. Aucune expédition n'est possible
 * sans approbation propriétaire préalable (le transfert n'existe qu'après elle).
 */
export async function dispatchTransfer(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'TRANSFER_PREPARE_DISPATCH');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = dispatchSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Expédition invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [transfer] = await txDb
        .select()
        .from(stockTransfers)
        .where(
          and(
            eq(stockTransfers.id, parsed.data.transferId),
            eq(stockTransfers.organizationId, actor.organizationId)
          )
        )
        .for('update')
        .limit(1);
      if (!transfer) throw new BusinessRuleError('Transfert introuvable.');
      if (!['PREPARING', 'APPROVED'].includes(transfer.status)) {
        throw new BusinessRuleError('Ce transfert n’est pas en préparation.');
      }

      const [request] = await txDb
        .select()
        .from(replenishmentRequests)
        .where(eq(replenishmentRequests.id, transfer.replenishmentRequestId))
        .limit(1);
      if (!request || !['APPROVED', 'PREPARING'].includes(request.status)) {
        throw new BusinessRuleError('Aucune approbation propriétaire valide pour ce transfert.');
      }

      const explicitCartonIds = parsed.data.cartonIds ?? null;
      if (explicitCartonIds && parsed.data.dispatchQty && parsed.data.dispatchQty !== explicitCartonIds.length) {
        throw new BusinessRuleError(
          'Incohérence : le nombre de cartons identifiés ne correspond pas à la quantité à expédier.'
        );
      }

      const qty = explicitCartonIds ? explicitCartonIds.length : (parsed.data.dispatchQty ?? transfer.approvedQty);
      if (qty <= 0) throw new BusinessRuleError('Quantité à expédier invalide.');
      if (qty > transfer.approvedQty) {
        throw new BusinessRuleError(
          `Expédition refusée : ${qty} dépasse la quantité approuvée (${transfer.approvedQty}).`
        );
      }

      const [product] = await txDb
        .select()
        .from(products)
        .where(eq(products.id, transfer.productId))
        .limit(1);
      if (!product) throw new BusinessRuleError('Produit introuvable.');

      // Phase 2 : l'allocation est filtrée par format — un transfert de
      // cartons 12 kg ne peut jamais prélever les lots 15 kg ou legacy.
      // Refonte cartons/kg : des cartons identifiés peuvent être expédiés
      // nommément, leurs lots d'origine étant alors débités directement.
      let allocations: Awaited<ReturnType<typeof allocateFromLots>>;
      const explicitByLot = new Map<string, string[]>();

      if (explicitCartonIds) {
        const rows = await txDb
          .select({
            id: inventoryCartons.id,
            inventoryLotId: inventoryCartons.inventoryLotId,
            productId: inventoryCartons.productId,
            packagingVariantId: inventoryCartons.packagingVariantId,
            currentSiteId: inventoryCartons.currentSiteId,
            status: inventoryCartons.status,
            cartonReference: inventoryCartons.cartonReference,
          })
          .from(inventoryCartons)
          .where(
            and(
              eq(inventoryCartons.organizationId, actor.organizationId),
              inArray(inventoryCartons.id, explicitCartonIds)
            )
          )
          .for('update');
        if (rows.length !== explicitCartonIds.length) {
          throw new BusinessRuleError('Carton physique introuvable dans votre organisation.');
        }
        for (const row of rows) {
          if (row.productId !== transfer.productId) {
            throw new BusinessRuleError(`Le carton ${row.cartonReference} n’appartient pas à ce produit.`);
          }
          if (transfer.packagingVariantId && row.packagingVariantId !== transfer.packagingVariantId) {
            throw new BusinessRuleError(`Le carton ${row.cartonReference} n’appartient pas au format transféré.`);
          }
          if (row.currentSiteId !== transfer.sourceSiteId) {
            throw new BusinessRuleError(`Le carton ${row.cartonReference} n’est pas à l’entrepôt d’expédition.`);
          }
          if (row.status !== 'IN_STOCK') {
            throw new BusinessRuleError(`Le carton ${row.cartonReference} n’est plus disponible à l’expédition.`);
          }
          if (!row.inventoryLotId) {
            throw new BusinessRuleError(`Le carton ${row.cartonReference} n’est rattaché à aucun lot traçable.`);
          }
          const ids = explicitByLot.get(row.inventoryLotId) ?? [];
          ids.push(row.id);
          explicitByLot.set(row.inventoryLotId, ids);
        }

        allocations = [];
        for (const [lotId, ids] of explicitByLot) {
          const [lot] = await txDb
            .select()
            .from(inventoryLots)
            .where(eq(inventoryLots.id, lotId))
            .for('update')
            .limit(1);
          if (!lot) throw new BusinessRuleError('Lot d’origine introuvable.');
          if (lot.availableQty < ids.length) {
            throw new BusinessRuleError(
              `Lot ${lot.lotCode} insuffisant : ${lot.availableQty} disponible(s) pour ${ids.length} carton(s) expédié(s).`
            );
          }
          const nextQty = lot.availableQty - ids.length;
          await txDb
            .update(inventoryLots)
            .set({ availableQty: nextQty, status: nextQty === 0 ? 'DEPLETED' : 'AVAILABLE' })
            .where(eq(inventoryLots.id, lot.id));
          allocations.push({
            lotId: lot.id,
            lotCode: lot.lotCode,
            qty: ids.length,
            unitCost: lot.unitCost,
            packagingVariantId: lot.packagingVariantId,
          });
        }
      } else {
        allocations = await allocateFromLots(txDb, {
          siteId: transfer.sourceSiteId,
          productId: transfer.productId,
          qty,
          packagingVariantId: transfer.packagingVariantId,
        });
      }

      // Lots destinataires : miroirs des lots d'origine (traçabilité conservée).
      let dispatchedWeightGrams = 0;
      for (const allocation of allocations) {
        const [sourceLot] = await txDb
          .select()
          .from(inventoryLots)
          .where(eq(inventoryLots.id, allocation.lotId))
          .limit(1);
        const [child] = await txDb
          .insert(inventoryLots)
          .values({
            organizationId: actor.organizationId,
            lotCode: `${allocation.lotCode}-${transfer.reference.slice(-4)}`,
            productId: transfer.productId,
            siteId: transfer.destinationSiteId,
            parentLotId: allocation.lotId,
            packagingVariantId: transfer.packagingVariantId,
            receiptId: sourceLot?.receiptId ?? null,
            receivedAt: new Date(),
            expiryDate: sourceLot?.expiryDate ?? null,
            unit: transfer.unit,
            receivedQty: allocation.qty,
            availableQty: 0,
            unitCost: allocation.unitCost,
            status: 'AVAILABLE',
          })
          .returning({ id: inventoryLots.id });
        if (!child) throw new BusinessRuleError('Création du lot destinataire impossible.');

        // Cartons physiques : ce sont les cartons réels qui voyagent, avec
        // leur poids pesé à la réception fournisseur — jamais un poids moyen.
        const explicitIds = explicitByLot.get(allocation.lotId) ?? null;
        const movingCartons = await txDb
          .select({
            id: inventoryCartons.id,
            cartonReference: inventoryCartons.cartonReference,
            netWeightGrams: inventoryCartons.netWeightGrams,
          })
          .from(inventoryCartons)
          .where(
            and(
              eq(inventoryCartons.inventoryLotId, allocation.lotId),
              eq(inventoryCartons.currentSiteId, transfer.sourceSiteId),
              eq(inventoryCartons.status, 'IN_STOCK'),
              explicitIds ? inArray(inventoryCartons.id, explicitIds) : sql`true`
            )
          )
          .orderBy(asc(inventoryCartons.receivedAt), asc(inventoryCartons.createdAt))
          .for('update')
          .limit(allocation.qty);

        const movedWeightGrams = totalWeightGrams(movingCartons);
        dispatchedWeightGrams += movedWeightGrams;

        for (const carton of movingCartons) {
          await txDb.insert(stockTransferCartonItems).values({
            transferId: transfer.id,
            inventoryCartonId: carton.id,
            cartonReferenceSnapshot: carton.cartonReference,
            netWeightGramsSnapshot: carton.netWeightGrams,
          });
          await txDb
            .update(inventoryCartons)
            .set({
              status: 'IN_TRANSIT',
              currentSiteId: transfer.destinationSiteId,
              inventoryLotId: child.id,
              updatedAt: new Date(),
            })
            .where(eq(inventoryCartons.id, carton.id));
        }
        if (movedWeightGrams > 0) {
          await txDb
            .update(inventoryLots)
            .set({ totalWeightGrams: movedWeightGrams })
            .where(eq(inventoryLots.id, child.id));
          // Le poids réel sort du lot d'origine (la quantité est déjà allouée).
          await txDb
            .update(inventoryLots)
            .set({
              totalWeightGrams: sql`GREATEST(0, COALESCE(${inventoryLots.totalWeightGrams}, 0) - ${movedWeightGrams})`,
            })
            .where(eq(inventoryLots.id, allocation.lotId));
        }

        await txDb.insert(stockTransferLines).values({
          transferId: transfer.id,
          lotId: allocation.lotId,
          lotCode: allocation.lotCode,
          packagingVariantId: transfer.packagingVariantId,
          unit: transfer.unit,
          approvedQty: Math.min(allocation.qty, transfer.approvedQty),
          dispatchedQty: allocation.qty,
          receivedQty: 0,
          unitCost: allocation.unitCost,
        });

        await recordMovement(txDb, {
          organizationId: actor.organizationId,
          productId: transfer.productId,
          packagingVariantId: transfer.packagingVariantId,
          lotId: allocation.lotId,
          sourceSiteId: transfer.sourceSiteId,
          destinationSiteId: transfer.destinationSiteId,
          qty: allocation.qty,
          unit: transfer.unit,
          type: 'TRANSFER_DISPATCH',
          businessRef: transfer.reference,
          note: `Expédition ${transfer.reference} — lot ${allocation.lotCode}.`,
          createdBy: actor.id,
        });
      }

      await applyBalanceDelta(txDb, actor.organizationId, {
        siteId: transfer.sourceSiteId,
        productId: transfer.productId,
        packagingVariantId: transfer.packagingVariantId,
        availableDelta: -qty,
        availableWeightDelta: -dispatchedWeightGrams,
        // La réservation couvre l'approbation entière : une expédition partielle
        // ne doit pas laisser de stock réservé orphelin (le transfert quitte
        // l'état PREPARING et plus aucune opération ne peut le consommer).
        reservedDelta: -transfer.approvedQty,
        touchOut: true,
      });
      await applyBalanceDelta(txDb, actor.organizationId, {
        siteId: transfer.destinationSiteId,
        productId: transfer.productId,
        packagingVariantId: transfer.packagingVariantId,
        inTransitDelta: qty,
        inTransitWeightDelta: dispatchedWeightGrams,
      });

      await txDb
        .update(stockTransfers)
        .set({
          status: 'DISPATCHED',
          dispatchedQty: qty,
          dispatchedAt: new Date(),
          dispatchedBy: actor.id,
          updatedAt: new Date(),
        })
        .where(eq(stockTransfers.id, transfer.id));

      await txDb
        .update(replenishmentRequests)
        .set({ status: 'DISPATCHED', updatedAt: new Date() })
        .where(eq(replenishmentRequests.id, request.id));

      await txDb.insert(stockTransferEvents).values({
        transferId: transfer.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'DISPATCHED',
        note: `${qty} expédié(s) vers ${transfer.destinationSiteId}.`,
      });

      await txDb.insert(replenishmentEvents).values({
        requestId: request.id,
        actorId: actor.id,
        actorName: actor.name,
        action: 'DISPATCHED',
        note: transfer.reference,
        fromStatus: request.status,
        toStatus: 'DISPATCHED',
      });

      await notify(
        {
          organizationId: actor.organizationId,
          type: 'TRANSFER_DISPATCHED',
          title: 'Transfert expédié',
          description: `${transfer.reference} : ${qty} de ${product.name} en route. Confirmez la réception physique.`,
          targetRoles: ['OWNER', 'SELLER'],
          targetSiteId: transfer.destinationSiteId,
          businessRef: transfer.reference,
        },
        txDb
      );

      await recordAudit(
        {
          actor,
          action: 'TRANSFER_DISPATCHED',
          entityType: 'stock_transfer',
          entityId: transfer.id,
          summary: `Transfert ${transfer.reference} expédié (${qty}).`,
          siteId: transfer.destinationSiteId,
        },
        txDb
      );

      return ok(null);
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

const receiveSchema = z.object({
  transferId: z.uuid(),
  receivedQty: z.number().int().min(1, 'Quantité reçue requise.').max(50_000_000),
  note: z.string().trim().max(300).default(''),
});

/**
 * Réception physique : seule la quantité confirmée augmente le stock de la
 * boutique. Une quantité manquante reste une anomalie en transit soumise au
 * propriétaire. Une quantité supérieure à l'expédition est bloquée.
 */
export async function receiveTransfer(actor: Actor, input: unknown): Promise<Result<null>> {
  const parsed = receiveSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Réception invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [transfer] = await txDb
        .select()
        .from(stockTransfers)
        .where(
          and(
            eq(stockTransfers.id, parsed.data.transferId),
            eq(stockTransfers.organizationId, actor.organizationId)
          )
        )
        .for('update')
        .limit(1);
      if (!transfer) throw new BusinessRuleError('Transfert introuvable.');
      if (!['DISPATCHED', 'PARTIALLY_RECEIVED'].includes(transfer.status)) {
        throw new BusinessRuleError('Ce transfert n’est pas en attente de réception.');
      }

      // Seul le destinataire (ou le propriétaire) confirme la réception.
      assertPermission(actor, 'TRANSFER_RECEIVE', transfer.destinationSiteId);

      const alreadyReceived = transfer.receivedQty;
      const remainingToReceive = transfer.dispatchedQty - alreadyReceived;
      if (parsed.data.receivedQty > remainingToReceive) {
        return fail(
          `Réception refusée : ${parsed.data.receivedQty} dépasse le restant expédié (${remainingToReceive}). Toute quantité supérieure doit être soumise au propriétaire.`
        );
      }

      const [product] = await txDb
        .select()
        .from(products)
        .where(eq(products.id, transfer.productId))
        .limit(1);
      if (!product) throw new BusinessRuleError('Produit introuvable.');

      const lines = await txDb
        .select()
        .from(stockTransferLines)
        .where(eq(stockTransferLines.transferId, transfer.id))
        .orderBy(asc(stockTransferLines.createdAt));

      let remaining = parsed.data.receivedQty;
      let receivedWeightGrams = 0;
      for (const line of lines) {
        if (remaining <= 0) break;
        const pendingOnLine = line.dispatchedQty - line.receivedQty;
        if (pendingOnLine <= 0) continue;
        const take = Math.min(pendingOnLine, remaining);

        const [childLot] = await txDb
          .select()
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.parentLotId, line.lotId),
              eq(inventoryLots.siteId, transfer.destinationSiteId)
            )
          )
          .limit(1);
        if (childLot) {
          // Cartons physiques arrivés : ils redeviennent vendables avec leur
          // poids réel, conservé depuis l'entrepôt central.
          const arrivingCartons = await txDb
            .select({
              id: inventoryCartons.id,
              netWeightGrams: inventoryCartons.netWeightGrams,
            })
            .from(inventoryCartons)
            .where(
              and(
                eq(inventoryCartons.inventoryLotId, childLot.id),
                eq(inventoryCartons.currentSiteId, transfer.destinationSiteId),
                eq(inventoryCartons.status, 'IN_TRANSIT')
              )
            )
            .orderBy(asc(inventoryCartons.receivedAt), asc(inventoryCartons.createdAt))
            .for('update')
            .limit(take);

          const arrivingWeightGrams = totalWeightGrams(arrivingCartons);
          receivedWeightGrams += arrivingWeightGrams;

          if (arrivingCartons.length > 0) {
            await txDb
              .update(inventoryCartons)
              .set({ status: 'IN_STOCK', updatedAt: new Date() })
              .where(
                inArray(
                  inventoryCartons.id,
                  arrivingCartons.map((carton) => carton.id)
                )
              );
          }

          await txDb
            .update(inventoryLots)
            .set({
              availableQty: childLot.availableQty + take,
              receivedQty: childLot.receivedQty,
              totalWeightGrams: sql`COALESCE(${inventoryLots.totalWeightGrams}, 0) + ${arrivingWeightGrams}`,
              status: 'AVAILABLE',
            })
            .where(eq(inventoryLots.id, childLot.id));
        }

        await txDb
          .update(stockTransferLines)
          .set({ receivedQty: line.receivedQty + take })
          .where(eq(stockTransferLines.id, line.id));

        await recordMovement(txDb, {
          organizationId: actor.organizationId,
          productId: transfer.productId,
          packagingVariantId: transfer.packagingVariantId,
          lotId: childLot?.id ?? line.lotId,
          sourceSiteId: transfer.sourceSiteId,
          destinationSiteId: transfer.destinationSiteId,
          qty: take,
          unit: transfer.unit,
          type: 'TRANSFER_RECEIPT',
          businessRef: transfer.reference,
          note: `Réception ${transfer.reference} — lot ${line.lotCode}.`,
          createdBy: actor.id,
        });

        remaining -= take;
      }

      const newReceived = alreadyReceived + parsed.data.receivedQty;
      const missing = transfer.dispatchedQty - newReceived;
      const fullyReceived = missing === 0;

      await applyBalanceDelta(txDb, actor.organizationId, {
        siteId: transfer.destinationSiteId,
        productId: transfer.productId,
        packagingVariantId: transfer.packagingVariantId,
        availableDelta: parsed.data.receivedQty,
        availableWeightDelta: receivedWeightGrams,
        inTransitDelta: -parsed.data.receivedQty,
        inTransitWeightDelta: -receivedWeightGrams,
      });

      await txDb
        .update(stockTransfers)
        .set({
          status: fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
          receivedQty: newReceived,
          discrepancyQty: missing,
          receivedBy: actor.id,
          receivedAt: new Date(),
          receiptNote: parsed.data.note,
          updatedAt: new Date(),
        })
        .where(eq(stockTransfers.id, transfer.id));

      await txDb
        .update(replenishmentRequests)
        .set({ status: fullyReceived ? 'COMPLETED' : 'PARTIALLY_RECEIVED', updatedAt: new Date() })
        .where(eq(replenishmentRequests.id, transfer.replenishmentRequestId));

      await txDb.insert(replenishmentEvents).values({
        requestId: transfer.replenishmentRequestId,
        actorId: actor.id,
        actorName: actor.name,
        action: fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
        note: `${parsed.data.receivedQty} reçu(s). ${parsed.data.note}`,
        fromStatus: 'DISPATCHED',
        toStatus: fullyReceived ? 'COMPLETED' : 'PARTIALLY_RECEIVED',
      });

      await txDb.insert(stockTransferEvents).values({
        transferId: transfer.id,
        actorId: actor.id,
        actorName: actor.name,
        action: fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
        note: parsed.data.note,
      });

      if (missing > 0) {
        await txDb.insert(stockTransferDiscrepancies).values({
          transferId: transfer.id,
          productId: transfer.productId,
          packagingVariantId: transfer.packagingVariantId,
          unit: transfer.unit,
          qty: missing,
          note: parsed.data.note,
        });
        await txDb.insert(stockAnomalies).values({
          organizationId: actor.organizationId,
          siteId: transfer.destinationSiteId,
          productId: transfer.productId,
          packagingVariantId: transfer.packagingVariantId,
          sourceType: 'TRANSFER_DISCREPANCY',
          sourceRef: transfer.reference,
          unit: transfer.unit,
          theoreticalQty: transfer.dispatchedQty,
          observedQty: newReceived,
          discrepancyQty: -missing,
          explanation: parsed.data.note,
          status: 'PENDING_OWNER',
          createdBy: actor.id,
        });
        await notify(
          {
            organizationId: actor.organizationId,
            type: 'TRANSFER_DISCREPANCY',
            title: 'Écart de livraison',
            description: `${transfer.reference} : ${missing} manquant(s) sur ${transfer.dispatchedQty} expédié(s). Décision propriétaire requise.`,
            targetRoles: ['OWNER', 'CENTRAL_MANAGER'],
            targetSiteId: transfer.destinationSiteId,
            businessRef: transfer.reference,
          },
          txDb
        );
      }

      await checkLowStock(txDb, {
        organizationId: actor.organizationId,
        siteId: transfer.destinationSiteId,
        productId: transfer.productId,
        packagingVariantId: transfer.packagingVariantId,
      });

      await recordAudit(
        {
          actor,
          action: 'TRANSFER_RECEIVED',
          entityType: 'stock_transfer',
          entityId: transfer.id,
          summary: `Réception ${transfer.reference} : ${parsed.data.receivedQty} confirmé(s), ${missing} manquant(s).`,
          siteId: transfer.destinationSiteId,
        },
        txDb
      );

      if (missing > 0) {
        await recordAudit(
          {
            actor,
            action: 'TRANSFER_DISCREPANCY_DETECTED',
            entityType: 'stock_transfer',
            entityId: transfer.id,
            summary: `Écart de ${missing} constaté à la réception de ${transfer.reference}.`,
            siteId: transfer.destinationSiteId,
          },
          txDb
        );
      }

      return ok(null);
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

export async function listDestinationLots(
  db: Database,
  siteId: string,
  productId: string,
  packagingVariantId?: string | null
) {
  return db
    .select()
    .from(inventoryLots)
    .where(
      and(
        eq(inventoryLots.siteId, siteId),
        eq(inventoryLots.productId, productId),
        ...(packagingVariantId !== undefined
          ? [packagingVariantId ? eq(inventoryLots.packagingVariantId, packagingVariantId) : isNull(inventoryLots.packagingVariantId)]
          : [])
      )
    )
    .orderBy(asc(inventoryLots.receivedAt));
}

export async function listSiteBalances(db: Database, siteId: string) {
  void stockBalances;
  return db.select().from(stockBalances).where(eq(stockBalances.siteId, siteId));
}

export async function listSitesForOrg(db: Database, organizationId: string) {
  return db.select().from(sites).where(eq(sites.organizationId, organizationId));
}
