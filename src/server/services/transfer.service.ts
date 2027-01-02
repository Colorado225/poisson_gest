import 'server-only';
import { z } from 'zod';
import { readReservationActor, lockReservationSites, assertReservationLot, assertReservationProjection } from './carton-reservation-policy';
import { applyBalanceDelta } from './stock.service';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { and, asc, eq, isNull, inArray } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import { inventoryLots, sites, stockBalances, stockTransfers, stockTransferCartonItems, stockTransferLines, inventoryCartons, products, productPackagingVariants, replenishmentRequests, replenishmentEvents, cartonDiscountAssignments, stockMovements, stockTransferEvents } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { fail, ok, type Result } from './result';

/** Une expédition est indivisible : exactement les IDs approuvés, jamais de sélection par quantité. */
export const dispatchSchema = z.object({
  transferId: z.uuid(),
  cartonIds: z.array(z.uuid()).min(1).max(2000).refine(ids => new Set(ids).size === ids.length, 'Identifiants dupliqués.'),
  note: z.string().trim().max(300).default(''),
}).strict();

export async function dispatchTransfer(actor: Actor, input: unknown): Promise<Result<null>> {
  try {
    assertPermission(actor, 'TRANSFER_PREPARE_DISPATCH');
    const parsed = dispatchSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Expédition invalide.');
    const data = parsed.data;
    const db = await getDb();
    return await db.transaction(async transaction => {
      const tx = transaction as unknown as Database;
      const user = await readReservationActor(tx, actor);
      // Même ordre que décision/annulation : demande puis transfert, sites, produit, cartons, lots, solde.
      const [candidate] = await tx.select().from(stockTransfers).where(and(eq(stockTransfers.id, data.transferId), eq(stockTransfers.organizationId, actor.organizationId))).limit(1);
      if (!candidate) throw new BusinessRuleError('Transfert introuvable.');
      const [request] = await tx.select().from(replenishmentRequests).where(and(eq(replenishmentRequests.id, candidate.replenishmentRequestId), eq(replenishmentRequests.organizationId, actor.organizationId))).for('update').limit(1);
      const [transfer] = await tx.select().from(stockTransfers).where(and(eq(stockTransfers.id, data.transferId), eq(stockTransfers.organizationId, actor.organizationId))).for('update').limit(1);
      if (!transfer || !request || request.sourceSiteId !== transfer.sourceSiteId || request.targetSiteId !== transfer.destinationSiteId || request.productId !== transfer.productId || request.packagingVariantId !== transfer.packagingVariantId || request.approvedQty !== transfer.approvedQty || request.unit !== 'CARTON') throw new BusinessRuleError('Contrat de transfert historique ou incohérent : réconciliation requise.');
      if (user.role !== 'OWNER' && user.assignedSiteId !== transfer.sourceSiteId) throw new BusinessRuleError('Expédition réservée au responsable de l’entrepôt source.');
      const items = await tx.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId, transfer.id)).orderBy(asc(stockTransferCartonItems.inventoryCartonId));
      if (items.length !== transfer.approvedQty || items.length !== data.cartonIds.length || items.map(i=>i.inventoryCartonId).sort().join(',') !== [...data.cartonIds].sort().join(',')) throw new BusinessRuleError('Il faut confirmer exactement tous les cartons réservés, sans substitution ni expédition partielle.');
      if (transfer.dispatchedAt) {
        if (transfer.status !== 'DISPATCHED' || transfer.dispatchedBy !== actor.id || transfer.dispatchNote !== data.note || transfer.dispatchedQty !== items.length || items.some(i=>i.reservationStatus !== 'DISPATCHED' || i.dispatchedAt?.getTime() !== transfer.dispatchedAt!.getTime())) throw new BusinessRuleError('Expédition déjà enregistrée avec un autre contrat.');
        return ok(null);
      }
      if (transfer.status !== 'PREPARING' || transfer.dispatchedQty !== 0 || transfer.receivedQty !== 0 || transfer.discrepancyQty !== 0 || request.status !== 'APPROVED' || transfer.unit !== 'CARTON' || !transfer.packagingVariantId || items.some(i=>i.reservationStatus !== 'RESERVED' || !i.sourceLotId || !i.reservedAt || i.dispatchedAt)) throw new BusinessRuleError('Réservation nominative complète et non expédiée requise.');
      await lockReservationSites(tx, actor.organizationId, transfer.sourceSiteId, transfer.destinationSiteId);
      const [product] = await tx.select().from(products).where(and(eq(products.id, transfer.productId), eq(products.organizationId, actor.organizationId))).for('update').limit(1);
      const [variant] = await tx.select().from(productPackagingVariants).where(and(eq(productPackagingVariants.id, transfer.packagingVariantId), eq(productPackagingVariants.organizationId, actor.organizationId))).for('update').limit(1);
      if (!product?.isActive || !variant?.isActive || variant.productId !== product.id) throw new BusinessRuleError('Poisson et format actifs requis.');
      const cartons = await tx.select().from(inventoryCartons).where(inArray(inventoryCartons.id, data.cartonIds)).orderBy(asc(inventoryCartons.id)).for('update');
      await tx.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId, transfer.id)).orderBy(asc(stockTransferCartonItems.inventoryCartonId)).for('update');
      const byId = new Map(items.map(i=>[i.inventoryCartonId,i]));
      if (cartons.length !== items.length || cartons.some(c=>{
        const i=byId.get(c.id)!;
        return c.organizationId !== actor.organizationId || c.currentSiteId !== transfer.sourceSiteId || c.productId !== transfer.productId || c.packagingVariantId !== transfer.packagingVariantId || c.status !== 'RESERVED' || c.saleId || c.soldAt || c.weightSource !== 'MEASURED' || !c.weightVerifiedAt || !c.weightVerifiedBy || c.inventoryLotId !== i.sourceLotId || c.cartonReference !== i.cartonReferenceSnapshot || c.netWeightGrams !== i.netWeightGramsSnapshot;
      })) throw new BusinessRuleError('Identité, poids ou état des cartons réservés modifiés : expédition bloquée.');
      const discounts = await tx.select().from(cartonDiscountAssignments).where(and(inArray(cartonDiscountAssignments.inventoryCartonId,data.cartonIds),eq(cartonDiscountAssignments.status,'ACTIVE')));
      if (discounts.some(d=>d.organizationId !== actor.organizationId || d.targetSiteId !== transfer.destinationSiteId)) throw new BusinessRuleError('Destination incompatible avec une remise active.');
      const lots = [];
      for (const lotId of [...new Set(items.map(i=>i.sourceLotId!))].sort()) lots.push(await assertReservationLot(tx, actor.organizationId, lotId, transfer.sourceSiteId, transfer.productId, transfer.packagingVariantId));
      await assertReservationProjection(tx, actor.organizationId, transfer.sourceSiteId, transfer.productId, transfer.packagingVariantId);
      const grams = items.reduce((n,i)=>n+i.netWeightGramsSnapshot,0);
      if (!Number.isSafeInteger(grams) || grams > 2147483647) throw new BusinessRuleError('Poids total hors limites.');
      const existingLines = await tx.select().from(stockTransferLines).where(eq(stockTransferLines.transferId, transfer.id));
      if (existingLines.length) throw new BusinessRuleError('Lignes logistiques préexistantes : rapprochement requis.');
      const now = new Date();
      // Le lot source conserve son contenu en transit jusqu’à la réception : aucun lot destinataire créé ici.
      await tx.update(stockTransfers).set({dispatchedBy:actor.id,dispatchedAt:now,dispatchNote:data.note,updatedAt:now}).where(eq(stockTransfers.id,transfer.id));
      await tx.update(inventoryCartons).set({status:'IN_TRANSIT',updatedAt:now}).where(inArray(inventoryCartons.id,data.cartonIds));
      await tx.update(stockTransferCartonItems).set({reservationStatus:'DISPATCHED',dispatchedAt:now}).where(eq(stockTransferCartonItems.transferId,transfer.id));
      await applyBalanceDelta(tx, actor.organizationId, {siteId:transfer.sourceSiteId,productId:transfer.productId,packagingVariantId:transfer.packagingVariantId,reservedDelta:-items.length,reservedWeightDelta:-grams,inTransitDelta:items.length,inTransitWeightDelta:grams,touchOut:true});
      for (const lot of lots) {
        const selected = items.filter(i=>i.sourceLotId===lot.id);
        await tx.insert(stockTransferLines).values({transferId:transfer.id,lotId:lot.id,lotCode:lot.lotCode,packagingVariantId:transfer.packagingVariantId,unit:'CARTON',approvedQty:selected.length,dispatchedQty:selected.length,unitCost:lot.unitCost});
        await tx.insert(stockMovements).values({organizationId:actor.organizationId,productId:transfer.productId,lotId:lot.id,packagingVariantId:transfer.packagingVariantId,sourceSiteId:transfer.sourceSiteId,destinationSiteId:transfer.destinationSiteId,qty:selected.length,unit:'CARTON',type:'TRANSFER_DISPATCH',businessRef:transfer.reference,note:`${selected.length} cartons identifiés, ${selected.reduce((n,i)=>n+i.netWeightGramsSnapshot,0)} g. ${data.note}`,createdBy:actor.id});
      }
      await tx.update(stockTransfers).set({status:'DISPATCHED',dispatchedQty:items.length,updatedAt:now}).where(eq(stockTransfers.id,transfer.id));
      await tx.update(replenishmentRequests).set({status:'DISPATCHED',updatedAt:now}).where(eq(replenishmentRequests.id,request.id));
      await tx.insert(stockTransferEvents).values({transferId:transfer.id,actorId:actor.id,actorName:user.name,action:'DISPATCHED',note:data.note});
      await tx.insert(replenishmentEvents).values({requestId:request.id,actorId:actor.id,actorName:user.name,action:'DISPATCHED',note:data.note,fromStatus:request.status,toStatus:'DISPATCHED'});
      await recordAudit({actor,action:'TRANSFER_DISPATCHED',entityType:'stock_transfer',entityId:transfer.id,siteId:transfer.sourceSiteId,summary:`${transfer.reference} : ${items.length} cartons identifiés, ${grams} g expédiés.`,metadata:{cartonIds:data.cartonIds,weightGrams:grams}},tx);
      await notify({organizationId:actor.organizationId,type:'TRANSFER_DISPATCHED',title:'Cartons expédiés',description:`${transfer.reference} : ${items.length} cartons, ${grams} g. Réception temporairement suspendue.`,targetRoles:['OWNER','SELLER'],targetSiteId:transfer.destinationSiteId,businessRef:transfer.reference},tx);
      return ok(null);
    });
  } catch (error) {
    return fail(error instanceof BusinessRuleError || (error as Error)?.name === 'PermissionError' ? (error as Error).message : 'Expédition non enregistrée ; aucune mutation conservée.');
  }
}
export async function receiveTransfer(actor: Actor, input: unknown): Promise<Result<null>> {
  try { assertPermission(actor, 'TRANSFER_RECEIVE'); } catch(error) { return fail((error as Error).message); }
  return fail('Réception temporairement suspendue : confirmation par identifiants physiques à raccorder. Les transferts historiques restent consultables.');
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
