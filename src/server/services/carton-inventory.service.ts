import 'server-only';
import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { cartonInventoryEvents, cartonDiscountAssignments, inventoryCartons, inventoryLots, products, sites, users } from '../db/schema';
import { assertPermission, BusinessRuleError, PermissionError, type Actor } from '../policies/permissions';
import { applyBalanceDelta, lockBalance, recordMovement } from './stock.service';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';
import { MAX_CARTON_WEIGHT_GRAMS, MAX_FCFA_AMOUNT } from '@/lib/carton-pricing';

export const cartonInventoryInputSchema = z.object({
  cartonId: z.uuid(), siteId: z.uuid(),
  confirmPhysicalCheck: z.literal(true),
  action: z.enum(['WEIGH', 'CONFIRM_PRESENT', 'MARK_DAMAGED', 'MARK_MISSING']),
  expectedWeightGrams: z.number().int().positive().max(MAX_CARTON_WEIGHT_GRAMS),
  expectedWeightSource: z.enum(['MEASURED', 'LEGACY_ESTIMATED']),
  expectedStatus: z.literal('IN_STOCK'),
  weightGrams: z.number().int().min(100).max(MAX_CARTON_WEIGHT_GRAMS).optional(),
  reason: z.string().trim().min(3).max(300),
  evidence: z.string().trim().min(3).max(500),
  idempotencyKey: z.string().trim().min(8).max(120),
}).strict().superRefine((d, ctx) => {
  if ((d.action === 'WEIGH') !== (d.weightGrams !== undefined)) ctx.addIssue({ code: 'custom', message: 'Un nouveau poids est requis uniquement pour une pesée.' });
});

