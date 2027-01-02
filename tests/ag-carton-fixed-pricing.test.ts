import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';
import { createProduct, productInputSchema } from '@/server/services/catalog.service';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { updateCartonPrice } from '@/server/services/carton-pricing.service';
import { recordOpeningStock } from '@/server/services/opening-stock.service';
import { createCartonSale, createSale, refundSale } from '@/server/services/sales.service';
import { setProductKgPrice } from '@/server/services/kg-pricing.service';
import { updatePrice } from '@/server/services/pricing.service';
import { createPromotion } from '@/server/services/promotion.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { recordDailyCount } from '@/server/services/stock-count.service';
import { productKgPriceVersions, products, saleLines, stockBalances } from '@/server/db/schema';

let ctx: TestContext;
const variants: string[] = [];
let saleId = '';
let key = '';
const input = (id: string, qty = 1) => ({ siteId: ctx.sites.shopA, paymentMethod: 'CASH', idempotencyKey: uniqKey('fixed-carton'), items: [{ packagingVariantId: id, qty }] });
beforeAll(async () => {
  ctx = await bootstrap();
  for (const [index, productId, weight, price] of [
    [0, ctx.products.tilapia.id, 10000, 27000],
    [1, ctx.products.tilapia.id, 20000, 49000],
    [2, ctx.products.maquereau.id, 10000, 23000],
  ] as const) {
    const v = await createPackagingVariant(ctx.owner, { productId, sku: `FIXED-${index}`, label: `Carton ${weight / 1000} kg`, netWeightGrams: weight });
    if (!v.ok) throw new Error(v.error);
    variants.push(v.data.variantId);
    const p = await updateCartonPrice(ctx.owner, { packagingVariantId: v.data.variantId, priceAmount: price });
    if (!p.ok) throw new Error(p.error);
    const stock = await recordOpeningStock(ctx.owner, { siteId: ctx.sites.shopA, packagingVariantId: v.data.variantId, qty: 10, unitCostFcfa: 15000, idempotencyKey: uniqKey('fixed-stock') });
    if (!stock.ok) throw new Error(stock.error);
  }
  // An old persisted weight-based tariff must NEVER override the fixed format price.
  await ctx.db.insert(productKgPriceVersions).values({ organizationId: ctx.organizationId, productId: ctx.products.tilapia.id, pricePerKgFcfa: 9999, effectiveFrom: new Date(), createdBy: ctx.owner.id });
});
afterAll(async () => { await ctx?.close(); });

