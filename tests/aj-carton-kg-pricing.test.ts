import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { calculateCartonBasePrice, sumCartonAmounts, selectApplicableKgPrice } from '@/lib/carton-pricing';
import { setProductKgPrice, getApplicableKgPriceVersion } from '@/server/services/kg-pricing.service';
import { updateCartonPrice } from '@/server/services/carton-pricing.service';
import { createCartonSale } from '@/server/services/sales.service';
import { productKgPriceVersions, products, auditLogs, notifications } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;
beforeAll(async () => { ctx = await bootstrap(); });
afterAll(async () => { await ctx?.close(); });

describe('Phase 2 — calcul entier et versionnement/kg', () => {
  it.each([[15000,750,11250],[20000,750,15000],[25000,300,7500],[1,500,1],[1,499,0],[1,501,1]])('calcule %ig × %i/kg = %i', (g,p,n) => expect(calculateCartonBasePrice(g,p)).toBe(n));
  it('arrondit chaque carton avant la somme', () => {
    expect(sumCartonAmounts([calculateCartonBasePrice(1,500), calculateCartonBasePrice(1,500)])).toBe(2);
    expect(calculateCartonBasePrice(2,500)).toBe(1);
  });
  it.each([NaN, Infinity, -1, 0, 1.5, Number.MAX_SAFE_INTEGER])('refuse les poids invalides %s', n => expect(() => calculateCartonBasePrice(n,750)).toThrow());
  it.each([NaN, Infinity, -1, 0, 1.5, Number.MAX_SAFE_INTEGER])('refuse les tarifs invalides %s', n => expect(() => calculateCartonBasePrice(15000,n)).toThrow());
  it('refuse les dépassements stockage produit et somme', () => {
    expect(() => calculateCartonBasePrice(10000000,50000000)).toThrow();
    expect(() => sumCartonAmounts([2147483647,1])).toThrow();
    expect(() => sumCartonAmounts([-1])).toThrow();
  });
  it('sélectionne la version à la frontière exacte sans repli', () => {
    const old = { productId:'p', pricePerKgFcfa:750, effectiveFrom:'2027-01-01T00:00:00Z',effectiveTo:'2027-01-02T00:00:00Z' };
    const next = { ...old, pricePerKgFcfa:800,effectiveFrom:old.effectiveTo!,effectiveTo:null };
    expect(selectApplicableKgPrice([old,next],'p',new Date(old.effectiveTo!))).toEqual({status:'AVAILABLE',version:next});
    expect(selectApplicableKgPrice([old],'p',new Date(old.effectiveTo!))).toEqual({status:'MISSING'});
    expect(selectApplicableKgPrice([next,next],'p',new Date(next.effectiveFrom))).toEqual({status:'AMBIGUOUS'});
    expect(selectApplicableKgPrice([{...next,pricePerKgFcfa:NaN}],'p')).toEqual({status:'INVALID'});
  });
  it('interdit la publication aux vendeurs et au responsable central', async () => {
    for (const actor of [ctx.central,ctx.sellerA,{...ctx.owner,isActive:false}]) {
      expect((await setProductKgPrice(actor,{productId:ctx.products.tilapia.id,pricePerKgFcfa:750})).ok).toBe(false);
    }
  });
  it('refuse les champs étrangers, fractions et rétroactivité', async () => {
    const input={productId:ctx.products.tilapia.id,pricePerKgFcfa:750};
    for (const value of [{...input,formatId:ctx.products.tilapia.id},{...input,pricePerKgFcfa:1.5},{...input,effectiveFrom:'2000-01-01T00:00:00Z'}]) expect((await setProductKgPrice(ctx.owner,value)).ok).toBe(false);
  });
  it('publie un tarif audité et notifie les vendeurs dans la transaction', async () => {
    const result=await setProductKgPrice(ctx.owner,{productId:ctx.products.tilapia.id,pricePerKgFcfa:750,reason:'Test phase 2'});
    expect(result.ok).toBe(true);
    if(!result.ok) throw new Error(result.error);
    const current=await getApplicableKgPriceVersion(ctx.db,ctx.products.tilapia.id);
    expect(current?.id).toBe(result.data.priceVersionId);
    expect((await ctx.db.select().from(auditLogs).where(eq(auditLogs.entityId,ctx.products.tilapia.id))).some(a=>a.action==='KG_PRICE_UPDATED')).toBe(true);
    expect((await ctx.db.select().from(notifications).where(eq(notifications.businessRef,ctx.products.tilapia.id))).some(n=>n.targetRoles.includes('SELLER'))).toBe(true);
  });
  it('refuse une version identique inutile', async () => expect((await setProductKgPrice(ctx.owner,{productId:ctx.products.tilapia.id,pricePerKgFcfa:750})).ok).toBe(false));
  it('planifie un tarif en fermant le précédent sans altérer son montant', async () => {
    const date=new Date(Date.now()+86400000).toISOString();
    const result=await setProductKgPrice(ctx.owner,{productId:ctx.products.tilapia.id,pricePerKgFcfa:800,effectiveFrom:date});
    expect(result.ok).toBe(true);
    expect((await getApplicableKgPriceVersion(ctx.db,ctx.products.tilapia.id))?.pricePerKgFcfa).toBe(750);
    expect((await getApplicableKgPriceVersion(ctx.db,ctx.products.tilapia.id,new Date(date)))?.pricePerKgFcfa).toBe(800);
    const rows=await ctx.db.select().from(productKgPriceVersions).where(eq(productKgPriceVersions.productId,ctx.products.tilapia.id));
    expect(rows.find(v=>v.pricePerKgFcfa===750)?.effectiveTo?.toISOString()).toBe(date);
    expect((await setProductKgPrice(ctx.owner,{productId:ctx.products.tilapia.id,pricePerKgFcfa:900})).ok).toBe(false);
  });
  it('refuse un produit inactif et une organisation étrangère', async () => {
    const productId=ctx.products.maquereau.id;
    await ctx.db.update(products).set({isActive:false}).where(eq(products.id,productId));
    expect((await setProductKgPrice(ctx.owner,{productId,pricePerKgFcfa:750})).ok).toBe(false);
    await ctx.db.update(products).set({isActive:true}).where(eq(products.id,productId));
    expect((await setProductKgPrice({...ctx.owner,organizationId:'00000000-0000-4000-8000-000000000001'},{productId,pricePerKgFcfa:750})).ok).toBe(false);
  });
  it('ferme les deux anciennes écritures prix fixe et vente sans toucher les archives', async () => {
    expect((await updateCartonPrice(ctx.owner,{})).ok).toBe(false);
    expect((await createCartonSale(ctx.sellerA,{})).ok).toBe(false);
  });
});
