import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import {
  products,
  stockBalances,
  productPackagingVariants,
  inventoryCartons,
  cartonDiscountAssignments,
  stockTransferCartonItems,
  stockTransferEvents,
  replenishmentAlerts,
  replenishmentApprovals,
  replenishmentEvents,
  replenishmentRequests,
  sites,
  stockTransfers,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import { applyBalanceDelta, nextReference, variantCondition } from './stock.service';
import { findVariantForOrg } from './carton-catalog.service';
import { readReservationActor, lockReservationSites, assertReservationLot, assertReservationProjection } from './carton-reservation-policy';
import { MAX_FCFA_AMOUNT } from '@/lib/carton-pricing';

const signalSchema = z.object({
  productId: z.uuid(),
  packagingVariantId: z.uuid('Format de carton requis.'),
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
      if (!product || !product.isActive) throw new BusinessRuleError('Produit actif introuvable.');

      // Phase 2 : un signalement peut viser un format précis (cartons) ;
      // absent/null, il reste le signalement legacy du produit entier.
      let variant: Awaited<ReturnType<typeof findVariantForOrg>> = null;
      if (parsed.data.packagingVariantId) {
        variant = await findVariantForOrg(txDb, actor, parsed.data.packagingVariantId);
        if (!variant || !variant.isActive || variant.productId !== product.id) {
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

export const proposeSchema = z.object({
  sourceSiteId: z.uuid().optional(),
  targetSiteId: z.uuid(),
  productId: z.uuid(),
  packagingVariantId: z.uuid('Format de carton requis.'),
  proposedQty: z.number().int().min(1, 'Quantité proposée requise.').max(2_000),
  alertId: z.uuid().nullable().optional(),
  reason: z.string().trim().min(2, 'Motif requis.').max(300),
  centralNote: z.string().trim().max(300).default(''),
}).strict();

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
      const proposer = await readReservationActor(txDb, actor);
      const sourceId = proposer.role === 'CENTRAL_MANAGER' ? proposer.assignedSiteId : parsed.data.sourceSiteId;
      if (!sourceId || (proposer.role === 'CENTRAL_MANAGER' && parsed.data.sourceSiteId && parsed.data.sourceSiteId !== sourceId)) throw new BusinessRuleError('Entrepôt source affecté requis.');
      await lockReservationSites(txDb, actor.organizationId, sourceId, parsed.data.targetSiteId);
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
      if (!product?.isActive) throw new BusinessRuleError('Produit actif introuvable.');

      let variant: Awaited<ReturnType<typeof findVariantForOrg>> = null;
      if (parsed.data.packagingVariantId) {
        variant = await findVariantForOrg(txDb, actor, parsed.data.packagingVariantId);
        if (!variant?.isActive || variant.productId !== product.id) {
          throw new BusinessRuleError('Format de carton introuvable pour ce produit.');
        }
      }

      if (parsed.data.alertId) {
        const [alert] = await txDb.select().from(replenishmentAlerts).where(and(eq(replenishmentAlerts.id,parsed.data.alertId),eq(replenishmentAlerts.organizationId,actor.organizationId),eq(replenishmentAlerts.siteId,site.id),eq(replenishmentAlerts.productId,product.id),variantCondition(replenishmentAlerts.packagingVariantId,variant?.id))).for('update').limit(1);
        if (!alert || alert.status!=='ACTIVE') throw new BusinessRuleError('Alerte active incompatible avec cette demande.');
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
          sourceSiteId: sourceId,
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

const approvalFields = { requestId:z.uuid(), ownerNote:z.string().trim().max(300).default('') };
export const decideSchema = z.discriminatedUnion('decision',[
  z.object({ ...approvalFields, decision:z.literal('APPROVE'), approvedQty:z.number().int().min(1).max(2000).optional(), cartonIds:z.array(z.uuid()).min(1).max(2000).refine(ids=>new Set(ids).size===ids.length,'Un carton ne peut être sélectionné deux fois.') }).strict(),
  z.object({ ...approvalFields, decision:z.literal('REJECT') }).strict(),
]);
export const cancelSchema = z.object(approvalFields).strict();

/** Une approbation nomme et réserve les cartons avant toute préparation. */
export async function decideReplenishment(actor: Actor, input: unknown): Promise<Result<{transferId:string|null}>> {
  try {
    assertPermission(actor,'REPLENISHMENT_APPROVE');
    if (actor.role!=='OWNER') return fail('Seul le propriétaire peut décider.');
    const parsed=decideSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Décision invalide.');
    const data=parsed.data;
    const db=await getDb();
    return await db.transaction(async transaction=>{
      const tx=transaction as unknown as Database;
      await readReservationActor(tx,actor);
      const [request]=await tx.select().from(replenishmentRequests).where(and(eq(replenishmentRequests.id,data.requestId),eq(replenishmentRequests.organizationId,actor.organizationId))).for('update').limit(1);
      if (!request) throw new BusinessRuleError('Demande introuvable.');
      if (request.proposedBy===actor.id) throw new BusinessRuleError('Le demandeur ne peut pas décider sur sa propre demande.');
      if (request.status==='APPROVED' && data.decision==='APPROVE') {
        const [transfer]=await tx.select().from(stockTransfers).where(eq(stockTransfers.replenishmentRequestId,request.id)).for('update').limit(1);
        const items=transfer ? await tx.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,transfer.id)) : [];
        const selected=[...data.cartonIds].sort().join(',');
        if (!transfer || transfer.status!=='PREPARING' || items.length!==data.cartonIds.length || items.some(i=>i.reservationStatus!=='RESERVED') || items.map(i=>i.inventoryCartonId).sort().join(',')!==selected || request.decidedBy!==actor.id || request.ownerNote!==data.ownerNote || (data.approvedQty!==undefined && data.approvedQty!==items.length)) throw new BusinessRuleError('Demande déjà décidée avec une autre sélection.');
        return ok({transferId:transfer.id});
      }
      if (request.status==='REJECTED' && data.decision==='REJECT' && request.decidedBy===actor.id && request.ownerNote===data.ownerNote) return ok({transferId:null});
      if (request.status!=='PENDING_OWNER_APPROVAL') throw new BusinessRuleError('Cette demande n’est plus en attente d’approbation.');
      const now=new Date();
      if (data.decision==='REJECT') {
        await tx.update(replenishmentRequests).set({status:'REJECTED',ownerNote:data.ownerNote,decidedBy:actor.id,decidedAt:now,updatedAt:now}).where(eq(replenishmentRequests.id,request.id));
        await tx.insert(replenishmentApprovals).values({requestId:request.id,decision:'REJECT',proposedQty:request.proposedQty,approvedQty:null,note:data.ownerNote,decidedBy:actor.id});
        await tx.insert(replenishmentEvents).values({requestId:request.id,actorId:actor.id,actorName:actor.name,action:'REJECTED',note:data.ownerNote,fromStatus:request.status,toStatus:'REJECTED'});
        await notify({organizationId:actor.organizationId,type:'REPLENISHMENT_REJECTED',title:'Demande refusée',description:`${request.reference} : ${data.ownerNote || 'refus du propriétaire'}.`,targetRoles:['CENTRAL_MANAGER','SELLER'],targetSiteId:request.targetSiteId,businessRef:request.reference},tx);
        await recordAudit({actor,action:'REPLENISHMENT_REJECTED',entityType:'replenishment_request',entityId:request.id,siteId:request.targetSiteId,summary:`${request.reference} refusée.`},tx);
        return ok({transferId:null});
      }
      if (request.unit!=='CARTON' || !request.packagingVariantId || !request.sourceSiteId) throw new BusinessRuleError('Ancienne demande sans contrat physique : réconciliation ou nouvelle proposition requise.');
      const approvedQty=data.cartonIds.length;
      if (approvedQty>request.proposedQty || (data.approvedQty!==undefined && data.approvedQty!==approvedQty)) throw new BusinessRuleError('La quantité autorisée doit correspondre aux cartons sélectionnés, sans dépasser la proposition.');
      await lockReservationSites(tx,actor.organizationId,request.sourceSiteId,request.targetSiteId);
      const [product]=await tx.select().from(products).where(and(eq(products.id,request.productId),eq(products.organizationId,actor.organizationId))).for('update').limit(1);
      if (!product?.isActive) throw new BusinessRuleError('Poisson actif introuvable.');
      const [variant]=await tx.select().from(productPackagingVariants).where(and(eq(productPackagingVariants.id,request.packagingVariantId),eq(productPackagingVariants.organizationId,actor.organizationId))).for('update').limit(1);
      if (!variant?.isActive || variant.productId!==product.id) throw new BusinessRuleError('Format actif incompatible avec le poisson.');
      const cartons=await tx.select().from(inventoryCartons).where(and(eq(inventoryCartons.organizationId,actor.organizationId),inArray(inventoryCartons.id,data.cartonIds))).orderBy(asc(inventoryCartons.id)).for('update');
      if (cartons.length!==approvedQty || cartons.some(c=>c.productId!==product.id || c.packagingVariantId!==variant.id || c.currentSiteId!==request.sourceSiteId || c.status!=='IN_STOCK' || c.saleId || c.soldAt || c.weightSource!=='MEASURED' || !c.weightVerifiedAt || !c.weightVerifiedBy || !c.inventoryLotId)) throw new BusinessRuleError('Chaque carton doit être disponible, pesé et vérifié dans l’entrepôt source, avec son lot d’origine.');
      const discounts=await tx.select().from(cartonDiscountAssignments).where(and(inArray(cartonDiscountAssignments.inventoryCartonId,data.cartonIds),eq(cartonDiscountAssignments.status,'ACTIVE')));
      if (discounts.some(d=>d.organizationId!==actor.organizationId || d.targetSiteId!==request.targetSiteId)) throw new BusinessRuleError('Un carton remisé est réservé à une autre boutique.');
      for (const lotId of [...new Set(cartons.map(c=>c.inventoryLotId!))].sort()) await assertReservationLot(tx,actor.organizationId,lotId,request.sourceSiteId,product.id,variant.id);
      const balance=await assertReservationProjection(tx,actor.organizationId,request.sourceSiteId,product.id,variant.id);
      const grams=cartons.reduce((n,c)=>n+c.netWeightGrams,0);
      if (!Number.isSafeInteger(grams) || grams>MAX_FCFA_AMOUNT || balance.availableQty<approvedQty || balance.availableWeightGrams<grams) throw new BusinessRuleError('Quantité ou poids disponible insuffisant.');
      const reference=await nextReference(tx,{table:'stock_transfers',prefix:'TRF',organizationId:actor.organizationId});
      const [transfer]=await tx.insert(stockTransfers).values({organizationId:actor.organizationId,reference,replenishmentRequestId:request.id,sourceSiteId:request.sourceSiteId,destinationSiteId:request.targetSiteId,productId:product.id,packagingVariantId:variant.id,unit:'CARTON',approvedQty,status:'PREPARING'}).returning({id:stockTransfers.id});
      if (!transfer) throw new BusinessRuleError('Création du transfert impossible.');
      await tx.update(replenishmentRequests).set({status:'APPROVED',approvedQty,ownerNote:data.ownerNote,decidedBy:actor.id,decidedAt:now,updatedAt:now}).where(eq(replenishmentRequests.id,request.id));
      await tx.insert(replenishmentApprovals).values({requestId:request.id,decision:'APPROVE',proposedQty:request.proposedQty,approvedQty,note:data.ownerNote,decidedBy:actor.id});
      await tx.update(inventoryCartons).set({status:'RESERVED',updatedAt:now}).where(inArray(inventoryCartons.id,data.cartonIds));
      await tx.insert(stockTransferCartonItems).values(cartons.map(c=>({transferId:transfer.id,inventoryCartonId:c.id,sourceLotId:c.inventoryLotId!,cartonReferenceSnapshot:c.cartonReference,netWeightGramsSnapshot:c.netWeightGrams,reservationStatus:'RESERVED',reservedAt:now})));
      await applyBalanceDelta(tx,actor.organizationId,{siteId:request.sourceSiteId,productId:product.id,packagingVariantId:variant.id,availableDelta:-approvedQty,availableWeightDelta:-grams,reservedDelta:approvedQty,reservedWeightDelta:grams});
      await tx.insert(replenishmentEvents).values({requestId:request.id,actorId:actor.id,actorName:actor.name,action:'APPROVED',note:`${approvedQty} cartons identifiés, ${grams} g. ${data.ownerNote}`,fromStatus:request.status,toStatus:'APPROVED'});
      await tx.insert(stockTransferEvents).values({transferId:transfer.id,actorId:actor.id,actorName:actor.name,action:'RESERVED',note:`${approvedQty} cartons identifiés, ${grams} g.`});
      await notify({organizationId:actor.organizationId,type:'REPLENISHMENT_APPROVED',title:'Cartons réservés par le propriétaire',description:`${request.reference} : ${approvedQty} cartons identifiés, ${grams} g, pour ${reference}. Expédition complète uniquement après confirmation de chaque carton réservé. Réception encore suspendue.`,targetRoles:['CENTRAL_MANAGER','SELLER'],targetSiteId:request.targetSiteId,businessRef:reference},tx);
      await recordAudit({actor,action:'REPLENISHMENT_APPROVED',entityType:'replenishment_request',entityId:request.id,siteId:request.targetSiteId,summary:`${request.reference} : ${approvedQty} cartons et ${grams} g réservés.`,metadata:{transferId:transfer.id,cartonIds:data.cartonIds,weightGrams:grams,sourceSiteId:request.sourceSiteId}},tx);
      return ok({transferId:transfer.id});
    });
  } catch(error) { return fail(error instanceof BusinessRuleError || (error as Error)?.name==='PermissionError' ? (error as Error).message : 'Décision non enregistrée ; aucune réservation conservée. Contrôlez les données avant de réessayer.'); }
}

/** Libération des seuls cartons de cette réservation, sans écrêtage de quantité. */
export async function cancelReplenishment(actor: Actor,input:unknown):Promise<Result<null>> {
  try {
    assertPermission(actor,'REPLENISHMENT_APPROVE');
    if (actor.role!=='OWNER') return fail('Annulation réservée au propriétaire.');
    const parsed=cancelSchema.safeParse(input);if(!parsed.success)return fail(parsed.error.issues[0]?.message ?? 'Annulation invalide.');
    const data=parsed.data,db=await getDb();
    return await db.transaction(async transaction=>{
      const tx=transaction as unknown as Database;
      await readReservationActor(tx,actor);
      const [request]=await tx.select().from(replenishmentRequests).where(and(eq(replenishmentRequests.id,data.requestId),eq(replenishmentRequests.organizationId,actor.organizationId))).for('update').limit(1);
      if(!request)throw new BusinessRuleError('Demande introuvable.');
      if(request.status==='CANCELLED')return ok(null);
      if(!['PENDING_OWNER_APPROVAL','APPROVED','PREPARING'].includes(request.status))throw new BusinessRuleError('Cette demande ne peut plus être annulée.');
      const [transfer]=await tx.select().from(stockTransfers).where(eq(stockTransfers.replenishmentRequestId,request.id)).for('update').limit(1);
      const now=new Date();
      if(transfer){
        if(transfer.organizationId!==actor.organizationId || transfer.status!=='PREPARING' || transfer.dispatchedQty!==0 || !request.sourceSiteId || request.sourceSiteId!==transfer.sourceSiteId || !request.packagingVariantId)throw new BusinessRuleError('Transfert expédié ou historique non réconcilié : annulation automatique interdite.');
        await lockReservationSites(tx,actor.organizationId,transfer.sourceSiteId,transfer.destinationSiteId,false);
        await tx.select().from(products).where(eq(products.id,request.productId)).for('update');
        const items=await tx.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,transfer.id)).orderBy(asc(stockTransferCartonItems.inventoryCartonId));
        if(items.length!==transfer.approvedQty || items.some(i=>i.reservationStatus!=='RESERVED' || !i.sourceLotId))throw new BusinessRuleError('Réservation nominative incomplète : aucune libération agrégée.');
        const ids=items.map(i=>i.inventoryCartonId);
        const cartons=await tx.select().from(inventoryCartons).where(inArray(inventoryCartons.id,ids)).orderBy(asc(inventoryCartons.id)).for('update');
        await tx.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,transfer.id)).orderBy(asc(stockTransferCartonItems.inventoryCartonId)).for('update');
        if(cartons.length!==items.length || cartons.some(c=>{const item=items.find(i=>i.inventoryCartonId===c.id)!;return c.organizationId!==actor.organizationId || c.currentSiteId!==transfer.sourceSiteId || c.productId!==request.productId || c.packagingVariantId!==request.packagingVariantId || c.status!=='RESERVED' || c.saleId || c.soldAt || c.weightSource!=='MEASURED' || !c.weightVerifiedAt || !c.weightVerifiedBy || c.inventoryLotId!==item.sourceLotId || c.netWeightGrams!==item.netWeightGramsSnapshot || c.cartonReference!==item.cartonReferenceSnapshot;}))throw new BusinessRuleError('Cartons réservés modifiés ou déplacés : réconciliation requise.');
        for(const lotId of [...new Set(items.map(i=>i.sourceLotId!))].sort())await assertReservationLot(tx,actor.organizationId,lotId,transfer.sourceSiteId,request.productId,request.packagingVariantId);
        await assertReservationProjection(tx,actor.organizationId,transfer.sourceSiteId,request.productId,request.packagingVariantId);
        const grams=items.reduce((n,i)=>n+i.netWeightGramsSnapshot,0);
        await tx.update(inventoryCartons).set({status:'IN_STOCK',updatedAt:now}).where(inArray(inventoryCartons.id,ids));
        await tx.update(stockTransferCartonItems).set({reservationStatus:'RELEASED',releasedAt:now}).where(eq(stockTransferCartonItems.transferId,transfer.id));
        await applyBalanceDelta(tx,actor.organizationId,{siteId:transfer.sourceSiteId,productId:request.productId,packagingVariantId:request.packagingVariantId,availableDelta:ids.length,availableWeightDelta:grams,reservedDelta:-ids.length,reservedWeightDelta:-grams});
        await tx.update(stockTransfers).set({status:'CANCELLED',updatedAt:now}).where(eq(stockTransfers.id,transfer.id));
        await tx.insert(stockTransferEvents).values({transferId:transfer.id,actorId:actor.id,actorName:actor.name,action:'RESERVATION_RELEASED',note:data.ownerNote});
      }else if(request.status!=='PENDING_OWNER_APPROVAL')throw new BusinessRuleError('Transfert absent pour une demande approuvée : réconciliation requise.');
      await tx.update(replenishmentRequests).set({status:'CANCELLED',ownerNote:data.ownerNote,decidedBy:actor.id,decidedAt:now,updatedAt:now}).where(eq(replenishmentRequests.id,request.id));
      await tx.insert(replenishmentApprovals).values({requestId:request.id,decision:'CANCEL',proposedQty:request.proposedQty,approvedQty:request.approvedQty,note:data.ownerNote,decidedBy:actor.id});
      await tx.insert(replenishmentEvents).values({requestId:request.id,actorId:actor.id,actorName:actor.name,action:'CANCELLED',note:data.ownerNote,fromStatus:request.status,toStatus:'CANCELLED'});
      await notify({organizationId:actor.organizationId,type:'REPLENISHMENT_REJECTED',title:'Demande annulée',description:`${request.reference} : réservation libérée si elle existait.`,targetRoles:['CENTRAL_MANAGER','SELLER'],targetSiteId:request.targetSiteId,businessRef:request.reference},tx);
      await recordAudit({actor,action:'REPLENISHMENT_CANCELLED',entityType:'replenishment_request',entityId:request.id,siteId:request.targetSiteId,summary:`${request.reference} annulée et cartons réservés libérés.`,metadata:{transferId:transfer?.id ?? null}},tx);
      return ok(null);
    });
  }catch(error){return fail(error instanceof BusinessRuleError || (error as Error)?.name==='PermissionError' ? (error as Error).message : 'Annulation non enregistrée ; aucune réservation libérée.');}
}
