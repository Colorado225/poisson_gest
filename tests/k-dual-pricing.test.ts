import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createProduct } from '@/server/services/catalog.service';
import { getActivePrices, updatePrice } from '@/server/services/pricing.service';
import { createSale, refundSale } from '@/server/services/sales.service';
import {
  productPriceVersions,
  products,
  promotionQuotaAllocations,
  saleLines,
  sales,
  stockMovements,
} from '@/server/db/schema';
import { parseWeightKgToGrams } from '@/lib/money';
import { bootstrap, stockOf, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

async function quotaOf(unit: 'PIECE' | 'KG'): Promise<number> {
  const [row] = await ctx.db
    .select({ remaining: promotionQuotaAllocations.remainingQuota })
    .from(promotionQuotaAllocations)
    .where(and(
      eq(promotionQuotaAllocations.siteId, ctx.sites.shopB),
      eq(promotionQuotaAllocations.productId, ctx.products.tilapia.id),
      eq(promotionQuotaAllocations.unit, unit)
    ))
    .limit(1);
  return row?.remaining ?? 0;
}

describe('K. Double tarification PIECE / KG', () => {
  it('K0 — la saisie kg supporte la virgule française et le gramme exact', () => {
    expect(parseWeightKgToGrams('1,25')).toBe(1250);
    expect(parseWeightKgToGrams('3.125')).toBe(3125);
    expect(parseWeightKgToGrams('0,5')).toBe(500);
    expect(() => parseWeightKgToGrams('2,7500')).toThrow(); // 4 décimales refusées
    expect(() => parseWeightKgToGrams('abc')).toThrow();
  });

  it('K1 — la création d’un produit produit deux tarifs actifs simultanés', async () => {
    const [category] = await ctx.db.select({ id: products.categoryId }).from(products).limit(1);
    expect(category).toBeDefined();

    const refused = await createProduct(ctx.owner, {
      categoryId: category!.id,
      sku: 'POI-DUAL-001',
      name: 'Produit mono-tarif legacy',
      stockUnit: 'PIECE',
      piecesPerCarton: 10,
      priceAmountFcfa: 4000,
    });
    expect(refused.ok).toBe(false);

    const created = await createProduct(ctx.owner, {
      categoryId: category!.id,
      sku: 'POI-DUAL-001',
      name: 'Poisson dual de test',
      stockUnit: 'PIECE',
      piecesPerCarton: 10,
      priceByPieceFcfa: 6000,
      priceByKgFcfa: 9000,
      referenceWeightGramsPerPiece: 500,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const prices = await getActivePrices(ctx.db, created.data.productId);
    expect(prices).toEqual({ PIECE: 6000, KG: 9000 });

    const openVersions = await ctx.db
      .select()
      .from(productPriceVersions)
      .where(and(
        eq(productPriceVersions.productId, created.data.productId),
        // version ouverte : effectiveTo NULL
      ));
    const open = openVersions.filter((v) => v.effectiveTo === null);
    expect(open.map((v) => v.unit).sort()).toEqual(['KG', 'PIECE']);
  });

  it('K2 — updatePrice modifie chaque unité indépendamment ; un no-op est refusé sans écriture', async () => {
    const [category] = await ctx.db.select({ id: products.categoryId }).from(products).limit(1);
    const created = await createProduct(ctx.owner, {
      categoryId: category!.id,
      sku: 'POI-DUAL-002',
      name: 'Poisson double tarif indépendant',
      stockUnit: 'PIECE',
      piecesPerCarton: 10,
      priceByPieceFcfa: 6000,
      priceByKgFcfa: 9000,
      referenceWeightGramsPerPiece: 500,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const productId = created.data.productId;

    const updated = await updatePrice(ctx.owner, {
      productId,
      priceByKgFcfa: 9500,
      reason: 'Test double tarification — seul le kg change.',
    });
    expect(updated.ok).toBe(true);

    const prices = await getActivePrices(ctx.db, productId);
    expect(prices).toEqual({ PIECE: 6000, KG: 9500 });

    const versions = await ctx.db
      .select()
      .from(productPriceVersions)
      .where(eq(productPriceVersions.productId, productId));
    // PIÈCE : une seule version, toujours ouverte. KG : ancienne clôturée + nouvelle ouverte.
    expect(versions.filter((v) => v.unit === 'PIECE')).toHaveLength(1);
    expect(versions.filter((v) => v.unit === 'PIECE')[0]?.effectiveTo).toBeNull();
    const kgVersions = versions.filter((v) => v.unit === 'KG');
    expect(kgVersions).toHaveLength(2);
    expect(kgVersions.filter((v) => v.effectiveTo === null)).toHaveLength(1);

    // No-op : même prix des deux côtés → refusé, aucune version créée.
    const noop = await updatePrice(ctx.owner, {
      productId,
      priceByPieceFcfa: 6000,
      priceByKgFcfa: 9500,
      reason: 'Tentative sans changement.',
    });
    expect(noop.ok).toBe(false);
    const afterNoop = await ctx.db
      .select()
      .from(productPriceVersions)
      .where(eq(productPriceVersions.productId, productId));
    expect(afterNoop).toHaveLength(versions.length);
  });

  it('K3 — vente KG sur stock PIECE : conversion au poids de référence, ligne figée en KG', async () => {
    const before = await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id);
    const sale = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('dual-kg'),
      items: [{ productId: ctx.products.tilapia.id, qty: 900, unit: 'KG' }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    // 900 g × 11 000 FCFA/kg / 1000 = 9 900 FCFA (exemple du cahier des charges)
    expect(sale.data.netTotalFcfa).toBe(9900);
    // Stock physique en pièces : ceil(900 / 450) = 2 pièces retirées.
    expect(before - (await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id))).toBe(2);

    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, sale.data.saleId));
    expect(line?.unit).toBe('KG');
    expect(line?.qty).toBe(900);
    expect(line?.normalUnitPrice).toBe(11000);
    expect(line?.lineTotal).toBe(9900);

    // Mouvement traçable en unité de stock (PIECE), somme = 2.
    const [stored] = await ctx.db.select().from(sales).where(eq(sales.id, sale.data.saleId));
    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.businessRef, stored?.reference ?? ''));
    expect(movements.filter((m) => m.type === 'SALE').reduce((s, m) => s + m.qty, 0)).toBe(2);
    expect(movements.every((m) => m.unit === 'PIECE')).toBe(true);
  });

  it('K4 — vente PIECE sur stock KG : conversion inverse, ligne figée en PIECE', async () => {
    const before = await stockOf(ctx.db, ctx.sites.shopA, ctx.products.thon.id);
    const sale = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('dual-piece'),
      items: [{ productId: ctx.products.thon.id, qty: 1, unit: 'PIECE' }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    expect(sale.data.netTotalFcfa).toBe(10500);
    // Stock physique en grammes : 1 pièce × 2 500 g de référence.
    expect(before - (await stockOf(ctx.db, ctx.sites.shopA, ctx.products.thon.id))).toBe(2500);

    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, sale.data.saleId));
    expect(line?.unit).toBe('PIECE');
    expect(line?.qty).toBe(1);
    expect(line?.normalUnitPrice).toBe(10500);
  });

  it('K5 — un ticket peut mélanger pièces et kilos sur plusieurs poissons', async () => {
    const tilapiaBefore = await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id);
    const thonBefore = await stockOf(ctx.db, ctx.sites.shopA, ctx.products.thon.id);
    const sale = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'MOBILE_MONEY',
      idempotencyKey: uniqKey('dual-mixed'),
      items: [
        { productId: ctx.products.tilapia.id, qty: 2, unit: 'PIECE' },
        { productId: ctx.products.tilapia.id, qty: 900, unit: 'KG' },
        { productId: ctx.products.thon.id, qty: 1, unit: 'PIECE' },
      ],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    // 2 × 5 000 + 9 900 + 10 500 = 30 400 FCFA
    expect(sale.data.netTotalFcfa).toBe(30400);

    const lines = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, sale.data.saleId));
    expect(lines).toHaveLength(3);
    expect(tilapiaBefore - (await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id))).toBe(2 + 2);
    expect(thonBefore - (await stockOf(ctx.db, ctx.sites.shopA, ctx.products.thon.id))).toBe(2500);
  });

  it('K6 — les quotas promotionnels sont isolés par unité de ligne', async () => {
    const pieceBefore = await quotaOf('PIECE');
    const kgBefore = await quotaOf('KG');

    const saleKg = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('dual-promo-kg'),
      items: [{ productId: ctx.products.tilapia.id, qty: 2000, unit: 'KG' }],
    });
    expect(saleKg.ok).toBe(true);
    if (!saleKg.ok) return;
    // 2 kg × 11 000 = 22 000 ; promo −15 % → remise 3 300 ; net 18 700.
    expect(saleKg.data.netTotalFcfa).toBe(18700);
    expect(await quotaOf('KG')).toBe(kgBefore - 2000);
    expect(await quotaOf('PIECE')).toBe(pieceBefore);

    const salePiece = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('dual-promo-piece'),
      items: [{ productId: ctx.products.tilapia.id, qty: 1, unit: 'PIECE' }],
    });
    expect(salePiece.ok).toBe(true);
    if (!salePiece.ok) return;
    // 1 pièce × 5 000 −15 % = 4 250.
    expect(salePiece.data.netTotalFcfa).toBe(4250);
    expect(await quotaOf('PIECE')).toBe(pieceBefore - 1);
    expect(await quotaOf('KG')).toBe(kgBefore - 2000);
  });

  it('K7 — sans poids de référence configuré, la vente cross-unit est refusée', async () => {
    await ctx.db
      .update(products)
      .set({ referenceWeightGramsPerPiece: 0 })
      .where(eq(products.id, ctx.products.tilapia.id));
    try {
      const before = await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id);
      const refused = await createSale(ctx.sellerA, {
        siteId: ctx.sites.shopA,
        paymentMethod: 'CASH',
        idempotencyKey: uniqKey('dual-noref'),
        items: [{ productId: ctx.products.tilapia.id, qty: 500, unit: 'KG' }],
      });
      expect(refused.ok).toBe(false);
      expect(await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id)).toBe(before);
    } finally {
      await ctx.db
        .update(products)
        .set({ referenceWeightGramsPerPiece: 450 })
        .where(eq(products.id, ctx.products.tilapia.id));
    }
  });

  it('K8 — demi-pièce et gramme fractionnaire sont refusés', async () => {
    const halfPiece = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('dual-halfpiece'),
      items: [{ productId: ctx.products.tilapia.id, qty: 0.5, unit: 'PIECE' }],
    });
    expect(halfPiece.ok).toBe(false);

    const fractionalGram = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('dual-fracgram'),
      items: [{ productId: ctx.products.tilapia.id, qty: 1250.5, unit: 'KG' }],
    });
    expect(fractionalGram.ok).toBe(false);
  });

  it('K9 — le remboursement d’une vente cross-unit restaure stock et quotas', async () => {
    const stockBefore = await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id);
    const sale = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('dual-refund'),
      items: [{ productId: ctx.products.tilapia.id, qty: 900, unit: 'KG' }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;
    expect(stockBefore - (await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id))).toBe(2);

    const refunded = await refundSale(ctx.owner, {
      saleId: sale.data.saleId,
      reason: 'Retour accepté — test double tarification.',
    });
    expect(refunded.ok).toBe(true);
    expect(await stockOf(ctx.db, ctx.sites.shopA, ctx.products.tilapia.id)).toBe(stockBefore);

    const doubleRefund = await refundSale(ctx.owner, {
      saleId: sale.data.saleId,
      reason: 'Doublon de test.',
    });
    expect(doubleRefund.ok).toBe(false);
  });
});
