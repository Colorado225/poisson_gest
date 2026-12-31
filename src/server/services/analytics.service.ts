import 'server-only';
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import {
  cashSessions,
  expenseAllocations,
  expenses,
  inventoryLots,
  productStockThresholds,
  products,
  promotionQuotaAllocations,
  promotionUsages,
  promotions,
  replenishmentAlerts,
  replenishmentRequests,
  saleLines,
  sales,
  sites,
  stockBalances,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import type { StockUnit } from '@/lib/erp/types';
import { assertPermission } from '../policies/permissions';
import { computeCoverageDays, computeSellThroughRate } from '@/lib/money';
import { fail, ok, type Result } from './result';

export type AnalyticsPeriod = { from: Date; to: Date };

export type ProductPerformance = {
  productId: string;
  productName: string;
  unit: StockUnit;
  quantitySold: number;
  revenueFcfa: number;
  cogsFcfa: number;
  marginFcfa: number;
  discountFcfa: number;
  salesCount: number;
};

export type SitePerformance = {
  siteId: string;
  siteName: string;
  revenueFcfa: number;
  cogsFcfa: number;
  grossMarginFcfa: number;
  salesCount: number;
  discountFcfa: number;
  expensesFcfa: number;
  operatingResultFcfa: number;
  stockValueFcfa: number;
  cashDiscrepancyFcfa: number;
};

export type SellThroughRow = {
  productId: string;
  productName: string;
  unit: StockUnit;
  soldQty: number;
  availableQty: number;
  ratePercent: number | null;
  coverageDays: number | null;
};

export type AnalyticsSummary = {
  period: { from: string; to: string };
  revenueFcfa: number;
  cogsFcfa: number;
  grossMarginFcfa: number;
  discountsFcfa: number;
  salesCount: number;
  expensesFcfa: number;
  operatingResultFcfa: number;
  stockValueFcfa: number;
  outOfStockCount: number;
  lowStockCount: number;
  pendingApprovals: number;
  activePromotions: number;
  promotion: {
    initialQuota: number;
    consumedQuota: number;
    remainingQuota: number;
    revenueFcfa: number;
    discountFcfa: number;
  };
  /**
   * Indicateurs pondéraux cartons : nombre de cartons ET poids réel total.
   * « 10 cartons » et « 175 kg » sont deux mesures distinctes — le poids
   * moyen par carton n'est qu'un ratio dérivé, jamais une quantité de stock.
   */
  cartonWeight: {
    soldCartons: number;
    soldWeightGrams: number;
    averageCartonWeightGrams: number | null;
    availableCartons: number;
    availableWeightGrams: number;
    /** Prix moyen réellement facturé au kilogramme sur la période. */
    averagePricePerKgFcfa: number | null;
    byProduct: {
      productId: string;
      productName: string;
      soldCartons: number;
      soldWeightGrams: number;
      averageCartonWeightGrams: number | null;
      revenueFcfa: number;
      averagePricePerKgFcfa: number | null;
    }[];
  };
  bySite: SitePerformance[];
  topByRevenue: ProductPerformance[];
  topByQuantity: { PIECE: ProductPerformance[]; KG: ProductPerformance[] };
  slowMovers: ProductPerformance[];
  sellThroughByProduct: SellThroughRow[];
};

/**
 * Source de vérité des indicateurs : ventes, lots consommés (COGS), charges
 * ventilées et mouvements de stock réels. Aucune valeur n'est simulée.
 *
 * Définitions (docs/financial-rules.md) :
 *  - CA net               = somme des totaux de lignes (remises déduites), hors ventes remboursées ;
 *  - COGS                 = coût des lots réellement consommés au moment de la vente ;
 *  - Marge brute          = CA net − COGS ;
 *  - Résultat opérationnel = marge brute − charges validées de la période ;
 *  - Taux d'écoulement    = quantité nette vendue / (vendue + stock disponible) × 100 ;
 *  - Couverture (jours)   = stock disponible / vente moyenne journalière (non calculable si ventes nulles) ;
 *  - Les transferts internes ne sont JAMAIS comptés comme du chiffre d'affaires.
 */
export async function getAnalyticsSummary(
  actor: Actor,
  options: { from?: Date; to?: Date; siteId?: string | null } = {}
): Promise<Result<AnalyticsSummary>> {
  try {
    assertPermission(actor, 'FINANCE_VIEW');
  } catch (error) {
    return fail((error as Error).message);
  }

  const db = await getDb();
  const to = options.to ?? new Date();
  const from = options.from ?? new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
  const siteFilter = options.siteId ?? null;

  const saleConditions = [
    eq(sales.organizationId, actor.organizationId),
    eq(sales.status, 'COMPLETED' as const),
    gte(sales.createdAt, from),
    lte(sales.createdAt, to),
    ...(siteFilter ? [eq(sales.siteId, siteFilter)] : []),
  ];

  const [salesAgg] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${sales.netTotal}), 0)::int`,
      cogs: sql<number>`coalesce(sum(${sales.totalCogs}), 0)::int`,
      discounts: sql<number>`coalesce(sum(${sales.discountTotal}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(sales)
    .where(and(...saleConditions));

  const revenueFcfa = salesAgg?.revenue ?? 0;
  const cogsFcfa = salesAgg?.cogs ?? 0;

  const expenseRows = await db
    .select({
      siteId: expenseAllocations.siteId,
      amount: sql<number>`coalesce(sum(${expenseAllocations.amount}), 0)::int`,
    })
    .from(expenses)
    .innerJoin(expenseAllocations, eq(expenseAllocations.expenseId, expenses.id))
    .where(
      and(
        eq(expenses.organizationId, actor.organizationId),
        eq(expenses.status, 'VALIDATED' as const),
        gte(expenses.date, from),
        lte(expenses.date, to)
      )
    )
    .groupBy(expenseAllocations.siteId);

  const expensesFcfa = siteFilter
    ? (expenseRows.find((row) => row.siteId === siteFilter)?.amount ?? 0)
    : expenseRows.reduce((sum, row) => sum + row.amount, 0);

  const siteRows = await db
    .select({
      siteId: sales.siteId,
      revenue: sql<number>`coalesce(sum(${sales.netTotal}), 0)::int`,
      cogs: sql<number>`coalesce(sum(${sales.totalCogs}), 0)::int`,
      discounts: sql<number>`coalesce(sum(${sales.discountTotal}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(sales)
    .where(and(...saleConditions))
    .groupBy(sales.siteId);

  const productRows = await db
    .select({
      productId: saleLines.productId,
      productName: products.name,
      unit: saleLines.unit,
      quantity: sql<number>`coalesce(sum(${saleLines.qty}), 0)::int`,
      revenue: sql<number>`coalesce(sum(${saleLines.lineTotal}), 0)::int`,
      cogs: sql<number>`coalesce(sum(${saleLines.cogs}), 0)::int`,
      discount: sql<number>`coalesce(sum(${saleLines.lineDiscountTotal}), 0)::int`,
      count: sql<number>`count(distinct ${sales.id})::int`,
    })
    .from(saleLines)
    .innerJoin(sales, eq(sales.id, saleLines.saleId))
    .innerJoin(products, eq(products.id, saleLines.productId))
    .where(and(...saleConditions))
    .groupBy(saleLines.productId, products.name, saleLines.unit);

  const performance: ProductPerformance[] = productRows.map((row) => ({
    productId: row.productId,
    productName: row.productName,
    unit: row.unit,
    quantitySold: row.quantity,
    revenueFcfa: row.revenue,
    cogsFcfa: row.cogs,
    marginFcfa: row.revenue - row.cogs,
    discountFcfa: row.discount,
    salesCount: row.count,
  }));

  // Stock disponible et valeur du stock (coût des lots encore disponibles).
  const stockRows = await db
    .select({
      productId: stockBalances.productId,
      available: sql<number>`coalesce(sum(${stockBalances.availableQty}), 0)::int`,
    })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.organizationId, actor.organizationId),
        siteFilter ? eq(stockBalances.siteId, siteFilter) : sql`true`
      )
    )
    .groupBy(stockBalances.productId);

  const [lotValue] = await db
    .select({ value: sql<number>`coalesce(sum(${inventoryLots.availableQty} * ${inventoryLots.unitCost}), 0)::bigint` })
    .from(inventoryLots)
    .where(
      and(
        eq(inventoryLots.organizationId, actor.organizationId),
        siteFilter ? eq(inventoryLots.siteId, siteFilter) : sql`true`
      )
    );

  const stockValueFcfa = Number(lotValue?.value ?? 0);

  const stockValueBySite = await db
    .select({
      siteId: inventoryLots.siteId,
      value: sql<number>`coalesce(sum(${inventoryLots.availableQty} * ${inventoryLots.unitCost}), 0)::bigint`,
    })
    .from(inventoryLots)
    .where(eq(inventoryLots.organizationId, actor.organizationId))
    .groupBy(inventoryLots.siteId);

  const periodDays = Math.max(1, Math.round((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000)));
  const sellThrough: SellThroughRow[] = performance.map((row) => {
    const stock = stockRows.find((item) => item.productId === row.productId)?.available ?? 0;
    const availableForSale = row.quantitySold + stock;
    return {
      productId: row.productId,
      productName: row.productName,
      unit: row.unit,
      soldQty: row.quantitySold,
      availableQty: availableForSale,
      ratePercent: computeSellThroughRate(row.quantitySold, availableForSale),
      coverageDays: computeCoverageDays(stock, row.quantitySold / periodDays),
    };
  });

  const [promotionAgg] = await db
    .select({
      initial: sql<number>`coalesce(sum(${promotionQuotaAllocations.initialQuota}), 0)::int`,
      remaining: sql<number>`coalesce(sum(${promotionQuotaAllocations.remainingQuota}), 0)::int`,
      consumed: sql<number>`coalesce(sum(${promotionQuotaAllocations.consumedQuota}), 0)::int`,
    })
    .from(promotionQuotaAllocations)
    .innerJoin(promotions, eq(promotions.id, promotionQuotaAllocations.promotionId))
    .where(eq(promotions.organizationId, actor.organizationId));

  const [promotionSales] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${saleLines.lineTotal}), 0)::int`,
      discount: sql<number>`coalesce(sum(${saleLines.lineDiscountTotal}), 0)::int`,
    })
    .from(promotionUsages)
    .innerJoin(saleLines, eq(saleLines.id, promotionUsages.saleLineId))
    .where(and(eq(promotionUsages.reversed, false), gte(promotionUsages.usedAt, from)));

  const [activePromotions] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(promotions)
    .where(and(eq(promotions.organizationId, actor.organizationId), eq(promotions.status, 'ACTIVE')));

  const [pendingApprovals] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(replenishmentRequests)
    .where(
      and(
        eq(replenishmentRequests.organizationId, actor.organizationId),
        eq(replenishmentRequests.status, 'PENDING_OWNER_APPROVAL'),
        ...(siteFilter ? [eq(replenishmentRequests.targetSiteId, siteFilter)] : [])
      )
    );

  const [activeAlerts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      outOfStock: sql<number>`coalesce(sum(case when ${replenishmentAlerts.triggerType} = 'OUT_OF_STOCK' then 1 else 0 end), 0)::int`,
    })
    .from(replenishmentAlerts)
    .where(
      and(
        eq(replenishmentAlerts.organizationId, actor.organizationId),
        eq(replenishmentAlerts.status, 'ACTIVE'),
        ...(siteFilter ? [eq(replenishmentAlerts.siteId, siteFilter)] : [])
      )
    );

  // ─── Indicateurs pondéraux (refonte cartons/kg) ──────────────────────────
  const cartonSaleRows = await db
    .select({
      productId: saleLines.productId,
      productName: saleLines.productNameSnapshot,
      cartons: sql<number>`coalesce(sum(${saleLines.qty}), 0)::int`,
      weightGrams: sql<number>`coalesce(sum(${saleLines.totalWeightGramsSnapshot}), 0)::bigint`,
      revenue: sql<number>`coalesce(sum(${saleLines.lineTotal}), 0)::int`,
    })
    .from(saleLines)
    .innerJoin(sales, eq(sales.id, saleLines.saleId))
    .where(
      and(
        eq(sales.organizationId, actor.organizationId),
        eq(sales.status, 'COMPLETED' as const),
        eq(saleLines.unit, 'CARTON' as const),
        gte(sales.createdAt, from),
        lte(sales.createdAt, to),
        ...(siteFilter ? [eq(sales.siteId, siteFilter)] : [])
      )
    )
    .groupBy(saleLines.productId, saleLines.productNameSnapshot);

  const cartonStockRows = await db
    .select({
      productId: stockBalances.productId,
      cartons: sql<number>`coalesce(sum(${stockBalances.availableQty}), 0)::int`,
      weightGrams: sql<number>`coalesce(sum(${stockBalances.availableWeightGrams}), 0)::bigint`,
    })
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.organizationId, actor.organizationId),
        siteFilter ? eq(stockBalances.siteId, siteFilter) : sql`true`
      )
    )
    .groupBy(stockBalances.productId);

  const cartonByProduct = cartonSaleRows.map((row) => {
    const weight = Number(row.weightGrams);
    return {
      productId: row.productId,
      productName: row.productName,
      soldCartons: row.cartons,
      soldWeightGrams: weight,
      averageCartonWeightGrams: row.cartons > 0 ? Math.round(weight / row.cartons) : null,
      revenueFcfa: row.revenue,
      averagePricePerKgFcfa: weight > 0 ? Math.round((row.revenue * 1000) / weight) : null,
    };
  });

  const cartonSoldCartons = cartonByProduct.reduce((sum, row) => sum + row.soldCartons, 0);
  const cartonSoldWeightGrams = cartonByProduct.reduce((sum, row) => sum + row.soldWeightGrams, 0);
  const cartonSoldRevenue = cartonByProduct.reduce((sum, row) => sum + row.revenueFcfa, 0);
  const cartonWeight = {
    soldCartons: cartonSoldCartons,
    soldWeightGrams: cartonSoldWeightGrams,
    averageCartonWeightGrams:
      cartonSoldCartons > 0 ? Math.round(cartonSoldWeightGrams / cartonSoldCartons) : null,
    availableCartons: cartonStockRows.reduce((sum, row) => sum + row.cartons, 0),
    availableWeightGrams: cartonStockRows.reduce((sum, row) => sum + Number(row.weightGrams), 0),
    averagePricePerKgFcfa:
      cartonSoldWeightGrams > 0
        ? Math.round((cartonSoldRevenue * 1000) / cartonSoldWeightGrams)
        : null,
    byProduct: [...cartonByProduct].sort((a, b) => b.soldWeightGrams - a.soldWeightGrams).slice(0, 8),
  };

  const bySite = await buildSitePerformance(db, {
    organizationId: actor.organizationId,
    from,
    to,
    siteFilter,
    salesRows: siteRows,
    expenseRows,
    stockValueBySite,
  });

  const topByRevenue = [...performance].sort((a, b) => b.revenueFcfa - a.revenueFcfa).slice(0, 8);
  const topByQuantity = {
    PIECE: [...performance]
      .filter((row) => row.unit === 'PIECE')
      .sort((a, b) => b.quantitySold - a.quantitySold)
      .slice(0, 8),
    KG: [...performance]
      .filter((row) => row.unit === 'KG')
      .sort((a, b) => b.quantitySold - a.quantitySold)
      .slice(0, 8),
    CARTON: [...performance]
      .filter((row) => row.unit === 'CARTON')
      .sort((a, b) => b.quantitySold - a.quantitySold)
      .slice(0, 8),
  };

  const topMoverIds = new Set(topByRevenue.map((row) => row.productId));
  const slowMovers = [...performance]
    .filter((row) => !topMoverIds.has(row.productId))
    .sort((a, b) => a.quantitySold - b.quantitySold)
    .slice(0, 6);

  void productStockThresholds;

  return ok({
    period: { from: from.toISOString(), to: to.toISOString() },
    revenueFcfa,
    cogsFcfa,
    grossMarginFcfa: revenueFcfa - cogsFcfa,
    discountsFcfa: salesAgg?.discounts ?? 0,
    salesCount: salesAgg?.count ?? 0,
    expensesFcfa,
    operatingResultFcfa: revenueFcfa - cogsFcfa - expensesFcfa,
    stockValueFcfa,
    outOfStockCount: activeAlerts?.outOfStock ?? 0,
    lowStockCount: activeAlerts?.total ?? 0,
    pendingApprovals: pendingApprovals?.count ?? 0,
    activePromotions: activePromotions?.count ?? 0,
    promotion: {
      initialQuota: promotionAgg?.initial ?? 0,
      consumedQuota: promotionAgg?.consumed ?? 0,
      remainingQuota: promotionAgg?.remaining ?? 0,
      revenueFcfa: promotionSales?.revenue ?? 0,
      discountFcfa: promotionSales?.discount ?? 0,
    },
    cartonWeight,
    bySite,
    topByRevenue,
    topByQuantity,
    slowMovers,
    sellThroughByProduct: sellThrough,
  });
}

