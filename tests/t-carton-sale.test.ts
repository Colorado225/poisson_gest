import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { createPackagingVariant, togglePackagingVariant } from '@/server/services/carton-catalog.service';
import { updateCartonPrice } from '@/server/services/carton-pricing.service';
import { createPromotion } from '@/server/services/promotion.service';
import { getSaleTicket } from '@/server/services/ticket.service';
import { toEscPosInput } from '@/lib/escpos-ticket';
import { recordOpeningStock } from '@/server/services/opening-stock.service';
import { createCartonSale, createSale, refundSale } from '@/server/services/sales.service';
import { variantCondition } from '@/server/services/stock.service';
import { findOpenSessionForSeller } from '@/server/services/cash.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import {
  inventoryLots,
  sites,
  productPackagingPriceVersions,
  promotionQuotaAllocations,
  promotionUsages,
  saleAllocations,
  saleLines,
  sales,
  stockBalances,
  stockMovements,
} from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let variant12Id = '';
let variant15Id = '';
let variantNoPriceId = '';
let priceVersion12Id = '';
let firstSaleId = '';
let firstSaleKey = '';

async function balanceOf(siteId: string, productId: string, variantId: string | null) {
  const [row] = await ctx.db
    .select()
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.siteId, siteId),
        eq(stockBalances.productId, productId),
        variantCondition(stockBalances.packagingVariantId, variantId)
      )
    )
    .limit(1);
  return row ?? null;
}

beforeAll(async () => {
  ctx = await bootstrap();

  const v12 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-T',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!v12.ok) throw new Error(v12.error);
  variant12Id = v12.data.variantId;

  const v15 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-15KG-T',
    label: 'Carton 15 kg',
    netWeightGrams: 15_000,
  });
  if (!v15.ok) throw new Error(v15.error);
  variant15Id = v15.data.variantId;

  const vNoPrice = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.maquereau.id,
    sku: 'MAQ-10KG-T',
    label: 'Carton 10 kg',
    netWeightGrams: 10_000,
  });
  if (!vNoPrice.ok) throw new Error(vNoPrice.error);
  variantNoPriceId = vNoPrice.data.variantId;

  const price12 = await updateCartonPrice(ctx.owner, {
    packagingVariantId: variant12Id,
    priceAmount: 30_000,
    reason: 'Tarif de lancement Phase 3.',
  });
  if (!price12.ok) throw new Error(price12.error);
  priceVersion12Id = price12.data.priceVersionId;

  const price15 = await updateCartonPrice(ctx.owner, {
    packagingVariantId: variant15Id,
    priceAmount: 38_000,
    reason: 'Tarif de lancement Phase 3.',
  });
  if (!price15.ok) throw new Error(price15.error);

  // Stocks initiaux en boutique A, avant activation (procédure Phase 2).
  for (const [variantId, qty, cost] of [
    [variant12Id, 50, 20_000],
    [variant15Id, 20, 26_000],
    [variantNoPriceId, 10, 9_000],
  ] as const) {
    const opening = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.shopA,
      packagingVariantId: variantId,
      qty,
      unitCostFcfa: cost,
      idempotencyKey: uniqKey('opening-t'),
    });
    if (!opening.ok) throw new Error(opening.error);
  }
});

afterAll(async () => {
  await ctx.close();
});