/** Correction d'un seul carton, jamais d'une quantité anonyme ni d'une masse moyenne. */
export async function recordCartonInventoryEvent(actor: Actor, input: unknown): Promise<Result<{ eventId: string; duplicate: boolean }>> {
  try {
    const parsed = cartonInventoryInputSchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Constat invalide.');
    const data = parsed.data;
    const actionLabel = { WEIGH:'Pesée vérifiée', CONFIRM_PRESENT:'Présence confirmée', MARK_DAMAGED:'Déclaré endommagé', MARK_MISSING:'Déclaré manquant' }[data.action];
    assertPermission(actor, data.action === 'CONFIRM_PRESENT' ? 'DAILY_COUNT_CREATE' : 'STOCK_ADJUSTMENT_APPROVE', data.siteId);
    if (data.action !== 'CONFIRM_PRESENT' && actor.role !== 'OWNER') return fail('Seul le propriétaire corrige un poids ou retire un carton du stock.');
    const requestHash = createHash('sha256').update(JSON.stringify({ ...data, actorId: actor.id })).digest('hex');
    const db = await getDb();
    return await db.transaction(async transaction => {
      const tx = transaction as unknown as Database;
      const [author] = await tx.select().from(users).where(and(eq(users.id, actor.id), eq(users.organizationId, actor.organizationId))).for('share').limit(1);
      if (!author?.isActive || author.role !== actor.role || (author.role !== 'OWNER' && (author.role !== 'CENTRAL_MANAGER' || author.assignedSiteId !== data.siteId))) throw new BusinessRuleError('Compte actif ou affectation non autorisés.');
      // Même ordre que les réceptions : site, produit, carton, lot, projection.
      const [site] = await tx.select().from(sites).where(and(eq(sites.id, data.siteId), eq(sites.organizationId, actor.organizationId))).for('update').limit(1);
      if (!site?.isActive || (actor.role === 'CENTRAL_MANAGER' && site.type !== 'CENTRAL_WAREHOUSE')) throw new BusinessRuleError('Établissement actif non autorisé.');
      const [replay] = await tx.select().from(cartonInventoryEvents).where(and(eq(cartonInventoryEvents.organizationId, actor.organizationId), eq(cartonInventoryEvents.idempotencyKey, data.idempotencyKey))).limit(1);
      if (replay) {
        if (replay.requestHash !== requestHash) throw new BusinessRuleError('Clé d’idempotence déjà utilisée avec un autre constat.');
        return ok({ eventId: replay.id, duplicate: true });
      }
      const [reference] = await tx.select({ productId: inventoryCartons.productId }).from(inventoryCartons).where(and(eq(inventoryCartons.id, data.cartonId), eq(inventoryCartons.organizationId, actor.organizationId), eq(inventoryCartons.currentSiteId, site.id))).limit(1);
      if (!reference) throw new BusinessRuleError('Carton introuvable dans cet établissement.');
      const [product] = await tx.select().from(products).where(and(eq(products.id, reference.productId), eq(products.organizationId, actor.organizationId))).for('update').limit(1);
      if (!product) throw new BusinessRuleError('Poisson introuvable.');
      const [carton] = await tx.select().from(inventoryCartons).where(and(eq(inventoryCartons.id, data.cartonId), eq(inventoryCartons.organizationId, actor.organizationId))).for('update').limit(1);
      if (!carton || carton.currentSiteId !== site.id || carton.status !== 'IN_STOCK' || carton.saleId || carton.soldAt || carton.netWeightGrams !== data.expectedWeightGrams || carton.weightSource !== data.expectedWeightSource) throw new BusinessRuleError('Carton déplacé, indisponible ou modifié : actualisez avant de recommencer.');
      if (data.action === 'WEIGH' && !product.isActive) throw new BusinessRuleError('Poisson désactivé : vérification commerciale bloquée.');
      const [discount] = await tx.select({ id: cartonDiscountAssignments.id }).from(cartonDiscountAssignments).where(and(eq(cartonDiscountAssignments.inventoryCartonId, carton.id), eq(cartonDiscountAssignments.status, 'ACTIVE'))).limit(1);
      if (discount && data.action !== 'CONFIRM_PRESENT') throw new BusinessRuleError('Annulez la remise affectée avant de modifier ce carton.');

      const now = new Date();
      const newWeight = data.action === 'WEIGH' ? data.weightGrams! : carton.netWeightGrams;
      const newSource = data.action === 'WEIGH' ? 'MEASURED' as const : carton.weightSource;
      const newStatus = data.action === 'MARK_DAMAGED' ? 'DAMAGED' as const : data.action === 'MARK_MISSING' ? 'MISSING' as const : carton.status;
      if (data.action !== 'CONFIRM_PRESENT') {
        if (!carton.inventoryLotId || !carton.packagingVariantId) throw new BusinessRuleError('Origine ou format absent : réconciliation préalable obligatoire.');
        const [lot] = await tx.select().from(inventoryLots).where(and(eq(inventoryLots.id, carton.inventoryLotId), eq(inventoryLots.organizationId, actor.organizationId))).for('update').limit(1);
        if (!lot || lot.status !== 'AVAILABLE' || lot.unit !== 'CARTON' || lot.siteId !== site.id || lot.productId !== carton.productId || lot.packagingVariantId !== carton.packagingVariantId) throw new BusinessRuleError('Lot d’origine incohérent : aucune correction automatique.');
        const physical = await tx.select().from(inventoryCartons).where(and(eq(inventoryCartons.organizationId, actor.organizationId), eq(inventoryCartons.currentSiteId, site.id), eq(inventoryCartons.productId, carton.productId), eq(inventoryCartons.packagingVariantId, carton.packagingVariantId), inArray(inventoryCartons.status, ['IN_STOCK','RETURNED','RESERVED','IN_TRANSIT'])));
        const balance = await lockBalance(tx, site.id, carton.productId, carton.packagingVariantId);
        const weight = physical.reduce((n,c) => n + c.netWeightGrams, 0);
        if (!balance || balance.organizationId !== actor.organizationId || balance.reservedQty !== 0 || balance.inTransitQty !== 0 || balance.reservedWeightGrams !== 0 || balance.inTransitWeightGrams !== 0 || physical.some(c => c.status === 'RESERVED' || c.status === 'IN_TRANSIT') || balance.availableQty !== physical.length || balance.availableWeightGrams !== weight) throw new BusinessRuleError('Projection divergente ou opérations ouvertes : réconciliation préalable obligatoire.');
        const remaining = await tx.select().from(inventoryCartons).where(and(eq(inventoryCartons.inventoryLotId, lot.id), inArray(inventoryCartons.status, ['IN_STOCK','RETURNED','RESERVED','IN_TRANSIT'])));
        const lotWeight = remaining.reduce((n,c) => n+c.netWeightGrams,0);
        if (remaining.some(c=>c.currentSiteId!==site.id || c.status==='RESERVED' || c.status==='IN_TRANSIT') || lot.availableQty !== remaining.length || lot.totalWeightGrams === null || lot.totalWeightGrams !== lotWeight) throw new BusinessRuleError('Poids ou quantité du lot divergents : réconciliation préalable obligatoire.');
        const removed = newStatus !== 'IN_STOCK';
        const deltaWeight = removed ? -carton.netWeightGrams : newWeight - carton.netWeightGrams;
        if (lotWeight + deltaWeight > MAX_FCFA_AMOUNT || weight + deltaWeight > MAX_FCFA_AMOUNT) throw new BusinessRuleError('Poids hors limite de stockage.');
        await tx.update(inventoryLots).set({ totalWeightGrams: lotWeight + deltaWeight, availableQty: lot.availableQty - (removed ? 1 : 0), ...(removed && lot.availableQty === 1 ? { status: 'DEPLETED' as const } : {}) }).where(eq(inventoryLots.id, lot.id));
        await applyBalanceDelta(tx, actor.organizationId, { siteId:site.id, productId:carton.productId, packagingVariantId:carton.packagingVariantId, availableDelta:removed ? -1 : 0, availableWeightDelta:deltaWeight });
        if (removed) await recordMovement(tx, { organizationId:actor.organizationId, productId:carton.productId, packagingVariantId:carton.packagingVariantId, lotId:lot.id, sourceSiteId:site.id, qty:1, unit:'CARTON', type:'INVENTORY_ADJUSTMENT_APPROVED', businessRef:carton.id, note:`${newStatus === 'MISSING' ? 'Manquant' : 'Endommagé'} — ${data.reason}. Preuve : ${data.evidence}`, createdBy:actor.id });
        await tx.update(inventoryCartons).set({ netWeightGrams:newWeight, weightSource:newSource, status:newStatus, updatedAt:now, ...(data.action==='WEIGH' ? { weightVerifiedAt:now, weightVerifiedBy:actor.id } : {}) }).where(eq(inventoryCartons.id, carton.id));
      }
      const [event] = await tx.insert(cartonInventoryEvents).values({ organizationId:actor.organizationId, inventoryCartonId:carton.id, siteId:site.id, action:data.action, oldWeightGrams:carton.netWeightGrams, newWeightGrams:newWeight, oldWeightSource:carton.weightSource, newWeightSource:newSource, oldVerifiedAt:carton.weightVerifiedAt, oldVerifiedBy:carton.weightVerifiedBy, newVerifiedAt:data.action==='WEIGH' ? now : carton.weightVerifiedAt, newVerifiedBy:data.action==='WEIGH' ? actor.id : carton.weightVerifiedBy, oldStatus:carton.status, newStatus, reason:data.reason, evidence:data.evidence, actorId:actor.id, idempotencyKey:data.idempotencyKey, requestHash }).returning({ id:cartonInventoryEvents.id });
      if (!event) throw new BusinessRuleError('Événement physique non enregistré.');
      await recordAudit({ actor, action:`CARTON_${data.action}`, entityType:'inventory_carton', entityId:carton.id, siteId:site.id, summary:`${carton.cartonReference} : ${actionLabel} — ${data.reason}.`, metadata:{ eventId:event.id, oldWeightGrams:carton.netWeightGrams, newWeightGrams:newWeight, oldStatus:carton.status, newStatus, evidence:data.evidence } }, tx);
      if (data.action !== 'CONFIRM_PRESENT') await notify({ organizationId:actor.organizationId, type:'STOCK_ANOMALY', title:'Inventaire physique mis à jour', description:`${carton.cartonReference} : ${actionLabel}. ${data.reason}`, targetRoles:['OWNER','CENTRAL_MANAGER'], targetSiteId:site.id, businessRef:carton.id }, tx);
      return ok({ eventId:event.id, duplicate:false });
    });
  } catch (error) {
    return fail(error instanceof BusinessRuleError || error instanceof PermissionError ? error.message : 'Constat non enregistré ; aucune modification conservée. Contrôlez les données et réessayez.');
  }
}
