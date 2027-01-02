import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';
import { createSupplier, recordSupplierReceipt, validateSupplierReceipt } from '@/server/services/supplier-receipt.service';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { cartonStockSummary } from '@/server/services/carton-stock.service';
import { recordSupplierArrival } from '@/server/services/supplier-arrival.service';
import { inventoryCartons, inventoryLots, supplierReceipts, supplierReceiptCartons, stockBalances, products, users, supplierReceiptEvents } from '@/server/db/schema';

let ctx: TestContext;
let supplierId: string;
let variantId: string;
beforeAll(async () => {
  ctx = await bootstrap();
  const supplier = await createSupplier(ctx.owner, { name: uniqKey('Pecherie') });
  const variant = await createPackagingVariant(ctx.owner, { productId: ctx.products.tilapia.id, sku: uniqKey('TIL'), label: 'Format nominal 12 kg', netWeightGrams: 12000 });
  if (!supplier.ok || !variant.ok) throw new Error('Préparation réception impossible.');
  supplierId = supplier.data.supplierId; variantId = variant.data.variantId;
});
afterAll(async () => { await ctx?.close(); });
const payload = () => ({ supplierId, siteId: ctx.sites.central, idempotencyKey: uniqKey('REC'), lines: [{ packagingVariantId: variantId, qtyCartons: 2, unitCostFcfa: 9000, cartonWeightsGrams: [15000,18000] }] });
async function pending() {
  const result = await recordSupplierReceipt(ctx.central, payload());
  if (!result.ok) throw new Error(result.error);
  return result.data;
}
const receiptCartons = (receiptId: string) => ctx.db.select().from(inventoryCartons).where(eq(inventoryCartons.supplierReceiptId, receiptId));
const receiptLots = (receiptId: string) => ctx.db.select().from(inventoryLots).where(eq(inventoryLots.supplierReceiptId, receiptId));

