import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { recordSupplierArrival } from '@/server/services/supplier-arrival.service';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { recordDailyCount, resolveAnomaly } from '@/server/services/stock-count.service';
import { allocateFromLots } from '@/server/services/stock.service';
import {
  inventoryLots,
  supplierArrivalLines,
  supplierArrivals,
  sites,
  stockAnomalies,
  stockBalances,
  stockCountLines,
  stockCounts,
  stockMovements,
} from '@/server/db/schema';
import { bootstrap, stockOf, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('C. Arrivages, lots FEFO/FIFO et point journalier', () => {
  it('C1 — arrivage fournisseur par format : seuls les cartons comptés entrent en stock (déclaré conservé pour contrôle)', async () => {
    const variantResult = await createPackagingVariant(ctx.owner, {
      productId: ctx.products.tilapia.id,
      sku: `TEST-PORT-${Date.now()}`,
      label: 'Carton test fournisseur',
      netWeightGrams: 10_000,
    });
    expect(variantResult.ok).toBe(true);
    if (!variantResult.ok) return;
    const variantId = variantResult.data.variantId;

    const result = await recordSupplierArrival(ctx.central, {
      supplierName: 'Pêche Atlantique SARL',
      origin: 'Fournisseur de pêche d’Abidjan',
      packagingVariantId: variantId,
      cartonsReceived: 20,
      cartonsCounted: 19,
      unitCostFcfa: 35000,
      notes: 'Un carton manquant au débarquement.',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const [line] = await ctx.db
      .select()
      .from(supplierArrivalLines)
      .where(eq(supplierArrivalLines.receiptId, result.data.receiptId));
    expect(line?.theoreticalQty).toBe(20);
    expect(line?.actualQty).toBe(19);
    expect(line?.discrepancyQty).toBe(-1);
    expect(line?.packagingVariantId).toBe(variantId);
    expect(line?.unit).toBe('CARTON');

    const [lot] = await ctx.db.select().from(inventoryLots).where(eq(inventoryLots.id, line?.lotId ?? ''));
    expect(lot?.availableQty).toBe(19);
    expect(lot?.unitCost).toBe(35000);
    expect(lot?.packagingVariantId).toBe(variantId);
    expect(lot?.unit).toBe('CARTON');

    const [bal] = await ctx.db
      .select()
      .from(stockBalances)
      .where(
        and(eq(stockBalances.siteId, ctx.sites.central), eq(stockBalances.packagingVariantId, variantId))
      );
    expect(bal?.availableQty).toBe(19);

    const [receipt] = await ctx.db
      .select({ reference: supplierArrivals.reference })
      .from(supplierArrivals)
      .where(eq(supplierArrivals.id, result.data.receiptId));
    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(
        and(eq(stockMovements.type, 'SUPPLIER_ARRIVAL'), eq(stockMovements.businessRef, receipt?.reference ?? ''))
      );
    expect(movements.some((movement) => movement.qty === 19)).toBe(true);
  });

  it('C2 — la consommation de lots respecte FEFO avant FIFO', async () => {
    // Établissement dédié : aucun lot préexistant ne vient fausser l'ordre.
    const [testSite] = await ctx.db
      .insert(sites)
      .values({
        organizationId: ctx.organizationId,
        code: 'TEST_FEFO',
        name: 'Site de test FEFO',
        type: 'SHOP',
        location: 'Test',
      })
      .returning({ id: sites.id });
    const siteId = testSite?.id as string;

    const late = new Date(Date.now() + 5 * 86_400_000);
    const soon = new Date(Date.now() + 2 * 86_400_000);

    const [lateLot] = await ctx.db
      .insert(inventoryLots)
      .values({
        organizationId: ctx.organizationId,
        lotCode: `TEST-LATE-${Date.now()}`,
        productId: ctx.products.thon.id,
        siteId,
        unit: 'KG',
        receivedQty: 5_000,
        availableQty: 5_000,
        unitCost: 3_000,
        expiryDate: late,
        receivedAt: new Date(),
      })
      .returning({ id: inventoryLots.id });

    const [soonLot] = await ctx.db
      .insert(inventoryLots)
      .values({
        organizationId: ctx.organizationId,
        lotCode: `TEST-SOON-${Date.now()}`,
        productId: ctx.products.thon.id,
        siteId,
        unit: 'KG',
        receivedQty: 4_000,
        availableQty: 4_000,
        unitCost: 2_800,
        expiryDate: soon,
        receivedAt: new Date(),
      })
      .returning({ id: inventoryLots.id });

    const allocations = await ctx.db.transaction(async (tx) =>
      allocateFromLots(tx as never, {
        siteId,
        productId: ctx.products.thon.id,
        qty: 6_000,
      })
    );

    expect(allocations[0]?.lotId).toBe(soonLot?.id);
    expect(allocations[0]?.qty).toBe(4_000);
    expect(allocations[1]?.lotId).toBe(lateLot?.id);
    expect(allocations[1]?.qty).toBe(2_000);
  });

  it('C3 — un écart de point journalier ne modifie jamais le stock sans décision', async () => {
    const centralBefore = await stockOf(ctx.db, ctx.sites.central, ctx.products.tilapia.id);
    const physical = centralBefore - 3;

    const count = await recordDailyCount(ctx.central, {
      siteId: ctx.sites.central,
      productId: ctx.products.tilapia.id,
      physicalQty: physical,
      comment: 'Trois pièces manquantes à la criée.',
    });
    expect(count.ok).toBe(true);

    expect(await stockOf(ctx.db, ctx.sites.central, ctx.products.tilapia.id)).toBe(centralBefore);

    const [anomaly] = await ctx.db
      .select()
      .from(stockAnomalies)
      .where(eq(stockAnomalies.organizationId, ctx.organizationId))
      .orderBy(stockAnomalies.createdAt)
      .limit(50);
    const pending = (
      await ctx.db
        .select()
        .from(stockAnomalies)
        .where(and(eq(stockAnomalies.status, 'PENDING_OWNER'), eq(stockAnomalies.sourceType, 'DAILY_COUNT')))
    ).at(-1);
    expect(pending).toBeDefined();
    expect(anomaly).toBeDefined();

    const sellerDecision = await resolveAnomaly(ctx.sellerA, {
      anomalyId: pending?.id ?? '',
      decision: 'APPROVE_ADJUSTMENT',
    });
    expect(sellerDecision.ok).toBe(false);

    const approved = await resolveAnomaly(ctx.owner, {
      anomalyId: pending?.id ?? '',
      decision: 'APPROVE_ADJUSTMENT',
      note: 'Écart validé après contrôle du quai.',
    });
    expect(approved.ok).toBe(true);
    expect(await stockOf(ctx.db, ctx.sites.central, ctx.products.tilapia.id)).toBe(physical);

    const adjustments = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.type, 'INVENTORY_ADJUSTMENT_APPROVED'));
    expect(adjustments.length).toBeGreaterThan(0);

    const counts = await ctx.db.select().from(stockCounts);
    const lines = await ctx.db.select().from(stockCountLines);
    expect(counts.length).toBeGreaterThan(0);
    expect(lines.some((line) => line.discrepancyQty === -3)).toBe(true);
  });
});
