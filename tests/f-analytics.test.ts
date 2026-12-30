import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { getAnalyticsSummary } from '@/server/services/analytics.service';
import { createSale } from '@/server/services/sales.service';
import { createExpense, createExpenseCategory } from '@/server/services/expense.service';
import { createSellerSignal, proposeReplenishment, decideReplenishment } from '@/server/services/replenishment.service';
import { dispatchTransfer } from '@/server/services/transfer.service';
import { products, sales, stockMovements, stockTransfers } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('F. Indicateurs financiers', () => {
  it('F1 — le CA correspond à la somme des lignes nettes, jamais aux transferts', async () => {
    const before = await getAnalyticsSummary(ctx.owner, {});
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    const [aggregate] = await ctx.db
      .select({ revenue: sql<number>`coalesce(sum(${sales.netTotal}), 0)::int` })
      .from(sales)
      .where(and(eq(sales.organizationId, ctx.organizationId), eq(sales.status, 'COMPLETED')));
    expect(before.data.revenueFcfa).toBe(aggregate?.revenue ?? 0);
    expect(before.data.grossMarginFcfa).toBe(before.data.revenueFcfa - before.data.cogsFcfa);

    // Un transfert interne complet ne crée aucun chiffre d'affaires.
    const signal = await createSellerSignal(ctx.sellerB, {
      productId: ctx.products.sardine.id,
      siteId: ctx.sites.shopB,
      indicatedQty: 5_000,
      note: 'Réassort sans impact sur le CA.',
    });
    if (signal.ok) {
      const proposal = await proposeReplenishment(ctx.central, {
        targetSiteId: ctx.sites.shopB,
        productId: ctx.products.sardine.id,
        proposedQty: 5_000,
        alertId: signal.data.alertId,
        reason: 'Réassort de test analytique.',
      });
      if (proposal.ok) {
        const approved = await decideReplenishment(ctx.owner, {
          requestId: proposal.data.requestId,
          decision: 'APPROVE',
          approvedQty: 5_000,
        });
        if (approved.ok && approved.data.transferId) {
          const dispatched = await dispatchTransfer(ctx.central, { transferId: approved.data.transferId });
          expect(dispatched.ok).toBe(true);
        }
      }
    }

    const after = await getAnalyticsSummary(ctx.owner, {});
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.data.revenueFcfa).toBe(before.data.revenueFcfa);

    const transferMovements = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.type, 'TRANSFER_DISPATCH'));
    expect(transferMovements.length).toBeGreaterThan(0);
    const transferCount = await ctx.db.select().from(stockTransfers);
    expect(transferCount.length).toBeGreaterThan(0);
  });

  it('F2 — le résultat opérationnel déduit les charges de la marge brute', async () => {
    const before = await getAnalyticsSummary(ctx.owner, {});
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    const category = await createExpenseCategory(ctx.owner, { name: `Charge test ${Date.now()}` });
    expect(category.ok).toBe(true);
    if (!category.ok) return;

    const expense = await createExpense(ctx.owner, {
      title: 'Carburant groupe froid',
      categoryId: category.data.categoryId,
      siteScope: 'COMPANY',
      amountFcfa: 45_000,
      paymentMethod: 'CASH',
      allocationMethod: 'EQUAL',
      notes: 'Charge de test.',
    });
    expect(expense.ok).toBe(true);

    const after = await getAnalyticsSummary(ctx.owner, {});
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.data.expensesFcfa).toBe(before.data.expensesFcfa + 45_000);
    expect(after.data.operatingResultFcfa).toBe(after.data.grossMarginFcfa - after.data.expensesFcfa);
  });

  it('F3 — les classements ne mélangent jamais KG et PIECE', async () => {
    const summary = await getAnalyticsSummary(ctx.owner, {});
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;

    const unitByProduct = new Map(
      (await ctx.db.select({ id: products.id, unit: products.stockUnit }).from(products)).map((row) => [
        row.id,
        row.unit,
      ])
    );

    for (const row of summary.data.topByQuantity.PIECE) {
      expect(unitByProduct.get(row.productId)).toBe('PIECE');
    }
    for (const row of summary.data.topByQuantity.KG) {
      expect(unitByProduct.get(row.productId)).toBe('KG');
    }
    for (const row of summary.data.sellThroughByProduct) {
      expect(unitByProduct.get(row.productId)).toBe(row.unit);
      if (row.availableQty === 0 && row.soldQty === 0) {
        expect(row.ratePercent).toBeNull();
        expect(row.coverageDays).toBeNull();
      }
    }
  });

  it('F4 — une vente met à jour le CA et la marge de son établissement', async () => {
    const before = await getAnalyticsSummary(ctx.owner, {});
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    const sale = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('analytics'),
      items: [{ productId: ctx.products.thon.id, qty: 1_000 }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    const after = await getAnalyticsSummary(ctx.owner, {});
    expect(after.ok).toBe(true);
    if (!after.ok) return;

    const shopBefore = before.data.bySite.find((site) => site.siteId === ctx.sites.shopB);
    const shopAfter = after.data.bySite.find((site) => site.siteId === ctx.sites.shopB);
    expect((shopAfter?.revenueFcfa ?? 0) - (shopBefore?.revenueFcfa ?? 0)).toBe(sale.data.netTotalFcfa);
    expect(shopAfter?.grossMarginFcfa).toBe((shopAfter?.revenueFcfa ?? 0) - (shopAfter?.cogsFcfa ?? 0));
  });
});