async function buildSitePerformance(
  db: Database,
  input: {
    organizationId: string;
    from: Date;
    to: Date;
    siteFilter: string | null;
    salesRows: { siteId: string; revenue: number; cogs: number; discounts: number; count: number }[];
    expenseRows: { siteId: string; amount: number }[];
    stockValueBySite: { siteId: string; value: number }[];
  }
): Promise<SitePerformance[]> {
  const siteList = await db
    .select()
    .from(sites)
    .where(
      and(
        eq(sites.organizationId, input.organizationId),
        eq(sites.type, 'SHOP' as const),
        input.siteFilter ? eq(sites.id, input.siteFilter) : sql`true`
      )
    );

  const discrepancies = await db
    .select({
      siteId: cashSessions.siteId,
      total: sql<number>`coalesce(sum(abs(coalesce(${cashSessions.discrepancy}, 0))), 0)::int`,
    })
    .from(cashSessions)
    .where(
      and(
        eq(cashSessions.organizationId, input.organizationId),
        gte(cashSessions.openedAt, input.from),
        lte(cashSessions.openedAt, input.to)
      )
    )
    .groupBy(cashSessions.siteId);

  return siteList.map((site) => {
    const salesRow = input.salesRows.find((row) => row.siteId === site.id);
    const revenue = salesRow?.revenue ?? 0;
    const cogs = salesRow?.cogs ?? 0;
    const expensesAmount = input.expenseRows.find((row) => row.siteId === site.id)?.amount ?? 0;
    return {
      siteId: site.id,
      siteName: site.name,
      revenueFcfa: revenue,
      cogsFcfa: cogs,
      grossMarginFcfa: revenue - cogs,
      salesCount: salesRow?.count ?? 0,
      discountFcfa: salesRow?.discounts ?? 0,
      expensesFcfa: expensesAmount,
      operatingResultFcfa: revenue - cogs - expensesAmount,
      stockValueFcfa: Number(input.stockValueBySite.find((row) => row.siteId === site.id)?.value ?? 0),
      cashDiscrepancyFcfa: discrepancies.find((row) => row.siteId === site.id)?.total ?? 0,
    };
  });
}
