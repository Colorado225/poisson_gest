import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { collectCartonPreflight } from '@/lib/carton-preflight';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { recordOpeningStock } from '@/server/services/opening-stock.service';
import { recordCartonInventoryEvent } from '@/server/services/carton-inventory.service';
import { recordDailyCount, resolveAnomaly } from '@/server/services/stock-count.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { cartonInventoryEvents, inventoryCartons, inventoryLots, stockBalances, stockMovements, stockAnomalies, users, cartonDiscountAssignments, cartonDiscountBatches } from '@/server/db/schema';
import type { CartonInventoryCommand } from '@/lib/erp/types';

let ctx: TestContext;
beforeAll(async () => { ctx = await bootstrap(); });
afterAll(async () => { await ctx?.close(); });
async function fixture() {
  const variant=await createPackagingVariant(ctx.owner,{productId:ctx.products.tilapia.id,sku:uniqKey('INV'),label:'Nominal sans valeur de pesée',netWeightGrams:12000});
  if(!variant.ok) throw new Error(variant.error);
  const input={siteId:ctx.sites.central,packagingVariantId:variant.data.variantId,qty:2,unitCostFcfa:9000,cartonWeightsGrams:[15000,18000],confirmMeasuredWeights:true as const,note:'Relevé signé de stock initial',idempotencyKey:uniqKey('opening')};
  const opened=await recordOpeningStock(ctx.owner,input);
  if(!opened.ok) throw new Error(opened.error);
  const cartons=await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.inventoryLotId,opened.data.lotId)).orderBy(inventoryCartons.netWeightGrams);
  return {input,opened:opened.data,cartons,carton:cartons[0]!,variantId:variant.data.variantId};
}
function command(carton: Awaited<ReturnType<typeof fixture>>['carton'], action:CartonInventoryCommand['action']='WEIGH'):CartonInventoryCommand {
  return {cartonId:carton.id,siteId:carton.currentSiteId,action,expectedWeightGrams:carton.netWeightGrams,expectedWeightSource:carton.weightSource,expectedStatus:'IN_STOCK',...(action==='WEIGH'?{weightGrams:17500}:{}),reason:'Vérification physique',evidence:'Relevé signé INV-2027',idempotencyKey:uniqKey('physical'),confirmPhysicalCheck:true};
}
const balance=(variantId:string)=>ctx.db.select().from(stockBalances).where(and(eq(stockBalances.siteId,ctx.sites.central),eq(stockBalances.packagingVariantId,variantId)));

