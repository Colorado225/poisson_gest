import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { recordOpeningStock } from '@/server/services/opening-stock.service';
import { proposeReplenishment, decideReplenishment, cancelReplenishment } from '@/server/services/replenishment.service';
import { dispatchTransfer, receiveTransfer } from '@/server/services/transfer.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { collectCartonPreflight } from '@/lib/carton-preflight';
import { inventoryCartons, inventoryLots, stockBalances, stockTransfers, stockTransferCartonItems, replenishmentRequests, users, sites, cartonDiscountAssignments, cartonDiscountBatches } from '@/server/db/schema';

let ctx:TestContext;
beforeAll(async()=>{ctx=await bootstrap();});
afterAll(async()=>{await ctx?.close();});
async function fixture(){
  const variant=await createPackagingVariant(ctx.owner,{productId:ctx.products.tilapia.id,sku:uniqKey('RES'),label:'Format descriptif de test',netWeightGrams:12000});
  if(!variant.ok)throw new Error(variant.error);
  const opened=await recordOpeningStock(ctx.owner,{siteId:ctx.sites.central,packagingVariantId:variant.data.variantId,qty:3,unitCostFcfa:9000,cartonWeightsGrams:[15000,20000,18000],confirmMeasuredWeights:true,note:'Relevé initial signé de test',idempotencyKey:uniqKey('open-res')});
  if(!opened.ok)throw new Error(opened.error);
  const cartons=await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.inventoryLotId,opened.data.lotId)).orderBy(inventoryCartons.netWeightGrams);
  const requestId=await propose(variant.data.variantId);
  return {variantId:variant.data.variantId,lotId:opened.data.lotId,cartons,requestId,ids:[cartons[0]!.id,cartons[2]!.id]};
}
async function propose(variantId:string,targetSiteId?:string){
  const r=await proposeReplenishment(ctx.central,{targetSiteId:targetSiteId??ctx.sites.shopA,productId:ctx.products.tilapia.id,packagingVariantId:variantId,proposedQty:2,reason:'Besoin boutique documenté'});
  if(!r.ok)throw new Error(r.error);return r.data.requestId;
}
const approval=(f:Awaited<ReturnType<typeof fixture>>)=>({requestId:f.requestId,decision:'APPROVE',cartonIds:f.ids,approvedQty:2,ownerNote:'Sélection physique vérifiée'});
const balance=(variantId:string)=>ctx.db.select().from(stockBalances).where(and(eq(stockBalances.siteId,ctx.sites.central),eq(stockBalances.packagingVariantId,variantId)));