describe('Phase 3a — réception pesée avec validation OWNER atomique', () => {
  it('refuse une pesée absente, partielle, décimale ou un champ client inattendu', async () => {
    const base = payload();
    for (const line of [
      { packagingVariantId: variantId, qtyCartons: 2, unitCostFcfa: 9000 },
      { ...base.lines[0], cartonWeightsGrams: [15000] },
      { ...base.lines[0], cartonWeightsGrams: [15000,18000.5] },
      { ...base.lines[0], weightSource: 'MEASURED' },
    ]) expect((await recordSupplierReceipt(ctx.central, { ...base, lines:[line] })).ok).toBe(false);
  });
  it('refuse vendeur, compte désactivé en base et central sur un autre site', async () => {
    expect((await recordSupplierReceipt(ctx.sellerA, payload())).ok).toBe(false);
    expect((await recordSupplierReceipt(ctx.central, { ...payload(), siteId:ctx.sites.shopA })).ok).toBe(false);
    await ctx.db.update(users).set({ isActive:false }).where(eq(users.id,ctx.central.id));
    try { expect((await recordSupplierReceipt(ctx.central, payload())).ok).toBe(false); }
    finally { await ctx.db.update(users).set({ isActive:true }).where(eq(users.id,ctx.central.id)); }
  });
  it('crée seulement des déclarations individuelles sans lot, carton disponible ni crédit de solde', async () => {
    const before = await ctx.db.select().from(stockBalances).where(eq(stockBalances.packagingVariantId,variantId));
    const receipt = await pending();
    expect(receipt.status).toBe('PENDING_OWNER_VALIDATION');
    expect(await receiptCartons(receipt.receiptId)).toHaveLength(0);
    expect(await receiptLots(receipt.receiptId)).toHaveLength(0);
    expect(await ctx.db.select().from(stockBalances).where(eq(stockBalances.packagingVariantId,variantId))).toEqual(before);
    const declarations=await ctx.db.select().from(supplierReceiptCartons).where(eq(supplierReceiptCartons.receiptId,receipt.receiptId));
    expect(declarations.map(c=>c.netWeightGrams).sort()).toEqual([15000,18000]);
    expect(new Set(declarations.map(c=>c.cartonReference)).size).toBe(2);
  });
  it('rejoue une création sans doublon et refuse la même clé avec autre contenu', async () => {
    const input=payload();
    const first=await recordSupplierReceipt(ctx.central,input);
    const second=await recordSupplierReceipt(ctx.central,input);
    expect(first.ok && second.ok && first.data.receiptId===second.data.receiptId && second.data.duplicate).toBe(true);
    expect((await recordSupplierReceipt(ctx.central,{...input,notes:'Autre contenu'})).ok).toBe(false);
  });
  it('interdit la validation au central et exige la confirmation OWNER des pesées', async () => {
    const receipt=await pending();
    expect((await validateSupplierReceipt(ctx.central,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true})).ok).toBe(false);
    expect((await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'VALIDATE'})).ok).toBe(false);
    expect(await receiptCartons(receipt.receiptId)).toHaveLength(0);
  });
  it('crée les cartons MEASURED avec références et poids déclarés, lot et projection exacts', async () => {
    const receipt=await pending();
    const declared=await ctx.db.select().from(supplierReceiptCartons).where(eq(supplierReceiptCartons.receiptId,receipt.receiptId));
    const before=(await ctx.db.select().from(stockBalances).where(and(eq(stockBalances.packagingVariantId,variantId),eq(stockBalances.siteId,ctx.sites.central))))[0];
    const decision=await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true});
    expect(decision.ok).toBe(true);
    if(!decision.ok) throw new Error(decision.error);
    const cartons=await receiptCartons(receipt.receiptId);
    expect(cartons.map(c=>c.netWeightGrams).sort()).toEqual([15000,18000]);
    expect(cartons.every(c=>c.weightSource==='MEASURED' && c.weightVerifiedBy===ctx.owner.id && c.weightVerifiedAt && c.status==='IN_STOCK')).toBe(true);
    expect(cartons.map(c=>c.cartonReference).sort()).toEqual(declared.map(c=>c.cartonReference).sort());
    const [lot]=await receiptLots(receipt.receiptId);
    expect(lot?.totalWeightGrams).toBe(33000); expect(lot?.unitCost).toBe(9000);
    const [balance]=await ctx.db.select().from(stockBalances).where(and(eq(stockBalances.packagingVariantId,variantId),eq(stockBalances.siteId,ctx.sites.central)));
    expect(balance!.availableQty-(before?.availableQty??0)).toBe(2);
    expect(balance!.availableWeightGrams-(before?.availableWeightGrams??0)).toBe(33000);
    const summary=await cartonStockSummary(ctx.db,{organizationId:ctx.organizationId,siteId:ctx.sites.central});
    const physical=summary.find(r=>r.packagingVariantId===variantId);
    expect(physical?.availableVerifiedCartons).toBe(2);
    expect(physical?.availableWeightGrams).toBe(33000);
    expect(physical?.damagedCartons).toBe(0);
    const again=await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true});
    expect(again.ok && again.data.duplicate).toBe(true);
    expect(await receiptCartons(receipt.receiptId)).toHaveLength(2);
    expect((await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'REJECT'})).ok).toBe(false);
  });
  it('refuse le produit désactivé lors de la validation sans créer de stock', async () => {
    const receipt=await pending();
    await ctx.db.update(products).set({isActive:false}).where(eq(products.id,ctx.products.tilapia.id));
    try { expect((await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true})).ok).toBe(false); }
    finally { await ctx.db.update(products).set({isActive:true}).where(eq(products.id,ctx.products.tilapia.id)); }
    expect(await receiptCartons(receipt.receiptId)).toHaveLength(0);
  });
  it('ne remplace jamais les pesées manquantes d’une ancienne réception par 12 kg nominaux', async () => {
    const receipt=await pending();
    await ctx.db.delete(supplierReceiptCartons).where(eq(supplierReceiptCartons.receiptId,receipt.receiptId));
    const result=await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true});
    expect(result.ok).toBe(false); expect(await receiptLots(receipt.receiptId)).toHaveLength(0);
  });
  it('un refus ne crée aucun stock et bloque une validation ultérieure', async () => {
    const receipt=await pending();
    expect((await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'REJECT',note:'Livraison refusée'})).ok).toBe(true);
    expect(await receiptCartons(receipt.receiptId)).toHaveLength(0);
    expect((await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true})).ok).toBe(false);
  });
  it('annule lots, cartons, soldes et statut si l’événement de validation échoue', async () => {
    const receipt=await pending();
    const before=await ctx.db.select().from(stockBalances).where(eq(stockBalances.packagingVariantId,variantId));
    await ctx.db.execute(sql`CREATE FUNCTION fail_receipt_validation_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'VALIDATED' THEN RAISE EXCEPTION 'panne simulée'; END IF; RETURN NEW; END; $$`);
    await ctx.db.execute(sql`CREATE TRIGGER fail_receipt_test BEFORE INSERT ON supplier_receipt_events FOR EACH ROW EXECUTE FUNCTION fail_receipt_validation_test()`);
    try { expect((await validateSupplierReceipt(ctx.owner,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true})).ok).toBe(false); }
    finally { await ctx.db.execute(sql`DROP TRIGGER fail_receipt_test ON supplier_receipt_events`); await ctx.db.execute(sql`DROP FUNCTION fail_receipt_validation_test()`); }
    expect(await receiptLots(receipt.receiptId)).toHaveLength(0);
    expect(await receiptCartons(receipt.receiptId)).toHaveLength(0);
    expect(await ctx.db.select().from(stockBalances).where(eq(stockBalances.packagingVariantId,variantId))).toEqual(before);
    expect((await ctx.db.select().from(supplierReceipts).where(eq(supplierReceipts.id,receipt.receiptId)))[0]?.status).toBe('PENDING_OWNER_VALIDATION');
    expect((await ctx.db.select().from(supplierReceiptEvents).where(eq(supplierReceiptEvents.receiptId,receipt.receiptId))).some(e=>e.action==='VALIDATED')).toBe(false);
  });
  it('refuse les débordements financiers avant toute création', async () => {
    const input=payload(); input.lines[0]!.qtyCartons=100; input.lines[0]!.unitCostFcfa=50000000; input.lines[0]!.cartonWeightsGrams=Array(100).fill(15000);
    expect((await recordSupplierReceipt(ctx.central,input)).ok).toBe(false);
  });
  it('expose les déclarations et coûts au propriétaire, jamais au vendeur', async () => {
    const receipt=await pending();
    const ownerSnapshot=await buildSnapshot(ctx.owner);
    const exposed=ownerSnapshot.supplierReceipts.find(r=>r.id===receipt.receiptId);
    expect(exposed?.lines[0]?.cartons).toHaveLength(2);
    const sellerSnapshot=await buildSnapshot(ctx.sellerA);
    expect(sellerSnapshot.supplierReceipts).toHaveLength(0);
    expect(sellerSnapshot.inventoryCartons.every(c=>c.currentSiteId===ctx.sites.shopA)).toBe(true);
    await expect(buildSnapshot({...ctx.sellerA,siteId:null})).rejects.toThrow('boutique');
  });
  it('ne valide pas une réception d’une autre organisation', async () => {
    const receipt=await pending();
    const actor={...ctx.owner,organizationId:'00000000-0000-4000-8000-000000000001'};
    expect((await validateSupplierReceipt(actor,{receiptId:receipt.receiptId,decision:'VALIDATE',confirmMeasuredWeights:true})).ok).toBe(false);
    expect(await receiptCartons(receipt.receiptId)).toHaveLength(0);
  });
  it('ferme les arrivages directs même pour le propriétaire', async () => expect((await recordSupplierArrival(ctx.owner,{})).ok).toBe(false));
});
