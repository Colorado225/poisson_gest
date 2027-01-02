import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../db/client';
import { inventoryCartons, inventoryLots, sites, users } from '../db/schema';
import { BusinessRuleError, type Actor } from '../policies/permissions';
import { lockBalance } from './stock.service';

export async function readReservationActor(db: Database, actor: Actor) {
  const [user] = await db.select().from(users).where(and(eq(users.id, actor.id), eq(users.organizationId, actor.organizationId))).for('share').limit(1);
  if (!user?.isActive || user.role !== actor.role || !['OWNER','CENTRAL_MANAGER'].includes(user.role)) throw new BusinessRuleError('Compte actif autorisé introuvable.');
  return user;
}

export async function lockReservationSites(db: Database, organizationId: string, sourceId: string, targetId: string, requireActive = true) {
  if (sourceId === targetId) throw new BusinessRuleError('La source et la destination doivent être distinctes.');
  const rows = await db.select().from(sites).where(and(eq(sites.organizationId, organizationId), inArray(sites.id, [sourceId,targetId]))).orderBy(asc(sites.id)).for('update');
  const source = rows.find(s=>s.id===sourceId), target = rows.find(s=>s.id===targetId);
  if (!source || !target || source.type !== 'CENTRAL_WAREHOUSE' || target.type !== 'SHOP' || (requireActive && (!source.isActive || !target.isActive))) throw new BusinessRuleError('Entrepôt source ou boutique cible non autorisés.');
  return { source,target };
}

/** Les disponibles excluent les réservés, chaque poids provient des cartons physiques. */
export async function assertReservationProjection(db: Database, organizationId: string, siteId: string, productId: string, variantId: string) {
  const balance = await lockBalance(db, siteId, productId, variantId);
  const physical = await db.select().from(inventoryCartons).where(and(eq(inventoryCartons.organizationId, organizationId), eq(inventoryCartons.currentSiteId, siteId), eq(inventoryCartons.productId, productId), eq(inventoryCartons.packagingVariantId, variantId)));
  const expected = (states: string[]) => {
    const rows = physical.filter(c=>states.includes(c.status));
    return { qty:rows.length, grams:rows.reduce((n,c)=>n+c.netWeightGrams,0) };
  };
  const available=expected(['IN_STOCK','RETURNED']), reserved=expected(['RESERVED']), transit=expected(['IN_TRANSIT']);
  if (!balance || balance.organizationId!==organizationId || balance.availableQty!==available.qty || balance.availableWeightGrams!==available.grams || balance.reservedQty!==reserved.qty || balance.reservedWeightGrams!==reserved.grams || balance.inTransitQty!==transit.qty || balance.inTransitWeightGrams!==transit.grams) throw new BusinessRuleError('Projection physique divergente : réconciliation préalable obligatoire.');
  return balance;
}

export async function assertReservationLot(db: Database, organizationId: string, lotId: string, sourceSiteId: string, productId: string, variantId: string) {
  const [lot] = await db.select().from(inventoryLots).where(and(eq(inventoryLots.id,lotId),eq(inventoryLots.organizationId,organizationId))).for('update').limit(1);
  if (!lot || lot.unit!=='CARTON' || lot.siteId!==sourceSiteId || lot.productId!==productId || lot.packagingVariantId!==variantId || lot.status!=='AVAILABLE') throw new BusinessRuleError('Lot source disponible et cohérent requis.');
  const physical=await db.select().from(inventoryCartons).where(and(eq(inventoryCartons.inventoryLotId,lot.id),inArray(inventoryCartons.status,['IN_STOCK','RETURNED','RESERVED','IN_TRANSIT'])));
  if (physical.some(c=>c.organizationId!==organizationId || c.currentSiteId!==sourceSiteId || c.productId!==productId || c.packagingVariantId!==variantId) || lot.availableQty!==physical.length || lot.totalWeightGrams===null || lot.totalWeightGrams!==physical.reduce((n,c)=>n+c.netWeightGrams,0)) throw new BusinessRuleError('Quantité ou poids du lot divergent des cartons : réservation bloquée.');
  return lot;
}