describe('T. Vente de cartons au POS (Phase 3)', () => {
  it('T1 — avant activation, la vente carton est refusée sans toucher au stock', async () => {
    const result = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('carton-pre'),
      items: [{ packagingVariantId: variant12Id, qty: 1 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('pas encore activées');
    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(50);
  });

  it('T2 — après activation, vente de 3 cartons 12 kg : prix serveur, snapshots, COGS, solde, mouvement, caisse', async () => {
    // Phase 8 : activation boutique par boutique — la boutique A bascule.
    await ctx.db
      .update(sites)
      .set({ cartonSalesActivatedAt: new Date() })
      .where(eq(sites.id, ctx.sites.shopA));

    const sessionBefore = await findOpenSessionForSeller(ctx.db, ctx.sellerA.id);
    expect(sessionBefore).toBeTruthy();

    firstSaleKey = uniqKey('carton-sale');
    const result = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: firstSaleKey,
      items: [{ packagingVariantId: variant12Id, qty: 3 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    firstSaleId = result.data.saleId;
    expect(result.data.netTotalFcfa).toBe(90_000); // 3 × 30 000, prix relu serveur

    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, firstSaleId));
    expect(line?.packagingVariantId).toBe(variant12Id);
    expect(line?.packagingSkuSnapshot).toBe('TIL-12KG-T');
    expect(line?.packagingLabelSnapshot).toBe('Carton 12 kg');
    expect(line?.netWeightGramsSnapshot).toBe(12_000);
    expect(line?.packagingPriceVersionId).toBe(priceVersion12Id);
    expect(line?.unit).toBe('CARTON');
    expect(line?.normalUnitPrice).toBe(30_000);
    expect(line?.finalUnitPrice).toBe(30_000);
    expect(line?.lineTotal).toBe(90_000);
    expect(line?.cogs).toBe(60_000); // 3 × coût de lot 20 000

    const allocations = await ctx.db
      .select()
      .from(saleAllocations)
      .where(eq(saleAllocations.saleLineId, line!.id));
    expect(allocations.reduce((sum, a) => sum + a.qty, 0)).toBe(3);

    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(47);

    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.type, 'SALE'), eq(stockMovements.businessRef, result.data.reference)));
    expect(movements.length).toBe(1);
    expect(movements[0]?.packagingVariantId).toBe(variant12Id);
    expect(movements[0]?.unit).toBe('CARTON');
    expect(movements[0]?.qty).toBe(3);

    const sessionAfter = await findOpenSessionForSeller(ctx.db, ctx.sellerA.id);
    expect(sessionAfter?.expectedCash).toBe((sessionBefore?.expectedCash ?? 0) + 90_000);
  });

  it('T3 — rejeu idempotent : même clé = même vente, aucun double prélèvement', async () => {
    const replay = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: firstSaleKey,
      items: [{ packagingVariantId: variant12Id, qty: 3 }],
    });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.data.duplicate).toBe(true);
    expect(replay.data.saleId).toBe(firstSaleId);
    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(47);
  });

  it('T4 — stock insuffisant du format : refus total, aucune écriture partielle', async () => {
    const key = uniqKey('carton-too-many');
    const result = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: key,
      items: [{ packagingVariantId: variant15Id, qty: 999 }],
    });
    expect(result.ok).toBe(false);
    const [created] = await ctx.db.select().from(sales).where(eq(sales.idempotencyKey, key));
    expect(created).toBeUndefined();
    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant15Id))?.availableQty).toBe(20);
  });

  it('T5 — format sans tarif publié : vente refusée', async () => {
    const result = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('carton-noprice'),
      items: [{ packagingVariantId: variantNoPriceId, qty: 1 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('Aucun tarif publié');
  });

  it('T6 — format désactivé : vente refusée ; réactivé, il redevient vendable', async () => {
    const toggled = await togglePackagingVariant(ctx.owner, variant15Id);
    expect(toggled.ok).toBe(true);
    const refused = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('carton-disabled'),
      items: [{ packagingVariantId: variant15Id, qty: 1 }],
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain('désactivé');
    const restored = await togglePackagingVariant(ctx.owner, variant15Id);
    expect(restored.ok).toBe(true);
  });

  it('T7 — après activation, une nouvelle vente legacy PIECE/KG est fermée', async () => {
    const result = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('legacy-after'),
      items: [{ productId: ctx.products.tilapia.id, qty: 1 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('fermées');
  });

  it('T8 — vente multi-formats : 2 × 12 kg + 1 × 15 kg, totaux et soldes indépendants', async () => {
    const result = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'MOBILE_MONEY',
      idempotencyKey: uniqKey('carton-multi'),
      items: [
        { packagingVariantId: variant12Id, qty: 2 },
        { packagingVariantId: variant15Id, qty: 1 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.netTotalFcfa).toBe(2 * 30_000 + 38_000);
    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(45);
    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant15Id))?.availableQty).toBe(19);

    const lines = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, result.data.saleId));
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.unit === 'CARTON' && l.packagingVariantId !== null)).toBe(true);
  });

  it('T9 — snapshot vendeur : instantanés du format exposés, coûts d’allocation rédigés', async () => {
    const snapshot = await buildSnapshot(ctx.sellerA);
    const sale = snapshot.sales.find((s) => s.id === firstSaleId);
    expect(sale).toBeTruthy();
    const line = sale?.lines[0];
    expect(line?.packagingVariantId).toBe(variant12Id);
    expect(line?.packagingSkuSnapshot).toBe('TIL-12KG-T');
    expect(line?.netWeightGramsSnapshot).toBe(12_000);
    expect(line?.lotAllocations[0]?.unitCostFcfa).toBe(0);
  });

  it('T10 — remboursement d’une vente carton : stock du format restauré sur les lots, mouvement tracé', async () => {
    const lotsBefore = await ctx.db
      .select()
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.siteId, ctx.sites.shopA),
          eq(inventoryLots.packagingVariantId, variant12Id)
        )
      );
    const lotAvailableBefore = lotsBefore.reduce((sum, l) => sum + l.availableQty, 0);

    const refunded = await refundSale(ctx.owner, {
      saleId: firstSaleId,
      reason: 'Cartons retournés conformes au comptoir.',
    });
    expect(refunded.ok).toBe(true);

    const lotsAfter = await ctx.db
      .select()
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.siteId, ctx.sites.shopA),
          eq(inventoryLots.packagingVariantId, variant12Id)
        )
      );
    expect(lotsAfter.reduce((sum, l) => sum + l.availableQty, 0)).toBe(lotAvailableBefore + 3);
    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(48);

    const [sale] = await ctx.db.select().from(sales).where(eq(sales.id, firstSaleId));
    expect(sale?.status).toBe('REFUNDED');

    const returns = await ctx.db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.type, 'RETURN_ACCEPTED'), eq(stockMovements.packagingVariantId, variant12Id)));
    expect(returns.length).toBeGreaterThan(0);
    expect(returns[0]?.unit).toBe('CARTON');

    // La ligne historique conserve ses instantanés : rien n'a été réécrit.
    const [line] = await ctx.db
      .select()
      .from(saleLines)
      .where(and(eq(saleLines.saleId, firstSaleId), isNull(saleLines.promotionId)));
    expect(line?.packagingSkuSnapshot).toBe('TIL-12KG-T');
    const [version] = await ctx.db
      .select()
      .from(productPackagingPriceVersions)
      .where(and(eq(productPackagingPriceVersions.packagingVariantId, variant12Id), isNull(productPackagingPriceVersions.effectiveTo)));
    expect(version?.id).toBe(priceVersion12Id);
  });

  it('Promotion par format — le quota CARTON finance la remise d’une vente carton', async () => {
    const priced = await updateCartonPrice(ctx.owner, {
      packagingVariantId: variantNoPriceId,
      priceAmount: 20_000,
      reason: 'Tarif pour le test promotion carton.',
    });
    expect(priced.ok).toBe(true);

    const promo = await createPromotion(ctx.owner, {
      name: 'Promo cartons maquereau',
      description: 'Test quota CARTON.',
      discountType: 'PERCENTAGE',
      discountValue: 10,
      targetScope: 'PRODUCTS',
      targetProductIds: [ctx.products.maquereau.id],
      targetSiteIds: [ctx.sites.shopA],
      quotaCartonsPerSite: 5,
      includeFutureRestocks: false,
    });
    expect(promo.ok).toBe(true);
    if (!promo.ok) return;

    const sale = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('carton-promo'),
      items: [{ packagingVariantId: variantNoPriceId, qty: 2 }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;
    // 2 cartons × 20 000 FCFA − 10 % = 36 000 FCFA nets.
    expect(sale.data.netTotalFcfa).toBe(36_000);

    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, sale.data.saleId));
    expect(line?.promotionId).toBe(promo.data.promotionId);
    expect(line?.promotionNameSnapshot).toBe('Promo cartons maquereau');
    expect(line?.discountPerUnit).toBe(2_000);
    expect(line?.lineDiscountTotal).toBe(4_000);
    expect(line?.finalUnitPrice).toBe(18_000);
    expect(line?.lineTotal).toBe(36_000);

    const [alloc] = await ctx.db
      .select()
      .from(promotionQuotaAllocations)
      .where(
        and(
          eq(promotionQuotaAllocations.promotionId, promo.data.promotionId),
          eq(promotionQuotaAllocations.unit, 'CARTON')
        )
      );
    expect(alloc?.consumedQuota).toBe(2);
    expect(alloc?.remainingQuota).toBe(3);

    const usages = await ctx.db
      .select()
      .from(promotionUsages)
      .where(eq(promotionUsages.saleId, sale.data.saleId));
    expect(usages).toHaveLength(1);
    expect(usages[0]?.unit).toBe('CARTON');
    expect(usages[0]?.qty).toBe(2);
    expect(usages[0]?.discountAmount).toBe(4_000);

    // Le ticket expose le format acheté (instantanés) et le reproduit en ESC/POS.
    const ticket = await getSaleTicket(ctx.owner, sale.data.saleId);
    expect(ticket.ok).toBe(true);
    if (!ticket.ok) return;
    expect(ticket.data.lines).toHaveLength(1);
    expect(ticket.data.lines[0]?.packagingLabel).toBe('Carton 10 kg');
    expect(ticket.data.lines[0]?.packagingSku).toBe('MAQ-10KG-T');
    expect(toEscPosInput(ticket.data).lines[0]?.name).toContain('Carton 10 kg');
  });
});