describe('Cartons entiers : prix fixe par poisson et poids de format', () => {
  it('crée un poisson sans double tarif ni nombre de poissons', async () => {
    const [categoryProduct] = await ctx.db.select().from(products).where(eq(products.id, ctx.products.tilapia.id));
    const result = await createProduct(ctx.owner, { categoryId: categoryProduct!.categoryId, sku: 'FIXED-NEW', name: 'Poisson test' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [product] = await ctx.db.select().from(products).where(eq(products.id, result.data.productId));
    expect(product!.stockUnit).toBe('CARTON');
    const snapshot = await buildSnapshot(ctx.owner);
    expect(snapshot.products.find(p => p.id === result.data.productId)?.stockUnit).toBe('CARTON');
  });
  it('refuse une autre unité à la création', () => {
    expect(productInputSchema.safeParse({ categoryId: ctx.products.tilapia.id, sku: 'NO', name: 'Non', stockUnit: 'KG' }).success).toBe(false);
  });
  it('vend au prix du format sans activation et ignore tout ancien tarif au poids', async () => {
    const request = input(variants[0]!, 2); key = request.idempotencyKey;
    const result = await createCartonSale(ctx.sellerA, request);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    saleId = result.data.saleId;
    expect(result.data.netTotalFcfa).toBe(54000);
    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, saleId));
    expect(line!.unit).toBe('CARTON'); expect(line!.qty).toBe(2);
    expect(line!.normalUnitPrice).toBe(27000); expect(line!.packagingPriceVersionId).toBeTruthy();
    expect(line!.pricePerKgFcfaSnapshot).toBeNull(); expect(line!.cogs).toBe(30000);
  });
  it('a un prix indépendant pour le même poisson dans un carton plus lourd', async () => {
    const result = await createCartonSale(ctx.sellerA, input(variants[1]!));
    expect(result.ok).toBe(true); if (result.ok) expect(result.data.netTotalFcfa).toBe(49000);
  });
  it('a un prix indépendant pour un autre poisson au même poids', async () => {
    const result = await createCartonSale(ctx.sellerA, input(variants[2]!));
    expect(result.ok).toBe(true); if (result.ok) expect(result.data.netTotalFcfa).toBe(23000);
  });
  it('refuse les fractions et quantités invalides', async () => {
    for (const qty of [0, -1, 0.5, 1.5]) expect((await createCartonSale(ctx.sellerA, input(variants[0]!, qty))).ok).toBe(false);
  });
  it('refuse toute vente sans format et tout prix client', async () => {
    const base = input(variants[0]!);
    expect((await createCartonSale(ctx.sellerA, { ...base, items: [{ productId: ctx.products.tilapia.id, qty: 1 }] })).ok).toBe(false);
    expect((await createCartonSale(ctx.sellerA, { ...base, items: [{ packagingVariantId: variants[0]!, qty: 1, priceAmount: 1 }] })).ok).toBe(false);
  });
  it('refuse la vente sans tarif publié', async () => {
    const v = await createPackagingVariant(ctx.owner, { productId: ctx.products.tilapia.id, sku: 'FIXED-NONE', label: 'Carton 25 kg', netWeightGrams: 25000 });
    expect(v.ok).toBe(true); if (!v.ok) return;
    const result = await createCartonSale(ctx.sellerA, input(v.data.variantId));
    expect(result.ok).toBe(false); if (!result.ok) expect(result.error).toContain('Aucun tarif');
  });
  it('réserve la publication du prix au propriétaire', async () => {
    await expect(updateCartonPrice(ctx.sellerA, { packagingVariantId: variants[0]!, priceAmount: 1 })).rejects.toThrow();
  });
  it('refuse les anciens circuits de vente et de tarification', async () => {
    expect((await createSale(ctx.sellerA, {})).ok).toBe(false);
    expect((await setProductKgPrice(ctx.owner, { productId: ctx.products.tilapia.id, pricePerKgFcfa: 2000 })).ok).toBe(false);
    expect((await updatePrice(ctx.owner, { productId: ctx.products.tilapia.id, priceByKgFcfa: 2000 })).ok).toBe(false);
  });
  it('conserve le prix vendu après publication d’un nouveau prix', async () => {
    expect((await updateCartonPrice(ctx.owner, { packagingVariantId: variants[0]!, priceAmount: 28000 })).ok).toBe(true);
    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, saleId));
    expect(line!.normalUnitPrice).toBe(27000);
    const result = await createCartonSale(ctx.sellerA, input(variants[0]!));
    expect(result.ok).toBe(true); if (result.ok) expect(result.data.netTotalFcfa).toBe(28000);
  });
  it('ne duplique pas la vente lors d’un rejeu', async () => {
    const result = await createCartonSale(ctx.sellerA, { ...input(variants[0]!, 2), idempotencyKey: key });
    expect(result.ok).toBe(true); if (result.ok) { expect(result.data.duplicate).toBe(true); expect(result.data.netTotalFcfa).toBe(54000); }
  });
  it('rembourse et restaure les cartons du format d’origine', async () => {
    const before = await ctx.db.select().from(stockBalances).where(and(eq(stockBalances.siteId, ctx.sites.shopA), eq(stockBalances.packagingVariantId, variants[0]!)));
    expect((await refundSale(ctx.owner, { saleId, reason: 'Retour cartons complets' })).ok).toBe(true);
    const after = await ctx.db.select().from(stockBalances).where(and(eq(stockBalances.siteId, ctx.sites.shopA), eq(stockBalances.packagingVariantId, variants[0]!)));
    expect(after[0]!.availableQty).toBe(before[0]!.availableQty + 2);
  });
  it('exige un format pour tout nouveau comptage', async () => {
    expect((await recordDailyCount(ctx.central, { siteId: ctx.sites.central, productId: ctx.products.tilapia.id, physicalQty: 1 })).ok).toBe(false);
  });
  it('refuse les quotas promotionnels hors cartons', async () => {
    expect((await createPromotion(ctx.owner, { name: 'Quota interdit', discountType: 'PERCENTAGE', discountValue: 10, targetProductId: ctx.products.tilapia.id, targetSiteIds: [ctx.sites.shopA], quotaKgGramsPerSite: 1000 })).ok).toBe(false);
  });
  it('refuse une vente excédant le stock sans modifier le solde', async () => {
    const before = await ctx.db.select().from(stockBalances).where(and(eq(stockBalances.siteId, ctx.sites.shopA), eq(stockBalances.packagingVariantId, variants[1]!)));
    expect((await createCartonSale(ctx.sellerA, input(variants[1]!, 100))).ok).toBe(false);
    const after = await ctx.db.select().from(stockBalances).where(and(eq(stockBalances.siteId, ctx.sites.shopA), eq(stockBalances.packagingVariantId, variants[1]!)));
    expect(after[0]!.availableQty).toBe(before[0]!.availableQty);
  });
  it('applique une remise et consomme un quota en cartons', async () => {
    const promotion = await createPromotion(ctx.owner, { name: 'Remise cartons', discountType: 'PERCENTAGE', discountValue: 10, targetProductId: ctx.products.maquereau.id, targetSiteIds: [ctx.sites.shopA], quotaCartonsPerSite: 2 });
    expect(promotion.ok).toBe(true);
    const result = await createCartonSale(ctx.sellerA, input(variants[2]!));
    expect(result.ok).toBe(true); if (result.ok) expect(result.data.netTotalFcfa).toBe(20700);
  });
  it('conserve le prix du format malgré une pesée réelle différente', async () => {
    const v = await createPackagingVariant(ctx.owner, { productId: ctx.products.tilapia.id, sku: 'FIXED-WEIGHT', label: 'Carton 13 kg', netWeightGrams: 13000 });
    if (!v.ok) throw new Error(v.error);
    expect((await updateCartonPrice(ctx.owner, { packagingVariantId: v.data.variantId, priceAmount: 31000 })).ok).toBe(true);
    expect((await recordOpeningStock(ctx.owner, { siteId: ctx.sites.shopA, packagingVariantId: v.data.variantId, qty: 2, cartonWeightsGrams: [12900, 13100], unitCostFcfa: 15000, idempotencyKey: uniqKey('fixed-weight') })).ok).toBe(true);
    const result = await createCartonSale(ctx.sellerA, input(v.data.variantId, 2));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.netTotalFcfa).toBe(62000);
    }
  });

});