describe('Phase 3b — inventaire physique unitaire',()=>{
  it('refuse une ouverture sans pesées, fractionnaire, non attestée ou sans preuve',async()=>{
    const f=await fixture();
    for(const input of [{...f.input,idempotencyKey:uniqKey('bad'),cartonWeightsGrams:undefined},{...f.input,idempotencyKey:uniqKey('bad'),cartonWeightsGrams:[15000]},{...f.input,idempotencyKey:uniqKey('bad'),qty:1.5},{...f.input,idempotencyKey:uniqKey('bad'),confirmMeasuredWeights:false},{...f.input,idempotencyKey:uniqKey('bad'),note:''}]) expect((await recordOpeningStock(ctx.owner,input)).ok).toBe(false);
  });
  it('ouvre avec poids exacts, preuves OWNER, coût conservé et rejeu sans doublon',async()=>{
    const f=await fixture();
    expect(f.cartons.map(c=>c.netWeightGrams)).toEqual([15000,18000]);
    expect(f.cartons.every(c=>c.weightSource==='MEASURED' && c.weightVerifiedBy===ctx.owner.id)).toBe(true);
    const replay=await recordOpeningStock(ctx.owner,f.input);
    expect(replay.ok && replay.data.duplicate && replay.data.lotId===f.opened.lotId).toBe(true);
    expect((await recordOpeningStock(ctx.owner,{...f.input,note:'Autre justificatif'})).ok).toBe(false);
  });
  it('vérifie un carton historique estimé et maintient atomiquement lot/solde sans changer la quantité ou le coût',async()=>{
    const f=await fixture();
    await ctx.db.update(inventoryCartons).set({weightSource:'LEGACY_ESTIMATED',weightVerifiedAt:null,weightVerifiedBy:null}).where(eq(inventoryCartons.id,f.carton.id));
    const input=command({...f.carton,weightSource:'LEGACY_ESTIMATED'});
    const result=await recordCartonInventoryEvent(ctx.owner,input);
    expect(result.ok).toBe(true); if(!result.ok)throw new Error(result.error);
    const [carton]=await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.id,f.carton.id));
    expect(carton?.netWeightGrams).toBe(17500);expect(carton?.weightSource).toBe('MEASURED');
    expect(carton?.weightVerifiedBy).toBe(ctx.owner.id);
    const [lot]=await ctx.db.select().from(inventoryLots).where(eq(inventoryLots.id,f.opened.lotId));
    expect(lot?.totalWeightGrams).toBe(35500);expect(lot?.availableQty).toBe(2);expect(lot?.unitCost).toBe(9000);
    const [b]=await balance(f.variantId);expect(b?.availableQty).toBe(2);expect(b?.availableWeightGrams).toBe(35500);
    const [event]=await ctx.db.select().from(cartonInventoryEvents).where(eq(cartonInventoryEvents.id,result.data.eventId));
    expect(event?.oldWeightGrams).toBe(15000);expect(event?.newWeightGrams).toBe(17500);expect(event?.oldWeightSource).toBe('LEGACY_ESTIMATED');expect(event?.oldVerifiedAt).toBeNull();expect(event?.newVerifiedBy).toBe(ctx.owner.id);
    const replay=await recordCartonInventoryEvent(ctx.owner,input);expect(replay.ok && replay.data.duplicate).toBe(true);
    expect((await recordCartonInventoryEvent(ctx.owner,{...input,idempotencyKey:uniqKey('stale')})).ok).toBe(false);
  });
  it('le central confirme une présence mais ne corrige pas le poids ou le stock',async()=>{
    const f=await fixture();const before=await balance(f.variantId);
    expect((await recordCartonInventoryEvent(ctx.central,command(f.carton,'CONFIRM_PRESENT'))).ok).toBe(true);
    expect(await balance(f.variantId)).toEqual(before);
    for(const actor of [ctx.central,ctx.sellerA])expect((await recordCartonInventoryEvent(actor,command(f.carton))).ok).toBe(false);
    expect((await recordCartonInventoryEvent({...ctx.central,siteId:ctx.sites.shopA},command(f.carton,'CONFIRM_PRESENT'))).ok).toBe(false);
  });
  it('retire le carton endommagé exact et conserve son identité, son origine et un mouvement de 1 carton',async()=>{
    const f=await fixture();const result=await recordCartonInventoryEvent(ctx.owner,command(f.carton,'MARK_DAMAGED'));
    expect(result.ok).toBe(true);
    const [b]=await balance(f.variantId);expect(b?.availableQty).toBe(1);expect(b?.availableWeightGrams).toBe(18000);
    const [c]=await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.id,f.carton.id));
    expect(c?.status).toBe('DAMAGED');expect(c?.cartonReference).toBe(f.carton.cartonReference);expect(c?.inventoryLotId).toBe(f.opened.lotId);
    const movements=await ctx.db.select().from(stockMovements).where(and(eq(stockMovements.businessRef,f.carton.id),eq(stockMovements.type,'INVENTORY_ADJUSTMENT_APPROVED')));
    expect(movements).toHaveLength(1);expect(movements[0]?.qty).toBe(1);
    expect((await recordCartonInventoryEvent(ctx.owner,command(f.carton))).ok).toBe(false);
  });
  it('un carton manquant devient MISSING sans être confondu avec un dommage ni supprimé',async()=>{
    const f=await fixture();expect((await recordCartonInventoryEvent(ctx.owner,command(f.carton,'MARK_MISSING'))).ok).toBe(true);
    const snapshot=await buildSnapshot(ctx.owner);
    expect(snapshot.inventoryCartons.find(c=>c.id===f.carton.id)?.status).toBe('MISSING');
    expect(snapshot.cartonStock.find(s=>s.packagingVariantId===f.variantId)?.missingCartons).toBe(1);
    expect(snapshot.cartonStock.find(s=>s.packagingVariantId===f.variantId)?.damagedCartons).toBe(0);
  });
  it('bloque les cartons vendus, réservés, en transit et retournés',async()=>{
    for(const status of ['SOLD','RESERVED','IN_TRANSIT','RETURNED'] as const){
      const f=await fixture();await ctx.db.update(inventoryCartons).set({status}).where(eq(inventoryCartons.id,f.carton.id));
      expect((await recordCartonInventoryEvent(ctx.owner,command(f.carton))).ok).toBe(false);
    }
  });
  it('refuse la correction quand la projection ou le lot divergent, sans réparation implicite',async()=>{
    const f=await fixture();await ctx.db.update(stockBalances).set({availableWeightGrams:33001}).where(eq(stockBalances.packagingVariantId,f.variantId));
    expect((await recordCartonInventoryEvent(ctx.owner,command(f.carton))).ok).toBe(false);
    expect((await balance(f.variantId))[0]?.availableWeightGrams).toBe(33001);
    await ctx.db.update(stockBalances).set({availableWeightGrams:33000}).where(eq(stockBalances.packagingVariantId,f.variantId));
    await ctx.db.update(inventoryLots).set({totalWeightGrams:null}).where(eq(inventoryLots.id,f.opened.lotId));
    expect((await recordCartonInventoryEvent(ctx.owner,command(f.carton))).ok).toBe(false);
  });
  it('bloque les cartons remisés et les comptes désactivés en base',async()=>{
    const f=await fixture();
    const [batch]=await ctx.db.insert(cartonDiscountBatches).values({organizationId:ctx.organizationId,name:'Test inventaire',reason:'Remise affectée',discountType:'PERCENTAGE',discountValue:10,sourceSiteId:ctx.sites.central,targetSiteId:ctx.sites.shopA,startsAt:new Date(),createdBy:ctx.owner.id,status:'ACTIVE'}).returning();
    await ctx.db.insert(cartonDiscountAssignments).values({organizationId:ctx.organizationId,discountBatchId:batch!.id,inventoryCartonId:f.carton.id,targetSiteId:ctx.sites.shopA});
    expect((await recordCartonInventoryEvent(ctx.owner,command(f.carton))).ok).toBe(false);
    await ctx.db.update(users).set({isActive:false}).where(eq(users.id,ctx.owner.id));
    try{expect((await recordCartonInventoryEvent(ctx.owner,command(f.cartons[1]!))).ok).toBe(false);}finally{await ctx.db.update(users).set({isActive:true}).where(eq(users.id,ctx.owner.id));}
  });
  it('journal append-only, preuve complète et aucune fuite de journal au vendeur',async()=>{
    const f=await fixture();const r=await recordCartonInventoryEvent(ctx.owner,command(f.carton));expect(r.ok).toBe(true);if(!r.ok)return;
    await expect(ctx.db.update(cartonInventoryEvents).set({reason:'Effacement'}).where(eq(cartonInventoryEvents.id,r.data.eventId))).rejects.toThrow();
    await expect(ctx.db.delete(cartonInventoryEvents).where(eq(cartonInventoryEvents.id,r.data.eventId))).rejects.toThrow();
    expect((await buildSnapshot(ctx.sellerA)).cartonInventoryEvents).toHaveLength(0);
    expect((await buildSnapshot(ctx.owner)).cartonInventoryEvents.some(e=>e.id===r.data.eventId)).toBe(true);
  });
  it('annule carton, lot, projection et événement si l’audit échoue après les écritures',async()=>{
    const f=await fixture();const before=await balance(f.variantId);
    await ctx.db.execute(sql`CREATE FUNCTION fail_inventory_audit_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action LIKE 'CARTON_%' THEN RAISE EXCEPTION 'panne audit simulée'; END IF; RETURN NEW; END; $$`);
    await ctx.db.execute(sql`CREATE TRIGGER fail_inventory_audit_test BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_inventory_audit_test()`);
    try{expect((await recordCartonInventoryEvent(ctx.owner,command(f.carton))).ok).toBe(false);}finally{await ctx.db.execute(sql`DROP TRIGGER fail_inventory_audit_test ON audit_logs`);await ctx.db.execute(sql`DROP FUNCTION fail_inventory_audit_test()`);}
    expect(await balance(f.variantId)).toEqual(before);
    expect((await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.id,f.carton.id)))[0]?.netWeightGrams).toBe(15000);
    expect((await ctx.db.select().from(inventoryLots).where(eq(inventoryLots.id,f.opened.lotId)))[0]?.totalWeightGrams).toBe(33000);
    expect(await ctx.db.select().from(cartonInventoryEvents).where(eq(cartonInventoryEvents.inventoryCartonId,f.carton.id))).toHaveLength(0);
  });
  it('ferme la correction anonyme d’un écart agrégé sans modifier le stock',async()=>{
    const f=await fixture(); const before=await balance(f.variantId);
    const counted=await recordDailyCount(ctx.central,{siteId:ctx.sites.central,productId:ctx.products.tilapia.id,packagingVariantId:f.variantId,physicalQty:1,comment:'Un carton absent, à identifier'});
    expect(counted.ok).toBe(true);
    expect((await balance(f.variantId))[0]?.availableQty).toBe(before[0]?.availableQty);
    const beforeResolve=await balance(f.variantId);
    const [anomaly]=await ctx.db.select().from(stockAnomalies).where(eq(stockAnomalies.packagingVariantId,f.variantId));
    const result=await resolveAnomaly(ctx.owner,{anomalyId:anomaly!.id,decision:'APPROVE_ADJUSTMENT',note:'Tentative correction anonyme'});
    expect(result.ok).toBe(false);expect(await balance(f.variantId)).toEqual(beforeResolve);
    expect((await resolveAnomaly(ctx.owner,{anomalyId:anomaly!.id,decision:'REJECT',note:'Carton à identifier dans le journal physique'})).ok).toBe(true);
  });
  it('préflight détecte un écart de poids même lorsque le nombre de cartons reste exact',async()=>{
    const f=await fixture();
    await ctx.db.update(stockBalances).set({availableWeightGrams:33001}).where(eq(stockBalances.packagingVariantId,f.variantId));
    const report=await collectCartonPreflight(ctx.db);
    expect(report.ready).toBe(false);
    expect(report.projections.some(p=>p.packaging_variant_id===f.variantId)).toBe(true);
    expect((await balance(f.variantId))[0]?.availableWeightGrams).toBe(33001);
  });
  it('valide strictement attestation, poids et preuve, et refuse toute organisation étrangère',async()=>{
    const f=await fixture();
    for(const value of [{...command(f.carton),confirmPhysicalCheck:false},{...command(f.carton),weightGrams:15000.5},{...command(f.carton),evidence:''},{...command(f.carton),unit:'KG'}])expect((await recordCartonInventoryEvent(ctx.owner,value)).ok).toBe(false);
    expect((await recordCartonInventoryEvent({...ctx.owner,organizationId:'00000000-0000-4000-8000-000000000001'},command(f.carton))).ok).toBe(false);
  });
});
