import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { recordOpeningStock } from '@/server/services/opening-stock.service';
import { proposeReplenishment, decideReplenishment, cancelReplenishment } from '@/server/services/replenishment.service';
import { dispatchTransfer, receiveTransfer } from '@/server/services/transfer.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { collectCartonPreflight } from '@/lib/carton-preflight';
import { inventoryCartons, inventoryLots, stockBalances, stockTransfers, stockTransferCartonItems, stockTransferLines, stockTransferEvents, stockMovements, replenishmentRequests, users, sites, cartonDiscountAssignments, cartonDiscountBatches } from '@/server/db/schema';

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

async function prepared(){
  const f=await fixture();const r=await decideReplenishment(ctx.owner,approval(f));
  if(!r.ok || !r.data.transferId)throw new Error(r.ok?'Transfert absent':r.error);
  return {...f,transferId:r.data.transferId};
}
const command=(f:Awaited<ReturnType<typeof prepared>>)=>({transferId:f.transferId,cartonIds:f.ids,note:'Contrôle du chargement effectué'});

describe('Phase 4b1 — expédition nominative',()=>{
  it('déplace exactement les 2 cartons réservés et 35000 g en transit, sans stock boutique ni nouveau carton',async()=>{
    const f=await prepared();const r=await dispatchTransfer(ctx.central,command(f));expect(r).toEqual({ok:true,data:null});
    const [b]=await balance(f.variantId);expect(b?.availableQty).toBe(1);expect(b?.availableWeightGrams).toBe(18000);expect(b?.reservedQty).toBe(0);expect(b?.reservedWeightGrams).toBe(0);expect(b?.inTransitQty).toBe(2);expect(b?.inTransitWeightGrams).toBe(35000);
    const cartons=await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.packagingVariantId,f.variantId));expect(cartons).toHaveLength(3);
    expect(cartons.filter(c=>c.status==='IN_TRANSIT').map(c=>c.id).sort()).toEqual([...f.ids].sort());expect(cartons.every(c=>c.currentSiteId===ctx.sites.central&&c.inventoryLotId===f.lotId)).toBe(true);
    const [lot]=await ctx.db.select().from(inventoryLots).where(eq(inventoryLots.id,f.lotId));expect(lot?.availableQty).toBe(3);expect(lot?.totalWeightGrams).toBe(53000);expect(lot?.unitCost).toBe(9000);
    const lines=await ctx.db.select().from(stockTransferLines).where(eq(stockTransferLines.transferId,f.transferId));expect(lines).toHaveLength(1);expect(lines[0]?.dispatchedQty).toBe(2);expect(lines[0]?.unitCost).toBe(9000);
    const [transfer]=await ctx.db.select().from(stockTransfers).where(eq(stockTransfers.id,f.transferId));expect(transfer?.status).toBe('DISPATCHED');expect(transfer?.dispatchedQty).toBe(2);expect(transfer?.receivedQty).toBe(0);
    const items=await ctx.db.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,f.transferId));expect(items.every(i=>i.reservationStatus==='DISPATCHED'&&i.dispatchedAt)).toBe(true);
    const diagnostic=await collectCartonPreflight(ctx.db);expect(diagnostic.projections.some(p=>p.packaging_variant_id===f.variantId)).toBe(false);expect(diagnostic.counts?.orphan_transit_cartons).toBe(0);expect(diagnostic.counts?.untracked_dispatched_transfers).toBe(0);
    expect(await ctx.db.select().from(stockBalances).where(and(eq(stockBalances.siteId,ctx.sites.shopA),eq(stockBalances.packagingVariantId,f.variantId)))).toHaveLength(0);
  });
  it('conserve les lots et coûts distincts d’une sélection provenant de deux origines',async()=>{
    const f=await fixture();
    const opened=await recordOpeningStock(ctx.owner,{siteId:ctx.sites.central,packagingVariantId:f.variantId,qty:1,unitCostFcfa:11000,cartonWeightsGrams:[22000],confirmMeasuredWeights:true,note:'Deuxième origine documentée',idempotencyKey:uniqKey('second-lot')});
    if(!opened.ok)throw new Error(opened.error);
    const [extra]=await ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.inventoryLotId,opened.data.lotId));
    const ids=[f.ids[0]!,extra!.id];const approved=await decideReplenishment(ctx.owner,{...approval(f),cartonIds:ids});if(!approved.ok||!approved.data.transferId)throw new Error('Approbation impossible');
    const transferId=approved.data.transferId;expect((await dispatchTransfer(ctx.central,{transferId,cartonIds:ids})).ok).toBe(true);
    const lines=await ctx.db.select().from(stockTransferLines).where(eq(stockTransferLines.transferId,transferId));expect(lines).toHaveLength(2);
    expect(lines.map(l=>l.unitCost).sort((a,b)=>a-b)).toEqual([9000,11000]);expect(lines.every(l=>l.approvedQty===1&&l.dispatchedQty===1&&l.receivedQty===0)).toBe(true);
    const [b]=await balance(f.variantId);expect(b?.availableWeightGrams).toBe(38000);expect(b?.inTransitWeightGrams).toBe(37000);
  });
  it('refuse au commit une expédition laissée dans un état intermédiaire et restaure la réservation',async()=>{
    const f=await prepared();const now=new Date();
    await expect(ctx.db.transaction(async tx=>{
      await tx.update(stockTransfers).set({dispatchedBy:ctx.central.id,dispatchedAt:now}).where(eq(stockTransfers.id,f.transferId));
      await tx.update(inventoryCartons).set({status:'IN_TRANSIT'}).where(sql`${inventoryCartons.id} IN (${sql.join(f.ids.map(id=>sql`${id}::uuid`),sql`, `)})`);
      await tx.update(stockTransferCartonItems).set({reservationStatus:'DISPATCHED',dispatchedAt:now}).where(eq(stockTransferCartonItems.transferId,f.transferId));
      // Omission volontaire du passage du transfert à DISPATCHED.
    })).rejects.toThrow();
    expect((await balance(f.variantId))[0]?.reservedQty).toBe(2);
    expect((await ctx.db.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,f.transferId))).every(i=>i.reservationStatus==='RESERVED')).toBe(true);
    expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(true);
  });
  it('rejeu identique sans doubler les grammes, lignes, mouvements ou événements ; autre contrat refusé',async()=>{
    const f=await prepared();expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(true);const before=await balance(f.variantId);
    expect((await dispatchTransfer(ctx.central,{...command(f),cartonIds:[...f.ids].reverse()})).ok).toBe(true);expect(await balance(f.variantId)).toEqual(before);
    expect((await dispatchTransfer(ctx.central,{...command(f),note:'Autre note'})).ok).toBe(false);expect((await dispatchTransfer(ctx.owner,command(f))).ok).toBe(false);
    expect(await ctx.db.select().from(stockTransferEvents).where(and(eq(stockTransferEvents.transferId,f.transferId),eq(stockTransferEvents.action,'DISPATCHED')))).toHaveLength(1);
    const [transfer]=await ctx.db.select().from(stockTransfers).where(eq(stockTransfers.id,f.transferId));
    expect(await ctx.db.select().from(stockMovements).where(and(eq(stockMovements.businessRef,transfer!.reference),eq(stockMovements.type,'TRANSFER_DISPATCH')))).toHaveLength(1);
  });
  it('refuse quantité seule, sous-sélection, doublon, substitution et champ client supplémentaire',async()=>{
    const f=await prepared();
    for(const input of [{transferId:f.transferId,dispatchQty:2},{...command(f),cartonIds:[f.ids[0]]},{...command(f),cartonIds:[f.ids[0],f.ids[0]]},{...command(f),cartonIds:[f.ids[0],f.cartons[1]!.id]},{...command(f),weightGrams:1}])expect((await dispatchTransfer(ctx.central,input)).ok).toBe(false);
    expect((await balance(f.variantId))[0]?.reservedQty).toBe(2);
  });
  it('contrôle le compte DB actif, son rôle, son site source et son organisation',async()=>{
    const f=await prepared();for(const actor of [ctx.sellerA,{...ctx.central,organizationId:crypto.randomUUID()}])expect((await dispatchTransfer(actor,command(f))).ok).toBe(false);
    await ctx.db.update(users).set({assignedSiteId:ctx.sites.shopB}).where(eq(users.id,ctx.central.id));
    try{expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(false);}finally{await ctx.db.update(users).set({assignedSiteId:ctx.sites.central}).where(eq(users.id,ctx.central.id));}
    await ctx.db.update(users).set({isActive:false}).where(eq(users.id,ctx.central.id));
    try{expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(false);}finally{await ctx.db.update(users).set({isActive:true}).where(eq(users.id,ctx.central.id));}
    expect((await dispatchTransfer(ctx.owner,command(f))).ok).toBe(true);
  });
  it('bloque les sites inactifs et les projections divergentes sans réparation implicite',async()=>{
    const f=await prepared();await ctx.db.update(sites).set({isActive:false}).where(eq(sites.id,ctx.sites.shopA));
    try{expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(false);}finally{await ctx.db.update(sites).set({isActive:true}).where(eq(sites.id,ctx.sites.shopA));}
    await ctx.db.update(stockBalances).set({reservedWeightGrams:35001}).where(eq(stockBalances.packagingVariantId,f.variantId));expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(false);expect((await balance(f.variantId))[0]?.reservedWeightGrams).toBe(35001);
  });
  it('refuse un poids réservé altéré et un carton sans preuve de pesée',async()=>{
    const f=await prepared();await ctx.db.update(inventoryCartons).set({netWeightGrams:15001}).where(eq(inventoryCartons.id,f.ids[0]!));expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(false);
    const g=await prepared();await ctx.db.update(inventoryCartons).set({weightSource:'LEGACY_ESTIMATED',weightVerifiedAt:null,weightVerifiedBy:null}).where(eq(inventoryCartons.id,g.ids[0]!));expect((await dispatchTransfer(ctx.central,command(g))).ok).toBe(false);
  });
  it('ne réutilise pas une réservation annulée et ne libère pas un carton déjà expédié',async()=>{
    const f=await prepared();expect((await cancelReplenishment(ctx.owner,{requestId:f.requestId})).ok).toBe(true);expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(false);
    const g=await prepared();expect((await dispatchTransfer(ctx.central,command(g))).ok).toBe(true);expect((await cancelReplenishment(ctx.owner,{requestId:g.requestId})).ok).toBe(false);expect((await balance(g.variantId))[0]?.inTransitQty).toBe(2);
  });
  it('laisse une seconde réservation indépendante sur le même lot, avant et après expédition',async()=>{
    const f=await prepared();const requestId=await propose(f.variantId,ctx.sites.shopB);expect((await decideReplenishment(ctx.owner,{requestId,decision:'APPROVE',cartonIds:[f.cartons[1]!.id]})).ok).toBe(true);
    expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(true);expect((await cancelReplenishment(ctx.owner,{requestId})).ok).toBe(true);
    const [b]=await balance(f.variantId);expect(b?.availableQty).toBe(1);expect(b?.reservedQty).toBe(0);expect(b?.inTransitQty).toBe(2);
    const request2=await propose(f.variantId,ctx.sites.shopB);expect((await decideReplenishment(ctx.owner,{requestId:request2,decision:'APPROVE',cartonIds:[f.cartons[1]!.id]})).ok).toBe(true);
  });
  it('rollback complet si audit ou notification échoue après le chargement',async()=>{
    for(const table of ['audit_logs','notifications']){
      const f=await prepared();const before=await balance(f.variantId);
      await ctx.db.execute(sql.raw(`CREATE FUNCTION fail_dispatch_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'panne test expédition'; END; $$`));
      await ctx.db.execute(sql.raw(`CREATE TRIGGER fail_dispatch_test BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_dispatch_test()`));
      try{expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(false);}finally{await ctx.db.execute(sql.raw(`DROP TRIGGER fail_dispatch_test ON ${table}`));await ctx.db.execute(sql`DROP FUNCTION fail_dispatch_test()`);}
      expect(await balance(f.variantId)).toEqual(before);expect(await ctx.db.select().from(stockTransferLines).where(eq(stockTransferLines.transferId,f.transferId))).toHaveLength(0);
      const items=await ctx.db.select().from(stockTransferCartonItems).where(eq(stockTransferCartonItems.transferId,f.transferId));expect(items.every(i=>i.reservationStatus==='RESERVED'&&!i.dispatchedAt)).toBe(true);
      expect((await ctx.db.select().from(stockTransfers).where(eq(stockTransfers.id,f.transferId)))[0]?.status).toBe('PREPARING');
      expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(true);
    }
  });
  it('protège les snapshots et métadonnées expédiés au niveau DB',async()=>{
    const f=await prepared();expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(true);
    await expect(ctx.db.update(stockTransferCartonItems).set({reservationStatus:'RESERVED',dispatchedAt:null}).where(eq(stockTransferCartonItems.transferId,f.transferId))).rejects.toThrow();
    await expect(ctx.db.update(stockTransfers).set({status:'PREPARING'}).where(eq(stockTransfers.id,f.transferId))).rejects.toThrow();
    await expect(ctx.db.update(stockTransfers).set({destinationSiteId:ctx.sites.shopB}).where(eq(stockTransfers.id,f.transferId))).rejects.toThrow();
    await expect(ctx.db.update(stockTransfers).set({dispatchedQty:1}).where(eq(stockTransfers.id,f.transferId))).rejects.toThrow();
    await expect(ctx.db.update(stockTransferCartonItems).set({netWeightGramsSnapshot:1}).where(eq(stockTransferCartonItems.transferId,f.transferId))).rejects.toThrow();
  });
  it('respecte la destination d’une remise, interdit son ajout tardif et refuse la réutilisation du transit',async()=>{
    const f=await prepared();
    const [batch]=await ctx.db.insert(cartonDiscountBatches).values({organizationId:ctx.organizationId,name:'Destination modifiée',reason:'Test départ',discountType:'PERCENTAGE',discountValue:10,sourceSiteId:ctx.sites.central,targetSiteId:ctx.sites.shopB,startsAt:new Date(),createdBy:ctx.owner.id,status:'ACTIVE'}).returning();
    await expect(ctx.db.insert(cartonDiscountAssignments).values({organizationId:ctx.organizationId,discountBatchId:batch!.id,inventoryCartonId:f.ids[0]!,targetSiteId:ctx.sites.shopB})).rejects.toThrow();
    expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(true);
    const g=await prepared();expect((await dispatchTransfer(ctx.central,command(g))).ok).toBe(true);
    const requestId=await propose(g.variantId,ctx.sites.shopB);expect((await decideReplenishment(ctx.owner,{requestId,decision:'APPROVE',cartonIds:g.ids})).ok).toBe(false);
  });
  it('snapshot destinataire cloisonné, réception quantitative toujours interdite',async()=>{
    const f=await prepared();expect((await dispatchTransfer(ctx.central,command(f))).ok).toBe(true);
    const a=await buildSnapshot(ctx.sellerA), b=await buildSnapshot(ctx.sellerB);expect(a.transfers.find(t=>t.id===f.transferId)?.reservedCartons.every(c=>c.status==='DISPATCHED')).toBe(true);expect(b.transfers.some(t=>t.id===f.transferId)).toBe(false);
    expect((await receiveTransfer(ctx.sellerA,{transferId:f.transferId,receivedQty:2})).ok).toBe(false);
  });
});
