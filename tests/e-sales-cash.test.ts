import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createSale, refundSale } from '@/server/services/sales.service';
import { createPromotion } from '@/server/services/promotion.service';
import { closeCashSession, recordCashOut, findOpenSessionForSeller } from '@/server/services/cash.service';
import {
  cashSessions,
  promotionQuotaAllocations,
  promotionUsages,
  promotions,
  saleLines,
  sales,
  stockMovements,
} from '@/server/db/schema';
import { bootstrap, stockOf, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('E. Ventes, promotions et caisse', () => {
  it('E1 — une vente applique le prix central, le quota promotionnel et le COGS des lots', async () => {
    const [allocation] = await ctx.db
      .select()
      .from(promotionQuotaAllocations)
      .where(and(eq(promotionQuotaAllocations.siteId, ctx.sites.shopB), eq(promotionQuotaAllocations.unit, 'PIECE')))
      .limit(1);
    expect(allocation).toBeDefined();
    const quotaBefore = allocation?.remainingQuota ?? 0;

    // Cohérence des données de démonstration : initial = consommé + restant,
    // et le consommé correspond exactement aux usages enregistrés.
    const usages = await ctx.db
      .select()
      .from(promotionUsages)
      .where(eq(promotionUsages.promotionId, allocation?.promotionId ?? ''));
    const consumedByUsages = usages
      .filter((usage) => usage.siteId === allocation?.siteId && usage.productId === allocation?.productId)
      .reduce((total, usage) => total + usage.qty, 0);
    expect(allocation?.initialQuota).toBe((allocation?.consumedQuota ?? 0) + (allocation?.remainingQuota ?? 0));
    expect(consumedByUsages).toBe(allocation?.consumedQuota);

    const stockBefore = await stockOf(ctx.db, ctx.sites.shopB, ctx.products.tilapia.id);
    const sale = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('promo'),
      items: [{ productId: ctx.products.tilapia.id, qty: 3 }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    // Tilapia 5 000 FCFA −15 % = 4 250 FCFA × 3 = 12 750 FCFA
    expect(sale.data.netTotalFcfa).toBe(12_750);
    expect(await stockOf(ctx.db, ctx.sites.shopB, ctx.products.tilapia.id)).toBe(stockBefore - 3);

    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, sale.data.saleId));
    expect(line?.finalUnitPrice).toBe(4_250);
    expect(line?.normalUnitPrice).toBe(5_000);
    expect(line?.lineDiscountTotal).toBe(2_250);

    const [afterAllocation] = await ctx.db
      .select()
      .from(promotionQuotaAllocations)
      .where(eq(promotionQuotaAllocations.id, allocation?.id ?? ''));
    expect(afterAllocation?.remainingQuota).toBe(quotaBefore - 3);

    const [storedSale] = await ctx.db.select().from(sales).where(eq(sales.id, sale.data.saleId));
    expect(storedSale?.totalCogs).toBeGreaterThan(0);
  });

  it('E2 — l’idempotence empêche toute double vente', async () => {
    const key = uniqKey('idempotent');
    const input = {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH' as const,
      idempotencyKey: key,
      items: [{ productId: ctx.products.maquereau.id, qty: 1 }],
    };
    const first = await createSale(ctx.sellerA, input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const stockAfterFirst = await stockOf(ctx.db, ctx.sites.shopA, ctx.products.maquereau.id);
    const second = await createSale(ctx.sellerA, input);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.duplicate).toBe(true);
    expect(second.data.saleId).toBe(first.data.saleId);
    expect(await stockOf(ctx.db, ctx.sites.shopA, ctx.products.maquereau.id)).toBe(stockAfterFirst);
  });

  it('E3 — un quota épuisé bloque la remise et passe la promotion en EXHAUSTED', async () => {
    const created = await createPromotion(ctx.owner, {
      name: 'Opération maquereau éclair',
      discountType: 'FIXED_AMOUNT',
      discountValue: 500,
      targetScope: 'PRODUCTS',
      targetProductIds: [ctx.products.maquereau.id],
      targetSiteIds: [ctx.sites.shopA],
      quotaPerSite: 2,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const first = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('quota-1'),
      items: [{ productId: ctx.products.maquereau.id, qty: 2 }],
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.netTotalFcfa).toBe(2 * (2_500 - 500));

    const [promotion] = await ctx.db.select().from(promotions).where(eq(promotions.id, created.data.promotionId));
    expect(promotion?.status).toBe('EXHAUSTED');

    const overQuota = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('quota-2'),
      items: [{ productId: ctx.products.maquereau.id, qty: 1 }],
    });
    // Le quota est épuisé : la vente repasse au tarif normal, sans remise.
    expect(overQuota.ok).toBe(true);
    if (overQuota.ok) expect(overQuota.data.netTotalFcfa).toBe(2_500);
  });

  it('E4 — un remboursement restaure stock, quota et trace un mouvement inverse', async () => {
    const sale = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'MOBILE_MONEY',
      idempotencyKey: uniqKey('refund'),
      items: [{ productId: ctx.products.tilapia.id, qty: 2 }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    const stockAfterSale = await stockOf(ctx.db, ctx.sites.shopB, ctx.products.tilapia.id);
    const refused = await refundSale(ctx.sellerB, { saleId: sale.data.saleId, reason: 'Client insatisfait' });
    expect(refused.ok).toBe(false);

    const refunded = await refundSale(ctx.owner, {
      saleId: sale.data.saleId,
      reason: 'Client insatisfait — retour accepté.',
    });
    expect(refunded.ok).toBe(true);

    expect(await stockOf(ctx.db, ctx.sites.shopB, ctx.products.tilapia.id)).toBe(stockAfterSale + 2);

    const [stored] = await ctx.db.select().from(sales).where(eq(sales.id, sale.data.saleId));
    expect(stored?.status).toBe('REFUNDED');

    const returns = await ctx.db.select().from(stockMovements).where(eq(stockMovements.type, 'RETURN_ACCEPTED'));
    expect(returns.length).toBeGreaterThan(0);

    const doubleRefund = await refundSale(ctx.owner, { saleId: sale.data.saleId, reason: 'Doublon' });
    expect(doubleRefund.ok).toBe(false);
  });

  it('E5 — la clôture de caisse enregistre l’écart sans jamais le masquer', async () => {
    const session = await findOpenSessionForSeller(ctx.db, ctx.sellerA.id);
    expect(session).toBeDefined();
    if (!session) return;

    const cashOut = await recordCashOut(ctx.sellerA, {
      sessionId: session.id,
      amountFcfa: 1_000,
      reason: 'Achat de glace',
    });
    expect(cashOut.ok).toBe(true);

    const refused = await closeCashSession(ctx.sellerB, {
      sessionId: session.id,
      countedCashFcfa: 0,
    });
    expect(refused.ok).toBe(false);

    const counted = 10_000;
    const closed = await closeCashSession(ctx.sellerA, {
      sessionId: session.id,
      countedCashFcfa: counted,
      closingNote: 'Clôture de test.',
    });
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;

    const [row] = await ctx.db.select().from(cashSessions).where(eq(cashSessions.id, session.id));
    expect(row?.status).toBe('CLOSED');
    expect(row?.countedCash).toBe(counted);
    expect(closed.data.discrepancy).toBe(counted - (row?.expectedCash ?? 0));
    expect(closed.data.discrepancy).not.toBe(0);

    const secondClose = await closeCashSession(ctx.sellerA, {
      sessionId: session.id,
      countedCashFcfa: counted,
    });
    expect(secondClose.ok).toBe(false);

    // Une vente sans caisse ouverte est refusée.
    const withoutSession = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('no-session'),
      items: [{ productId: ctx.products.sardine.id, qty: 1 }],
    });
    expect(withoutSession.ok).toBe(false);
  });
});