describe('Phase 4a — approbation et réservation nominatives',()=>{
  it('enregistre la source affectée du central et refuse une source client substituée',async()=>{
    const f=await fixture();
    const [request]=await ctx.db.select().from(replenishmentRequests).where(eq(replenishmentRequests.id,f.requestId));
    expect(request?.sourceSiteId).toBe(ctx.sites.central);
    const invalid=await proposeReplenishment(ctx.central,{sourceSiteId:ctx.sites.shopB,targetSiteId:ctx.sites.shopA,productId:ctx.products.tilapia.id,packagingVariantId:f.variantId,proposedQty:2,reason:'Source remplacée'});
    expect(invalid.ok).toBe(false);
  });
  it('exige les identifiants : ni quantité seule, ni doublon, ni quantité incohérente',async()=>{
    const f=await fixture();
    for(const value of [{requestId:f.requestId,decision:'APPROVE',approvedQty:2},{...approval(f),cartonIds:[f.ids[0],f.ids[0]]},{...approval(f),approvedQty:1},{...approval(f),cartonIds:f.cartons.map(c=>c.id),approvedQty:3}])expect((await decideReplenishment(ctx.owner,value)).ok).toBe(false);
    expect((await balance(f.variantId))[0]?.reservedQty).toBe(0);
  });
  it('réserve uniquement les cartons OWNER : 2 cartons, 35 kg ; le troisième et le coût du lot restent inchangés',async()=>{
    const f=await fixture();const r=await decideReplenishment(ctx.owner,approval(f));expect(r.ok).toBe(true);if(!r.ok)throw new Error(r.error);
    const [b]=await balance(f.variantId);expect(b?.availableQty).toBe(1);expect(b?.availableWeightGrams).toBe(18000);expect(b?.reservedQty).toBe(2);expect(b?.reservedWeightGrams).toBe(35000);
    const rows=await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.inventoryLotId,f.lotId));
    expect(rows.filter(c=>c.status==='RESERVED').map(c=>c.id).sort()).toEqual([...f.ids].sort());
    const [lot]=await ctx.db.select().from(inventoryLots).where(eq(inventoryLots.id,f.lotId));expect(lot?.availableQty).toBe(3);expect(lot?.totalWeightGrams).toBe(53000);expect(lot?.unitCost).toBe(9000);
    const items=await ctx.db.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,r.data.transferId!));
    expect(items.map(i=>i.inventoryCartonId).sort()).toEqual([...f.ids].sort());expect(items.reduce((n,i)=>n+i.netWeightGramsSnapshot,0)).toBe(35000);
    const diagnostic=await collectCartonPreflight(ctx.db);expect(diagnostic.projections.some(p=>p.packaging_variant_id===f.variantId)).toBe(false);
  });
  it('rejoue la même approbation sans double réservation et refuse une autre sélection',async()=>{
    const f=await fixture();const first=await decideReplenishment(ctx.owner,approval(f));const replay=await decideReplenishment(ctx.owner,approval(f));
    expect(first.ok&&replay.ok&&first.data.transferId===replay.data.transferId).toBe(true);
    expect((await balance(f.variantId))[0]?.reservedQty).toBe(2);
    expect((await decideReplenishment(ctx.owner,{...approval(f),cartonIds:[f.cartons[1]!.id,f.cartons[2]!.id]})).ok).toBe(false);
  });
  it('empêche un second transfert de réserver les mêmes cartons',async()=>{
    const f=await fixture();expect((await decideReplenishment(ctx.owner,approval(f))).ok).toBe(true);
    const second=await propose(f.variantId,ctx.sites.shopB);
    expect((await decideReplenishment(ctx.owner,{...approval(f),requestId:second})).ok).toBe(false);
    expect((await balance(f.variantId))[0]?.reservedQty).toBe(2);
  });
  it('bloque poids estimés, mauvaise boutique source et groupe divergent sans réparer les stocks',async()=>{
    const f=await fixture();
    await ctx.db.update(inventoryCartons).set({weightSource:'LEGACY_ESTIMATED',weightVerifiedAt:null,weightVerifiedBy:null}).where(eq(inventoryCartons.id,f.ids[0]!));
    expect((await decideReplenishment(ctx.owner,approval(f))).ok).toBe(false);
    const g=await fixture();await ctx.db.update(stockBalances).set({availableWeightGrams:53001}).where(eq(stockBalances.packagingVariantId,g.variantId));
    expect((await decideReplenishment(ctx.owner,approval(g))).ok).toBe(false);expect((await balance(g.variantId))[0]?.availableWeightGrams).toBe(53001);
    const h=await fixture();await ctx.db.update(inventoryCartons).set({currentSiteId:ctx.sites.shopB}).where(eq(inventoryCartons.id,h.ids[0]!));
    expect((await decideReplenishment(ctx.owner,approval(h))).ok).toBe(false);
  });
  it('réserve à la seule boutique imposée par une remise active',async()=>{
    const f=await fixture();
    const [batch]=await ctx.db.insert(cartonDiscountBatches).values({organizationId:ctx.organizationId,name:'Destination imposée',reason:'Écoulement ciblé',discountType:'PERCENTAGE',discountValue:10,sourceSiteId:ctx.sites.central,targetSiteId:ctx.sites.shopB,startsAt:new Date(),createdBy:ctx.owner.id,status:'ACTIVE'}).returning();
    await ctx.db.insert(cartonDiscountAssignments).values({organizationId:ctx.organizationId,discountBatchId:batch!.id,inventoryCartonId:f.ids[0]!,targetSiteId:ctx.sites.shopB});
    expect((await decideReplenishment(ctx.owner,approval(f))).ok).toBe(false);
    const correct=await propose(f.variantId,ctx.sites.shopB);
    expect((await decideReplenishment(ctx.owner,{...approval(f),requestId:correct})).ok).toBe(true);
  });
  it('OWNER seul : central/vendeur, compte désactivé, organisation étrangère et destination inactive refusés',async()=>{
    const f=await fixture();
    for(const actor of [ctx.central,ctx.sellerA,{...ctx.owner,organizationId:'00000000-0000-4000-8000-000000000001'}])expect((await decideReplenishment(actor,approval(f))).ok).toBe(false);
    await ctx.db.update(users).set({isActive:false}).where(eq(users.id,ctx.owner.id));
    try{expect((await decideReplenishment(ctx.owner,approval(f))).ok).toBe(false);}finally{await ctx.db.update(users).set({isActive:true}).where(eq(users.id,ctx.owner.id));}
    await ctx.db.update(sites).set({isActive:false}).where(eq(sites.id,ctx.sites.shopA));
    try{expect((await decideReplenishment(ctx.owner,approval(f))).ok).toBe(false);}finally{await ctx.db.update(sites).set({isActive:true}).where(eq(sites.id,ctx.sites.shopA));}
  });
  it('une annulation libère les mêmes cartons/grammes, conserve les lignes et ne se rejoue pas en crédit supplémentaire',async()=>{
    const f=await fixture();const r=await decideReplenishment(ctx.owner,approval(f));expect(r.ok).toBe(true);
    expect((await cancelReplenishment(ctx.central,{requestId:f.requestId})).ok).toBe(false);
    expect((await cancelReplenishment(ctx.owner,{requestId:f.requestId,ownerNote:'Besoin annulé'})).ok).toBe(true);
    const [b]=await balance(f.variantId);expect(b?.availableQty).toBe(3);expect(b?.availableWeightGrams).toBe(53000);expect(b?.reservedQty).toBe(0);expect(b?.reservedWeightGrams).toBe(0);
    if(!r.ok)return;
    const items=await ctx.db.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,r.data.transferId!));expect(items).toHaveLength(2);expect(items.every(i=>i.reservationStatus==='RELEASED'&&i.releasedAt)).toBe(true);
    expect((await cancelReplenishment(ctx.owner,{requestId:f.requestId,ownerNote:'Besoin annulé'})).ok).toBe(true);expect((await balance(f.variantId))[0]?.availableQty).toBe(3);
    await expect(ctx.db.delete(stockTransferCartonItems).where(eq(stockTransferCartonItems.id,items[0]!.id))).rejects.toThrow();
    await expect(ctx.db.update(stockTransferCartonItems).set({netWeightGramsSnapshot:1}).where(eq(stockTransferCartonItems.id,items[0]!.id))).rejects.toThrow();
  });
  it('l’annulation d’une réservation ne libère pas celle d’une autre demande',async()=>{
    const f=await fixture();expect((await decideReplenishment(ctx.owner,approval(f))).ok).toBe(true);
    const requestId=await propose(f.variantId);
    expect((await decideReplenishment(ctx.owner,{requestId,decision:'APPROVE',cartonIds:[f.cartons[1]!.id]})).ok).toBe(true);
    expect((await cancelReplenishment(ctx.owner,{requestId:f.requestId})).ok).toBe(true);
    const [b]=await balance(f.variantId);expect(b?.availableQty).toBe(2);expect(b?.reservedQty).toBe(1);expect(b?.reservedWeightGrams).toBe(18000);
  });
  it('un refus ou une annulation avant approbation ne réserve aucun stock',async()=>{
    const f=await fixture();expect((await decideReplenishment(ctx.owner,{requestId:f.requestId,decision:'REJECT',ownerNote:'Besoin refusé'})).ok).toBe(true);
    const requestId=await propose(f.variantId);expect((await cancelReplenishment(ctx.owner,{requestId})).ok).toBe(true);expect((await balance(f.variantId))[0]?.reservedQty).toBe(0);
  });
  it('une panne d’audit annule demande, transfert, lignes, cartons et projection',async()=>{
    const f=await fixture();const before=await balance(f.variantId);
    await ctx.db.execute(sql`CREATE FUNCTION fail_named_reservation_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='REPLENISHMENT_APPROVED' THEN RAISE EXCEPTION 'panne audit réservation'; END IF; RETURN NEW; END; $$`);
    await ctx.db.execute(sql`CREATE TRIGGER fail_named_reservation_test BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_named_reservation_test()`);
    try{expect((await decideReplenishment(ctx.owner,approval(f))).ok).toBe(false);}finally{await ctx.db.execute(sql`DROP TRIGGER fail_named_reservation_test ON audit_logs`);await ctx.db.execute(sql`DROP FUNCTION fail_named_reservation_test()`);}
    expect(await balance(f.variantId)).toEqual(before);expect(await ctx.db.select().from(stockTransfers).where(eq(stockTransfers.replenishmentRequestId,f.requestId))).toHaveLength(0);
    expect((await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.inventoryLotId,f.lotId))).every(c=>c.status==='IN_STOCK')).toBe(true);
    expect((await ctx.db.select().from(replenishmentRequests).where(eq(replenishmentRequests.id,f.requestId)))[0]?.status).toBe('PENDING_OWNER_APPROVAL');
  });
  it('expose les identités à la seule boutique destinataire sans coût ; les anciens contrats quantitatifs restent refusés',async()=>{
    const f=await fixture();const r=await decideReplenishment(ctx.owner,approval(f));expect(r.ok).toBe(true);if(!r.ok)return;
    const a=await buildSnapshot(ctx.sellerA),b=await buildSnapshot(ctx.sellerB);
    expect(a.transfers.find(t=>t.id===r.data.transferId)?.reservedCartons.map(c=>c.cartonId).sort()).toEqual([...f.ids].sort());
    expect(b.transfers.some(t=>t.id===r.data.transferId)).toBe(false);
    expect((await dispatchTransfer(ctx.central,{transferId:r.data.transferId,dispatchQty:2})).ok).toBe(false);
    expect((await receiveTransfer(ctx.sellerA,{transferId:r.data.transferId,receivedQty:2})).ok).toBe(false);
  });
});
