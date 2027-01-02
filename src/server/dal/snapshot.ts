import 'server-only';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import {
  cashMovements,
  cashSessions,
  expenseAllocations,
  expenseCategories,
  expenses,
  inventoryCartons,
  cartonInventoryEvents,
  inventoryLots,
  organizations,
  productKgPriceVersions,
  supplierArrivalLines,
  supplierArrivals,
  supplierAccountEntries,
  supplierDocuments,
  supplierInvoiceLines,
  supplierInvoiceReceiptAllocations,
  supplierInvoices,
  supplierPaymentAllocations,
  supplierPayments,
  supplierReceiptCostComponents,
  supplierReceiptLines,
  supplierReceiptCartons,
  supplierReceipts,
  productCategories,
  productPackagingPriceVersions,
  productPackagingVariants,
  productPackagingVersions,
  productPriceVersions,
  productStockThresholds,
  products,
  promotionQuotaAllocations,
  promotionTargets,
  promotions,
  recurringExpenseTemplates,
  replenishmentAlerts,
  replenishmentEvents,
  replenishmentRequests,
  saleAllocations,
  saleLines,
  sales,
  sites,
  stockAnomalies,
  stockBalances,
  stockCountLines,
  stockCounts,
  stockMovements,
  stockTransferEvents,
  stockTransferLines,
  stockTransferCartonItems,
  stockTransfers,
  suppliers,
  users,
} from '../db/schema';
import { cartonStockSummary } from '../services/carton-stock.service';
import type {
  Site,
  AllocationMethod,
  AppNotification,
  AuditLog,
  CashSession,
  ErpDatabaseState,
  Expense,
  InventoryLot,
  Message,
  SupplierArrival,
  Promotion,
  RecurringExpenseTemplate,
  ReplenishmentRequest,
  Sale,
  StockAnomaly,
  StockCount,
  StockTransfer,
  User,
} from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';
import { listAuditLogs } from '../services/audit.service';
import { listMessagesForActor } from '../services/messaging.service';
import { listNotificationsForActor } from '../services/notification.service';

/**
 * Assemblage du DTO transmis au frontend.
 *
 * Règle : le périmètre est calculé CÔTÉ SERVEUR à partir du rôle et de
 * l'établissement de l'acteur. Le client ne reçoit jamais de données hors
 * périmètre (un vendeur ne voit ni l'autre boutique, ni les marges, ni les
 * charges). Aucun hash de mot de passe n'est exposé.
 */
export async function buildSnapshot(actor: Actor): Promise<ErpDatabaseState> {
  const db = await getDb();
  const isOwner = actor.role === 'OWNER';
  const isCentral = actor.role === 'CENTRAL_MANAGER';
  const isSeller = actor.role === 'SELLER';
  const sellerSiteId = actor.siteId;
  if (!actor.isActive || (isSeller && !sellerSiteId)) throw new Error('Session inactive ou boutique du vendeur non affectée.');

  const [organization] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, actor.organizationId))
    .limit(1);
  if (!organization) throw new Error('Organisation introuvable.');

  const siteRows = await db
    .select()
    .from(sites)
    .where(eq(sites.organizationId, actor.organizationId))
    .orderBy(asc(sites.type), asc(sites.code));

  const visibleSiteIds = isSeller ? (sellerSiteId ? [sellerSiteId] : []) : siteRows.map((site) => site.id);

  // Les noms d'utilisateurs sont nécessaires aux libellés ; les comptes complets
  // ne sont exposés qu'au propriétaire.
  const userRows = isOwner
    ? await db.select().from(users).where(eq(users.organizationId, actor.organizationId)).orderBy(asc(users.name))
    : await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.organizationId, actor.organizationId),
            isSeller
              ? sql`(${users.assignedSiteId} = ${sellerSiteId ?? ''} OR ${users.role} IN ('OWNER', 'CENTRAL_MANAGER'))`
              : sql`true`
          )
        )
        .orderBy(asc(users.name));

  const categoryRows = await db
    .select()
    .from(productCategories)
    .where(eq(productCategories.organizationId, actor.organizationId))
    .orderBy(asc(productCategories.displayOrder), asc(productCategories.name));

  const productRows = await db
    .select()
    .from(products)
    .where(eq(products.organizationId, actor.organizationId))
    .orderBy(asc(products.name));
  const productIds = productRows.map((product) => product.id);

  const packagingRows = productIds.length
    ? await db
        .select()
        .from(productPackagingVersions)
        .where(inArray(productPackagingVersions.productId, productIds))
        .orderBy(asc(productPackagingVersions.effectiveFrom))
    : [];

  const priceRows = productIds.length
    ? await db
        .select()
        .from(productPriceVersions)
        .where(inArray(productPriceVersions.productId, productIds))
        .orderBy(asc(productPriceVersions.effectiveFrom))
    : [];

  // Formats de cartons (Phase 1) : le vendeur ne voit que les formats actifs
  // (ceux qu'il pourra vendre) ; le propriétaire et le central voient tout.
  const variantRows = await db
    .select()
    .from(productPackagingVariants)
    .where(
      and(
        eq(productPackagingVariants.organizationId, actor.organizationId),
        isSeller ? eq(productPackagingVariants.isActive, true) : sql`true`
      )
    )
    .orderBy(asc(productPackagingVariants.productId), asc(productPackagingVariants.label));
  const variantIds = variantRows.map((variant) => variant.id);

  const cartonPriceRows = variantIds.length
    ? await db
        .select()
        .from(productPackagingPriceVersions)
        .where(inArray(productPackagingPriceVersions.packagingVariantId, variantIds))
        .orderBy(asc(productPackagingPriceVersions.effectiveFrom))
    : [];

  // Tarifs/kg versionnés : source commerciale du nouveau modèle physique.
  const kgPriceRows = await db
    .select()
    .from(productKgPriceVersions)
    .where(eq(productKgPriceVersions.organizationId, actor.organizationId))
    .orderBy(asc(productKgPriceVersions.productId), desc(productKgPriceVersions.effectiveFrom));

  // Cartons physiques : le vendeur ne voit que ceux de son établissement.
  const cartonRows = await db
    .select()
    .from(inventoryCartons)
    .where(
      and(
        eq(inventoryCartons.organizationId, actor.organizationId),
        isSeller ? eq(inventoryCartons.currentSiteId, sellerSiteId ?? '') : sql`true`
      )
    )
    .orderBy(asc(inventoryCartons.productId), asc(inventoryCartons.receivedAt));

  const physicalEventRows = isSeller ? [] : await db.select().from(cartonInventoryEvents).where(and(
    eq(cartonInventoryEvents.organizationId, actor.organizationId), isOwner ? sql`true` : eq(cartonInventoryEvents.siteId, actor.siteId ?? '00000000-0000-0000-0000-000000000000')
  )).orderBy(desc(cartonInventoryEvents.createdAt)).limit(500);

  const cartonStockRows = await cartonStockSummary(db, {
    organizationId: actor.organizationId,
    ...(isSeller ? { siteId: sellerSiteId ?? '00000000-0000-0000-0000-000000000000' } : {}),
  });

  const thresholdRows = await db
    .select()
    .from(productStockThresholds)
    .where(eq(productStockThresholds.organizationId, actor.organizationId));

  const balanceRows = await db
    .select()
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.organizationId, actor.organizationId),
        isSeller ? eq(stockBalances.siteId, sellerSiteId ?? '') : sql`true`
      )
    );

  const lotRows = await db
    .select()
    .from(inventoryLots)
    .where(
      and(
        eq(inventoryLots.organizationId, actor.organizationId),
        isSeller ? eq(inventoryLots.siteId, sellerSiteId ?? '') : sql`true`
      )
    )
    .orderBy(desc(inventoryLots.receivedAt));

  const movementRows = await db
    .select()
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.organizationId, actor.organizationId),
        isSeller
          ? sql`(${stockMovements.sourceSiteId} = ${sellerSiteId ?? ''} OR ${stockMovements.destinationSiteId} = ${sellerSiteId ?? ''})`
          : sql`true`
      )
    )
    .orderBy(desc(stockMovements.createdAt))
    .limit(500);

  // ─── Réceptions et arrivages (propriétaire + entrepôt) ─────────────────────
  const receiptRows = isSeller
    ? []
    : await db
        .select()
        .from(supplierArrivals)
        .where(eq(supplierArrivals.organizationId, actor.organizationId))
        .orderBy(desc(supplierArrivals.receivedAt));
  const receiptIds = receiptRows.map((receipt) => receipt.id);
  const receiptLineRows = receiptIds.length
    ? await db.select().from(supplierArrivalLines).where(inArray(supplierArrivalLines.receiptId, receiptIds))
    : [];

  const supplierRows = isSeller
    ? []
    : await db.select().from(suppliers).where(eq(suppliers.organizationId, actor.organizationId)).orderBy(asc(suppliers.name));

  // Réceptions fournisseurs : jamais exposées au vendeur (coûts inclus).
  // Le responsable central voit les siennes (quantités + coûts qu'il a saisis).
  const supplierReceiptRows = isSeller
    ? []
    : await db
        .select()
        .from(supplierReceipts)
        .where(and(eq(supplierReceipts.organizationId, actor.organizationId), isOwner ? sql`true` : eq(supplierReceipts.siteId, actor.siteId ?? '00000000-0000-0000-0000-000000000000')))
        .orderBy(desc(supplierReceipts.receivedAt))
        .limit(200);
  const supplierReceiptIds = supplierReceiptRows.map((receipt) => receipt.id);
  const supplierReceiptLineRows = supplierReceiptIds.length
    ? await db.select().from(supplierReceiptLines).where(inArray(supplierReceiptLines.receiptId, supplierReceiptIds))
    : [];

  const supplierReceiptCartonRows = supplierReceiptIds.length
    ? await db.select().from(supplierReceiptCartons).where(inArray(supplierReceiptCartons.receiptId, supplierReceiptIds))
    : [];

  // Documents numérisés des réceptions : mêmes règles que les réceptions
  // (propriétaire + central uniquement), métadonnées sans clé de stockage.
  const supplierDocumentRows = isSeller
    ? []
    : await db
        .select()
        .from(supplierDocuments)
        .where(
          isOwner
            ? eq(supplierDocuments.organizationId, actor.organizationId)
            : and(
                eq(supplierDocuments.organizationId, actor.organizationId),
                sql`${supplierDocuments.supplierReceiptId} IS NOT NULL`
              )
        )
        .orderBy(desc(supplierDocuments.createdAt))
        .limit(500);

  // ─── Comptabilité fournisseurs (Phase 6) : propriétaire uniquement ─────
  const supplierInvoiceRows = isOwner
    ? await db
        .select()
        .from(supplierInvoices)
        .where(eq(supplierInvoices.organizationId, actor.organizationId))
        .orderBy(desc(supplierInvoices.invoiceDate))
        .limit(200)
    : [];
  const supplierInvoiceIds = supplierInvoiceRows.map((invoice) => invoice.id);
  const supplierInvoiceLineRows = supplierInvoiceIds.length
    ? await db.select().from(supplierInvoiceLines).where(inArray(supplierInvoiceLines.invoiceId, supplierInvoiceIds))
    : [];
  const supplierInvoiceAllocationRows = supplierInvoiceIds.length
    ? await db
        .select()
        .from(supplierInvoiceReceiptAllocations)
        .where(inArray(supplierInvoiceReceiptAllocations.invoiceId, supplierInvoiceIds))
    : [];
  const supplierPaymentRows = isOwner
    ? await db
        .select()
        .from(supplierPayments)
        .where(eq(supplierPayments.organizationId, actor.organizationId))
        .orderBy(desc(supplierPayments.paidAt))
        .limit(200)
    : [];
  const supplierPaymentIds = supplierPaymentRows.map((payment) => payment.id);
  const supplierPaymentAllocationRows = supplierPaymentIds.length
    ? await db.select().from(supplierPaymentAllocations).where(inArray(supplierPaymentAllocations.paymentId, supplierPaymentIds))
    : [];
  const paidByInvoice = new Map<string, number>();
  if (isOwner) {
    // Agrégat indépendant de la limite d'affichage des paiements.
    const paidRows = await db
      .select({
        invoiceId: supplierPaymentAllocations.invoiceId,
        total: sql<number>`coalesce(sum(${supplierPaymentAllocations.amountFcfa}), 0)`,
      })
      .from(supplierPaymentAllocations)
      .innerJoin(supplierPayments, eq(supplierPaymentAllocations.paymentId, supplierPayments.id))
      .where(and(eq(supplierPayments.organizationId, actor.organizationId), eq(supplierPayments.status, 'RECORDED')))
      .groupBy(supplierPaymentAllocations.invoiceId);
    for (const row of paidRows) paidByInvoice.set(row.invoiceId, Number(row.total ?? 0));
  }
  const supplierAccountEntryRows = isOwner
    ? await db
        .select()
        .from(supplierAccountEntries)
        .where(eq(supplierAccountEntries.organizationId, actor.organizationId))
        .orderBy(desc(supplierAccountEntries.createdAt))
        .limit(500)
    : [];
  const supplierBalanceRows = isOwner
    ? await db
        .select({
          supplierId: supplierAccountEntries.supplierId,
          balance: sql<number>`coalesce(sum(${supplierAccountEntries.amountFcfa}), 0)`,
        })
        .from(supplierAccountEntries)
        .where(eq(supplierAccountEntries.organizationId, actor.organizationId))
        .groupBy(supplierAccountEntries.supplierId)
    : [];

  // ─── Costing & analytique achats (Phase 7) : propriétaire uniquement ────
  const receiptCostComponentRows = isOwner
    ? await db
        .select()
        .from(supplierReceiptCostComponents)
        .where(eq(supplierReceiptCostComponents.organizationId, actor.organizationId))
        .orderBy(desc(supplierReceiptCostComponents.createdAt))
        .limit(500)
    : [];
  const receiptLandedCostRows: Array<{
    receiptId: string;
    purchaseFcfa: number;
    capitalizedFcfa: number;
    expensedFcfa: number;
    landedFcfa: number;
  }> = [];
  if (isOwner && supplierReceiptIds.length > 0) {
    const purchaseRows = await db
      .select({
        receiptId: supplierReceiptLines.receiptId,
        total: sql<number>`coalesce(sum(${supplierReceiptLines.qtyCartons} * ${supplierReceiptLines.unitCostFcfa}), 0)`,
      })
      .from(supplierReceiptLines)
      .where(inArray(supplierReceiptLines.receiptId, supplierReceiptIds))
      .groupBy(supplierReceiptLines.receiptId);
    const costRows = await db
      .select({
        receiptId: supplierReceiptCostComponents.receiptId,
        treatment: supplierReceiptCostComponents.treatment,
        total: sql<number>`coalesce(sum(${supplierReceiptCostComponents.amountFcfa}), 0)`,
      })
      .from(supplierReceiptCostComponents)
      .where(eq(supplierReceiptCostComponents.organizationId, actor.organizationId))
      .groupBy(supplierReceiptCostComponents.receiptId, supplierReceiptCostComponents.treatment);
    for (const receiptId of supplierReceiptIds) {
      const purchaseFcfa = Number(purchaseRows.find((row) => row.receiptId === receiptId)?.total ?? 0);
      let capitalizedFcfa = 0;
      let expensedFcfa = 0;
      for (const row of costRows.filter((entry) => entry.receiptId === receiptId)) {
        if (row.treatment === 'CAPITALIZE') capitalizedFcfa = Number(row.total ?? 0);
        if (row.treatment === 'EXPENSE') expensedFcfa = Number(row.total ?? 0);
      }
      receiptLandedCostRows.push({
        receiptId,
        purchaseFcfa,
        capitalizedFcfa,
        expensedFcfa,
        landedFcfa: purchaseFcfa + capitalizedFcfa,
      });
    }
  }
  const stockValuationRows = isOwner
    ? await db
        .select({
          packagingVariantId: inventoryLots.packagingVariantId,
          productId: inventoryLots.productId,
          availableQty: sql<number>`coalesce(sum(${inventoryLots.availableQty}), 0)`,
          valueFcfa: sql<number>`coalesce(sum(${inventoryLots.availableQty} * ${inventoryLots.unitCost}), 0)`,
        })
        .from(inventoryLots)
        .where(eq(inventoryLots.organizationId, actor.organizationId))
        .groupBy(inventoryLots.packagingVariantId, inventoryLots.productId)
    : [];
  const cartonMarginRows = isOwner
    ? await db
        .select({
          packagingVariantId: saleLines.packagingVariantId,
          qty: sql<number>`coalesce(sum(${saleLines.qty}), 0)`,
          revenueFcfa: sql<number>`coalesce(sum(${saleLines.lineTotal}), 0)`,
          cogsFcfa: sql<number>`coalesce(sum(${saleLines.cogs}), 0)`,
        })
        .from(saleLines)
        .innerJoin(sales, eq(saleLines.saleId, sales.id))
        .where(
          and(
            eq(sales.organizationId, actor.organizationId),
            eq(sales.status, 'COMPLETED'),
            eq(saleLines.unit, 'CARTON'),
            sql`${saleLines.packagingVariantId} IS NOT NULL`
          )
        )
        .groupBy(saleLines.packagingVariantId)
    : [];

  // ─── Points journaliers et anomalies ───────────────────────────────────────
  const countRows = isSeller
    ? []
    : await db
        .select()
        .from(stockCounts)
        .where(eq(stockCounts.organizationId, actor.organizationId))
        .orderBy(desc(stockCounts.countedAt))
        .limit(200);
  const countIds = countRows.map((count) => count.id);
  const countLineRows = countIds.length
    ? await db.select().from(stockCountLines).where(inArray(stockCountLines.countId, countIds))
    : [];

  const anomalyRows = isSeller
    ? []
    : await db
        .select()
        .from(stockAnomalies)
        .where(eq(stockAnomalies.organizationId, actor.organizationId))
        .orderBy(desc(stockAnomalies.createdAt))
        .limit(200);

  // ─── Réapprovisionnements ─────────────────────────────────────────────────
  const alertConditions = [
    eq(replenishmentAlerts.organizationId, actor.organizationId),
    ...(isSeller && sellerSiteId ? [eq(replenishmentAlerts.siteId, sellerSiteId)] : []),
  ];
  const alertRows = await db
    .select()
    .from(replenishmentAlerts)
    .where(and(...alertConditions))
    .orderBy(desc(replenishmentAlerts.createdAt))
    .limit(200);

  const requestRows = await db
    .select()
    .from(replenishmentRequests)
    .where(
      and(
        eq(replenishmentRequests.organizationId, actor.organizationId),
        isSeller && sellerSiteId ? eq(replenishmentRequests.targetSiteId, sellerSiteId) : sql`true`
      )
    )
    .orderBy(desc(replenishmentRequests.createdAt))
    .limit(200);
  const requestIds = requestRows.map((request) => request.id);
  const requestEventRows = requestIds.length
    ? await db
        .select()
        .from(replenishmentEvents)
        .where(inArray(replenishmentEvents.requestId, requestIds))
        .orderBy(asc(replenishmentEvents.createdAt))
    : [];

  // ─── Transferts ───────────────────────────────────────────────────────────
  const transferRows = await db
    .select()
    .from(stockTransfers)
    .where(
      and(
        eq(stockTransfers.organizationId, actor.organizationId),
        isSeller && sellerSiteId ? eq(stockTransfers.destinationSiteId, sellerSiteId) : sql`true`
      )
    )
    .orderBy(desc(stockTransfers.createdAt))
    .limit(200);
  const transferIds = transferRows.map((transfer) => transfer.id);
  const transferLineRows = transferIds.length
    ? await db.select().from(stockTransferLines).where(inArray(stockTransferLines.transferId, transferIds))
    : [];
  const transferCartonRows = transferIds.length
    ? await db.select().from(stockTransferCartonItems).where(inArray(stockTransferCartonItems.transferId, transferIds)) : [];
  const transferEventRows = transferIds.length
    ? await db
        .select()
        .from(stockTransferEvents)
        .where(inArray(stockTransferEvents.transferId, transferIds))
        .orderBy(asc(stockTransferEvents.createdAt))
    : [];

  // ─── Promotions ───────────────────────────────────────────────────────────
  const promotionRows = await db
    .select()
    .from(promotions)
    .where(eq(promotions.organizationId, actor.organizationId))
    .orderBy(desc(promotions.createdAt));
  const promotionIds = promotionRows.map((promotion) => promotion.id);
  const promotionTargetRows = promotionIds.length
    ? await db.select().from(promotionTargets).where(inArray(promotionTargets.promotionId, promotionIds))
    : [];
  const promotionQuotaRows = promotionIds.length
    ? await db
        .select()
        .from(promotionQuotaAllocations)
        .where(inArray(promotionQuotaAllocations.promotionId, promotionIds))
    : [];

  // ─── Ventes et caisses ────────────────────────────────────────────────────
  // Le responsable central n'accède pas aux données financières sensibles.
  const canSeeSales = isOwner || isSeller;
  const saleConditions = [
    eq(sales.organizationId, actor.organizationId),
    ...(isSeller && sellerSiteId ? [eq(sales.siteId, sellerSiteId)] : []),
  ];
  const saleRows = canSeeSales
    ? await db.select().from(sales).where(and(...saleConditions)).orderBy(desc(sales.createdAt)).limit(500)
    : [];
  const saleIds = saleRows.map((sale) => sale.id);
  const saleLineRows = saleIds.length
    ? await db.select().from(saleLines).where(inArray(saleLines.saleId, saleIds))
    : [];
  const saleLineIds = saleLineRows.map((line) => line.id);
  const allocationRows = saleLineIds.length
    ? await db.select().from(saleAllocations).where(inArray(saleAllocations.saleLineId, saleLineIds))
    : [];

  const cashConditions = [
    eq(cashSessions.organizationId, actor.organizationId),
    ...(isSeller && sellerSiteId ? [eq(cashSessions.siteId, sellerSiteId)] : []),
  ];
  const cashSessionRows = isOwner || isSeller
    ? await db.select().from(cashSessions).where(and(...cashConditions)).orderBy(desc(cashSessions.openedAt)).limit(200)
    : [];
  const cashSessionIds = cashSessionRows.map((session) => session.id);
  const cashMovementRows = cashSessionIds.length
    ? await db
        .select()
        .from(cashMovements)
        .where(inArray(cashMovements.sessionId, cashSessionIds))
        .orderBy(asc(cashMovements.createdAt))
    : [];

  // ─── Charges (propriétaire uniquement) ────────────────────────────────────
  const expenseCategoryRows = isOwner
    ? await db
        .select()
        .from(expenseCategories)
        .where(eq(expenseCategories.organizationId, actor.organizationId))
        .orderBy(asc(expenseCategories.name))
    : [];
  const expenseRows = isOwner
    ? await db
        .select()
        .from(expenses)
        .where(eq(expenses.organizationId, actor.organizationId))
        .orderBy(desc(expenses.date))
        .limit(300)
    : [];
  const expenseIds = expenseRows.map((expense) => expense.id);
  const expenseAllocationRows = expenseIds.length
    ? await db.select().from(expenseAllocations).where(inArray(expenseAllocations.expenseId, expenseIds))
    : [];
  const recurringRows = isOwner
    ? await db
        .select()
        .from(recurringExpenseTemplates)
        .where(eq(recurringExpenseTemplates.organizationId, actor.organizationId))
        .orderBy(asc(recurringExpenseTemplates.nextDueDate))
    : [];

  // ─── Communication ────────────────────────────────────────────────────────
  const [messages, notifications, audit] = await Promise.all([
    listMessagesForActor(actor),
    listNotificationsForActor(actor),
    isOwner ? listAuditLogs(actor.organizationId, 200) : Promise.resolve<AuditLog[]>([]),
  ]);

  const userNameById = new Map(userRows.map((user) => [user.id, user.name]));

  const mappedUsers: User[] = userRows.map((user) => ({
    id: user.id,
    organizationId: user.organizationId,
    name: user.name,
    email: user.email,
    role: user.role,
    assignedSiteId: user.assignedSiteId,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
  }));

  const mappedLots: InventoryLot[] = lotRows.map((lot) => ({
    id: lot.id,
    lotCode: lot.lotCode,
    productId: lot.productId,
    siteId: lot.siteId,
    packagingVariantId: lot.packagingVariantId,
    supplierReceiptId: lot.supplierReceiptId,
    supplierReceiptLineId: lot.supplierReceiptLineId,
    receiptId: lot.receiptId ?? '',
    receivedAt: lot.receivedAt.toISOString(),
    expiryDate: lot.expiryDate ? lot.expiryDate.toISOString() : null,
    unit: lot.unit,
    receivedQty: lot.receivedQty,
    availableQty: lot.availableQty,
    totalWeightGrams: lot.totalWeightGrams,
    // Le coût d'achat ne transite jamais dans le DTO d'un vendeur.
    unitCostFcfa: isSeller ? 0 : lot.unitCost,
    status: lot.status,
  }));

  const mappedReceipts: SupplierArrival[] = receiptRows.map((receipt) => ({
    id: receipt.id,
    reference: receipt.reference,
    supplierName: receipt.supplierName,
    origin: receipt.origin,
    receivedAt: receipt.receivedAt.toISOString(),
    siteId: receipt.siteId,
    notes: receipt.notes,
    createdBy: receipt.createdBy ?? '',
    createdAt: receipt.createdAt.toISOString(),
    lines: receiptLineRows
      .filter((line) => line.receiptId === receipt.id)
      .map((line) => ({
        id: line.id,
        receiptId: line.receiptId,
        productId: line.productId,
        packagingVariantId: line.packagingVariantId,
        cartonsReceived: line.cartonsReceived,
        packagingVersionId: line.packagingVersionId,
        piecesPerCartonSnapshot: line.piecesPerCartonSnapshot,
        theoreticalQty: line.theoreticalQty,
        actualQty: line.actualQty,
        discrepancyQty: line.discrepancyQty,
        measuredWeightGrams: line.measuredWeightGrams,
        unitCostFcfa: line.unitCost,
        lotId: line.lotId ?? '',
        expiryDate: line.expiryDate ? line.expiryDate.toISOString() : null,
      })),
  }));

  const mappedCounts: StockCount[] = countRows.map((count) => ({
    id: count.id,
    siteId: count.siteId,
    countedAt: count.countedAt.toISOString(),
    createdBy: count.createdBy ?? '',
    status: count.status,
    lines: countLineRows
      .filter((line) => line.countId === count.id)
      .map((line) => ({
        id: line.id,
        productId: line.productId,
        packagingVariantId: line.packagingVariantId,
        theoreticalQty: line.theoreticalQty,
        physicalQty: line.physicalQty,
        discrepancyQty: line.discrepancyQty,
        comment: line.comment,
      })),
  }));

  const mappedAnomalies: StockAnomaly[] = anomalyRows.map((anomaly) => ({
    id: anomaly.id,
    siteId: anomaly.siteId,
    productId: anomaly.productId,
    packagingVariantId: anomaly.packagingVariantId,
    sourceType: anomaly.sourceType,
    sourceRef: anomaly.sourceRef,
    theoreticalQty: anomaly.theoreticalQty,
    observedQty: anomaly.observedQty,
    discrepancyQty: anomaly.discrepancyQty,
    unit: anomaly.unit,
    explanation: anomaly.explanation,
    status: anomaly.status,
    resolutionNote: anomaly.resolutionNote,
    createdBy: anomaly.createdBy ?? '',
    createdAt: anomaly.createdAt.toISOString(),
    resolvedBy: anomaly.resolvedBy,
    resolvedAt: anomaly.resolvedAt ? anomaly.resolvedAt.toISOString() : null,
  }));

  const mappedRequests: ReplenishmentRequest[] = requestRows.map((request) => ({
    sourceSiteId: request.sourceSiteId,
    id: request.id,
    reference: request.reference,
    targetSiteId: request.targetSiteId,
    productId: request.productId,
    packagingVariantId: request.packagingVariantId,
    unit: request.unit,
    alertId: request.alertId,
    proposedQty: request.proposedQty,
    approvedQty: request.approvedQty,
    status: request.status,
    reason: request.reason,
    centralNote: request.centralNote,
    ownerNote: request.ownerNote,
    proposedBy: request.proposedBy,
    proposedAt: request.proposedAt.toISOString(),
    decidedBy: request.decidedBy,
    decidedAt: request.decidedAt ? request.decidedAt.toISOString() : null,
    transferId: transferRows.find((transfer) => transfer.replenishmentRequestId === request.id)?.id ?? null,
    events: requestEventRows
      .filter((event) => event.requestId === request.id)
      .map((event) => ({
        id: event.id,
        timestamp: event.createdAt.toISOString(),
        actorId: event.actorId ?? '',
        actorName: event.actorName || userNameById.get(event.actorId ?? '') || 'Système',
        action: event.action,
        note: event.note,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
      })),
  }));

  const mappedTransfers: StockTransfer[] = transferRows.map((transfer) => ({
    reservedCartons: transferCartonRows.filter(i=>i.transferId===transfer.id).map(i=>({cartonId:i.inventoryCartonId,reference:i.cartonReferenceSnapshot,weightGrams:i.netWeightGramsSnapshot,status:i.reservationStatus,reservedAt:i.reservedAt?.toISOString() ?? null,releasedAt:i.releasedAt?.toISOString() ?? null,dispatchedAt:i.dispatchedAt?.toISOString() ?? null})),
    id: transfer.id,
    reference: transfer.reference,
    replenishmentRequestId: transfer.replenishmentRequestId,
    sourceSiteId: transfer.sourceSiteId,
    destinationSiteId: transfer.destinationSiteId,
    productId: transfer.productId,
    packagingVariantId: transfer.packagingVariantId,
    unit: transfer.unit,
    approvedQty: transfer.approvedQty,
    dispatchedQty: transfer.dispatchedQty,
    receivedQty: transfer.receivedQty,
    discrepancyQty: transfer.discrepancyQty,
    status: transfer.status,
    lotAllocations: transferLineRows
      .filter((line) => line.transferId === transfer.id)
      .map((line) => ({
        packagingVariantId: line.packagingVariantId,
        lotId: line.lotId,
        lotCode: line.lotCode,
        qty: line.dispatchedQty,
        unitCostFcfa: isSeller ? 0 : line.unitCost,
      })),
    dispatchedBy: transfer.dispatchedBy,
    dispatchedAt: transfer.dispatchedAt ? transfer.dispatchedAt.toISOString() : null,
    receivedBy: transfer.receivedBy,
    receivedAt: transfer.receivedAt ? transfer.receivedAt.toISOString() : null,
    receiptNote: transfer.receiptNote,
    createdAt: transfer.createdAt.toISOString(),
  }));

  const visiblePromotions = isSeller
    ? promotionRows.filter((promotion) =>
        promotionTargetRows.some(
          (target) => target.promotionId === promotion.id && target.kind === 'SITE' && target.siteId === sellerSiteId
        )
      )
    : promotionRows;

  const mappedPromotions: Promotion[] = visiblePromotions.map((promotion) => {
    const targets = promotionTargetRows.filter((target) => target.promotionId === promotion.id);
    return {
      id: promotion.id,
      name: promotion.name,
      description: promotion.description,
      discountType: promotion.discountType,
      discountValue: promotion.discountValue,
      targetScope: promotion.targetScope === 'CATEGORY' ? 'CATEGORY' : 'PRODUCTS',
      targetProductIds: targets.filter((target) => target.kind === 'PRODUCT').map((target) => target.productId ?? ''),
      targetCategoryId: targets.find((target) => target.kind === 'CATEGORY')?.categoryId ?? null,
      targetSiteIds: targets.filter((target) => target.kind === 'SITE').map((target) => target.siteId ?? ''),
      startsAt: promotion.startsAt.toISOString(),
      endsAt: promotion.endsAt ? promotion.endsAt.toISOString() : null,
      includeFutureRestocks: promotion.includeFutureRestocks,
      status: promotion.status,
      allocations: promotionQuotaRows
        .filter((quota) => quota.promotionId === promotion.id)
        .filter((quota) => !isSeller || quota.siteId === sellerSiteId)
        .map((quota) => ({
          productId: quota.productId,
          siteId: quota.siteId,
          unit: quota.unit,
          initialQuota: quota.initialQuota,
          consumedQuota: quota.consumedQuota,
          remainingQuota: quota.remainingQuota,
        })),
      createdBy: promotion.createdBy ?? '',
      createdAt: promotion.createdAt.toISOString(),
    };
  });

  const mappedSales: Sale[] = saleRows.map((sale) => {
    const lines = saleLineRows.filter((line) => line.saleId === sale.id);
    return {
      id: sale.id,
      reference: sale.reference,
      siteId: sale.siteId,
      sellerId: sale.sellerId,
      cashSessionId: sale.cashSessionId,
      paymentMethod: sale.paymentMethod,
      subtotalNormalFcfa: sale.subtotalNormal,
      discountTotalFcfa: sale.discountTotal,
      netTotalFcfa: sale.netTotal,
      totalCogsFcfa: sale.totalCogs,
      status: sale.status,
      refundReason: sale.refundReason,
      refundedAt: sale.refundedAt ? sale.refundedAt.toISOString() : null,
      idempotencyKey: sale.idempotencyKey,
      createdAt: sale.createdAt.toISOString(),
      lines: lines.map((line) => ({
        id: line.id,
        productId: line.productId,
        productNameSnapshot: line.productNameSnapshot,
        packagingVariantId: line.packagingVariantId,
        packagingSkuSnapshot: line.packagingSkuSnapshot,
        packagingLabelSnapshot: line.packagingLabelSnapshot,
        netWeightGramsSnapshot: line.netWeightGramsSnapshot,
        packagingPriceVersionId: line.packagingPriceVersionId,
        unit: line.unit,
        qty: line.qty,
        normalUnitPriceFcfa: line.normalUnitPrice,
        promotionId: line.promotionId,
        promotionNameSnapshot: line.promotionNameSnapshot,
        discountPerUnitFcfa: line.discountPerUnit,
        finalUnitPriceFcfa: line.finalUnitPrice,
        lineTotalNormalFcfa: line.lineTotalNormal,
        lineDiscountTotalFcfa: line.lineDiscountTotal,
        lineTotalFcfa: line.lineTotal,
        cogsFcfa: line.cogs,
        lotAllocations: allocationRows
          .filter((allocation) => allocation.saleLineId === line.id)
          .map((allocation) => ({
            lotId: allocation.lotId,
            lotCode: allocation.lotCode,
            qty: allocation.qty,
            unitCostFcfa: isSeller ? 0 : allocation.unitCost,
          })),
      })),
    };
  });

  const mappedCashSessions: CashSession[] = cashSessionRows.map((session) => ({
    id: session.id,
    siteId: session.siteId,
    sellerId: session.sellerId,
    status: session.status,
    openingFloatFcfa: session.openingFloat,
    expectedCashFcfa: session.expectedCash,
    mobileMoneyTotalFcfa: session.mobileMoneyTotal,
    countedCashFcfa: session.countedCash,
    discrepancyFcfa: session.discrepancy,
    openingNote: session.openingNote,
    closingNote: session.closingNote,
    openedAt: session.openedAt.toISOString(),
    closedAt: session.closedAt ? session.closedAt.toISOString() : null,
    movements: cashMovementRows
      .filter((movement) => movement.sessionId === session.id)
      .map((movement) => ({
        id: movement.id,
        sessionId: movement.sessionId,
        type: movement.type,
        amountFcfa: movement.amount,
        reference: movement.reference,
        note: movement.note,
        createdBy: movement.createdBy ?? '',
        createdAt: movement.createdAt.toISOString(),
      })),
  }));

  const mappedExpenses: Expense[] = expenseRows.map((expense) => ({
    id: expense.id,
    title: expense.title,
    categoryId: expense.categoryId,
    siteScope: expense.siteScope,
    amountFcfa: expense.amount,
    date: expense.date.toISOString(),
    paymentMethod: expense.paymentMethod,
    reference: expense.reference,
    notes: expense.notes,
    status: expense.status,
    allocationMethod: expense.allocationMethod as AllocationMethod,
    allocations: expenseAllocationRows
      .filter((allocation) => allocation.expenseId === expense.id)
      .map((allocation) => ({
        siteId: allocation.siteId,
        amountFcfa: allocation.amount,
        percentage: allocation.percentage,
      })),
    recurringTemplateId: expense.recurringTemplateId,
    createdBy: expense.createdBy ?? '',
    createdAt: expense.createdAt.toISOString(),
  }));

  const mappedRecurring: RecurringExpenseTemplate[] = recurringRows.map((template) => ({
    id: template.id,
    title: template.title,
    categoryId: template.categoryId,
    siteScope: template.siteScope,
    plannedAmountFcfa: template.plannedAmount,
    recurrence: template.recurrence as RecurringExpenseTemplate['recurrence'],
    nextDueDate: template.nextDueDate.toISOString(),
    lastPaidDate: template.lastPaidDate ? template.lastPaidDate.toISOString() : null,
    // Un cycle déjà réglé dont l'échéance est atteinte redevient exigible :
    // le statut affiché ne ment jamais sur ce qui reste à payer.
    status:
      template.status === 'PAID' && template.nextDueDate.getTime() <= Date.now()
        ? ('DUE' as RecurringExpenseTemplate['status'])
        : template.status,
    allocationMethod: template.allocationMethod as AllocationMethod,
  }));

  return {
    version: 1,
    organization: {
      id: organization.id,
      name: organization.name,
      country: organization.country,
      city: organization.city,
      currency: 'FCFA',
      legalName: organization.legalName,
      taxId: organization.taxId,
      tradeRegister: organization.tradeRegister,
      phone: organization.phone,
      address: organization.address,
      vatRatePercent: organization.vatRatePercent,
      receiptFooter: organization.receiptFooter,
      cartonSalesActivatedAt: organization.cartonSalesActivatedAt
        ? organization.cartonSalesActivatedAt.toISOString()
        : null,
    },
    sites: siteRows
      .filter((site) => !isSeller || site.id === sellerSiteId || site.type === 'CENTRAL_WAREHOUSE')
      .map((site) => ({
        id: site.id,
        organizationId: site.organizationId,
        code: site.code as Site['code'],
        name: site.name,
        type: site.type,
        location: site.location,
        isActive: site.isActive,
        cartonSalesActivatedAt: site.cartonSalesActivatedAt
          ? site.cartonSalesActivatedAt.toISOString()
          : null,
      })),
    users: mappedUsers,
    categories: categoryRows.map((category) => ({
      id: category.id,
      organizationId: category.organizationId,
      name: category.name,
      description: category.description,
      displayOrder: category.displayOrder,
      isActive: category.isActive,
      createdBy: category.createdBy ?? '',
      createdAt: category.createdAt.toISOString(),
    })),
    products: productRows.map((product) => ({
      id: product.id,
      organizationId: product.organizationId,
      categoryId: product.categoryId,
      sku: product.sku,
      name: product.name,
      description: product.description,
      // Unité canonique historique du produit (les cartons sont des variantes).
      stockUnit: product.stockUnit,
      referenceWeightGramsPerPiece: product.referenceWeightGramsPerPiece,
      imageUrl: product.imageUrl ?? undefined,
      isActive: product.isActive,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
    })),
    packagingVersions: packagingRows.map((version) => ({
      id: version.id,
      productId: version.productId,
      piecesPerCarton: version.piecesPerCarton,
      effectiveFrom: version.effectiveFrom.toISOString(),
      effectiveTo: version.effectiveTo ? version.effectiveTo.toISOString() : null,
      createdBy: version.createdBy ?? '',
      createdAt: version.createdAt.toISOString(),
    })),
    priceVersions: priceRows.map((version) => ({
      id: version.id,
      productId: version.productId,
      unit: version.unit,
      priceAmountFcfa: version.priceAmount,
      reason: version.reason,
      effectiveFrom: version.effectiveFrom.toISOString(),
      effectiveTo: version.effectiveTo ? version.effectiveTo.toISOString() : null,
      createdBy: version.createdBy ?? '',
      createdAt: version.createdAt.toISOString(),
    })),
    packagingVariants: variantRows.map((variant) => ({
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      label: variant.label,
      netWeightGrams: variant.netWeightGrams,
      piecesCount: variant.piecesCount,
      description: variant.description,
      isActive: variant.isActive,
      createdBy: variant.createdBy ?? '',
      createdAt: variant.createdAt.toISOString(),
      updatedAt: variant.updatedAt.toISOString(),
    })),
    cartonPriceVersions: cartonPriceRows.map((version) => ({
      id: version.id,
      packagingVariantId: version.packagingVariantId,
      priceAmountFcfa: version.priceAmount,
      currency: version.currency,
      reason: version.reason,
      effectiveFrom: version.effectiveFrom.toISOString(),
      effectiveTo: version.effectiveTo ? version.effectiveTo.toISOString() : null,
      createdBy: version.createdBy ?? '',
      createdAt: version.createdAt.toISOString(),
    })),
    kgPriceVersions: kgPriceRows.map((version) => ({
      id: version.id,
      productId: version.productId,
      pricePerKgFcfa: version.pricePerKgFcfa,
      currency: version.currency,
      reason: version.reason,
      effectiveFrom: version.effectiveFrom.toISOString(),
      effectiveTo: version.effectiveTo ? version.effectiveTo.toISOString() : null,
      createdBy: version.createdBy ?? null,
      createdAt: version.createdAt.toISOString(),
    })),
    inventoryCartons: cartonRows.map((carton) => ({
      id: carton.id,
      organizationId: carton.organizationId,
      productId: carton.productId,
      packagingVariantId: carton.packagingVariantId,
      cartonReference: carton.cartonReference,
      supplierReceiptId: carton.supplierReceiptId,
      inventoryLotId: carton.inventoryLotId,
      netWeightGrams: carton.netWeightGrams,
      weightSource: carton.weightSource,
      weightVerifiedAt: carton.weightVerifiedAt?.toISOString() ?? null,
      weightVerifiedBy: carton.weightVerifiedBy,
      currentSiteId: carton.currentSiteId,
      status: carton.status,
      receivedAt: carton.receivedAt.toISOString(),
      soldAt: carton.soldAt ? carton.soldAt.toISOString() : null,
      saleId: carton.saleId,
      createdAt: carton.createdAt.toISOString(),
    })),
    cartonInventoryEvents: physicalEventRows.map(e => ({
      id:e.id, inventoryCartonId:e.inventoryCartonId, siteId:e.siteId, action:e.action,
      oldWeightGrams:e.oldWeightGrams, newWeightGrams:e.newWeightGrams, oldWeightSource:e.oldWeightSource, newWeightSource:e.newWeightSource,
      oldStatus:e.oldStatus, newStatus:e.newStatus, reason:e.reason, evidence:e.evidence, actorId:e.actorId, createdAt:e.createdAt.toISOString(),
    })),
    cartonStock: cartonStockRows,
    thresholds: thresholdRows.map((threshold) => ({
      id: threshold.id,
      productId: threshold.productId,
      siteId: threshold.siteId,
      packagingVariantId: threshold.packagingVariantId,
      minQty: threshold.minQty,
      updatedBy: threshold.updatedBy ?? '',
      updatedAt: threshold.updatedAt.toISOString(),
    })),
    suppliers: supplierRows.map((supplier) => ({
      id: supplier.id,
      name: supplier.name,
      code: supplier.code,
      origin: supplier.origin,
      contact: supplier.contact,
      phone: supplier.phone,
      email: supplier.email,
      address: supplier.address,
      taxId: supplier.taxId,
      tradeRegister: supplier.tradeRegister,
      paymentTerms: supplier.paymentTerms,
      notes: supplier.notes,
      isActive: supplier.isActive,
    })),
    supplierReceipts: supplierReceiptRows.map((receipt) => ({
      id: receipt.id,
      reference: receipt.reference,
      supplierId: receipt.supplierId,
      supplierNameSnapshot: receipt.supplierNameSnapshot,
      siteId: receipt.siteId,
      receivedAt: receipt.receivedAt.toISOString(),
      notes: receipt.notes,
      status: receipt.status,
      createdBy: receipt.createdBy ?? '',
      validatedBy: receipt.validatedBy,
      validatedAt: receipt.validatedAt ? receipt.validatedAt.toISOString() : null,
      validationNote: receipt.validationNote,
      lines: supplierReceiptLineRows
        .filter((line) => line.receiptId === receipt.id)
        .map((line) => ({
          id: line.id,
          productId: line.productId,
          packagingVariantId: line.packagingVariantId,
          cartons: supplierReceiptCartonRows.filter(c => c.lineId === line.id && c.receiptId === receipt.id).map(c => ({
            id: c.id, cartonReference: c.cartonReference, netWeightGrams: c.netWeightGrams, unitCostFcfa: c.unitCostFcfa, inventoryCartonId: c.inventoryCartonId,
          })),
          qtyCartons: line.qtyCartons,
          unitCostFcfa: line.unitCostFcfa,
          expiryDate: line.expiryDate ? line.expiryDate.toISOString() : null,
          lotId: line.lotId,
        })),
    })),
    supplierDocuments: supplierDocumentRows.map((doc) => ({
      id: doc.id,
      supplierId: doc.supplierId,
      supplierReceiptId: doc.supplierReceiptId,
      invoiceId: doc.invoiceId,
      paymentId: doc.paymentId,
      documentType: doc.documentType,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      sha256: doc.sha256,
      version: doc.version,
      notes: doc.notes,
      uploadedByName: doc.uploadedByName,
      voidedAt: doc.voidedAt ? doc.voidedAt.toISOString() : null,
      voidReason: doc.voidReason,
      createdAt: doc.createdAt.toISOString(),
    })),
    supplierInvoices: supplierInvoiceRows.map((invoice) => {
      const paidFcfa = paidByInvoice.get(invoice.id) ?? 0;
      return {
        id: invoice.id,
        supplierId: invoice.supplierId,
        reference: invoice.reference,
        invoiceDate: invoice.invoiceDate.toISOString(),
        dueDate: invoice.dueDate ? invoice.dueDate.toISOString() : null,
        status: invoice.status,
        netFcfa: invoice.netFcfa,
        taxFcfa: invoice.taxFcfa,
        totalFcfa: invoice.totalFcfa,
        paidFcfa,
        outstandingFcfa: invoice.totalFcfa - paidFcfa,
        notes: invoice.notes,
        validatedAt: invoice.validatedAt ? invoice.validatedAt.toISOString() : null,
        cancelledAt: invoice.cancelledAt ? invoice.cancelledAt.toISOString() : null,
        cancelReason: invoice.cancelReason,
        lines: supplierInvoiceLineRows
          .filter((line) => line.invoiceId === invoice.id)
          .map((line) => ({
            id: line.id,
            description: line.description,
            qty: line.qty,
            unitPriceFcfa: line.unitPriceFcfa,
            lineTotalFcfa: line.lineTotalFcfa,
          })),
        allocations: supplierInvoiceAllocationRows
          .filter((allocation) => allocation.invoiceId === invoice.id)
          .map((allocation) => ({ receiptId: allocation.receiptId, amountFcfa: allocation.amountFcfa })),
      };
    }),
    supplierPayments: supplierPaymentRows.map((payment) => ({
      id: payment.id,
      supplierId: payment.supplierId,
      amountFcfa: payment.amountFcfa,
      method: payment.method,
      paidAt: payment.paidAt.toISOString(),
      reference: payment.reference,
      notes: payment.notes,
      status: payment.status,
      cancelReason: payment.cancelReason,
      allocations: supplierPaymentAllocationRows
        .filter((allocation) => allocation.paymentId === payment.id)
        .map((allocation) => ({ invoiceId: allocation.invoiceId, amountFcfa: allocation.amountFcfa })),
    })),
    supplierAccountEntries: supplierAccountEntryRows.map((entry) => ({
      id: entry.id,
      supplierId: entry.supplierId,
      entryType: entry.entryType,
      amountFcfa: entry.amountFcfa,
      label: entry.label,
      invoiceId: entry.invoiceId,
      paymentId: entry.paymentId,
      createdAt: entry.createdAt.toISOString(),
    })),
    supplierBalances: supplierBalanceRows.map((row) => ({
      supplierId: row.supplierId,
      balanceFcfa: Number(row.balance ?? 0),
    })),
    receiptCostComponents: receiptCostComponentRows.map((component) => ({
      id: component.id,
      receiptId: component.receiptId,
      kind: component.kind,
      label: component.label,
      amountFcfa: component.amountFcfa,
      treatment: component.treatment,
      documentId: component.documentId,
      allocatedAt: component.allocatedAt ? component.allocatedAt.toISOString() : null,
      allocationMethod: component.allocationMethod,
      createdAt: component.createdAt.toISOString(),
    })),
    receiptLandedCosts: receiptLandedCostRows,
    stockValuation: stockValuationRows.map((row) => ({
      packagingVariantId: row.packagingVariantId,
      productId: row.productId,
      availableQty: Number(row.availableQty ?? 0),
      valueFcfa: Number(row.valueFcfa ?? 0),
    })),
    cartonMargins: cartonMarginRows
      .filter((row) => row.packagingVariantId !== null)
      .map((row) => ({
        packagingVariantId: row.packagingVariantId as string,
        qty: Number(row.qty ?? 0),
        revenueFcfa: Number(row.revenueFcfa ?? 0),
        cogsFcfa: Number(row.cogsFcfa ?? 0),
        marginFcfa: Number(row.revenueFcfa ?? 0) - Number(row.cogsFcfa ?? 0),
      })),
    supplierArrivals: mappedReceipts,
    lots: mappedLots,
    balances: balanceRows.map((balance) => ({
      siteId: balance.siteId,
      productId: balance.productId,
      packagingVariantId: balance.packagingVariantId,
      availableQty: balance.availableQty,
      inTransitQty: balance.inTransitQty,
      reservedQty: balance.reservedQty,
      availableWeightGrams: balance.availableWeightGrams,
      inTransitWeightGrams: balance.inTransitWeightGrams,
      reservedWeightGrams: balance.reservedWeightGrams,
      lastCountAt: balance.lastCountAt ? balance.lastCountAt.toISOString() : null,
      lastReceiptAt: balance.lastReceiptAt ? balance.lastReceiptAt.toISOString() : null,
      lastOutAt: balance.lastOutAt ? balance.lastOutAt.toISOString() : null,
    })),
    movements: movementRows.map((movement) => ({
      id: movement.id,
      productId: movement.productId,
      packagingVariantId: movement.packagingVariantId,
      lotId: movement.lotId,
      sourceSiteId: movement.sourceSiteId,
      destinationSiteId: movement.destinationSiteId,
      qty: movement.qty,
      unit: movement.unit,
      type: movement.type,
      businessRef: movement.businessRef,
      note: movement.note,
      createdBy: movement.createdBy ?? '',
      createdAt: movement.createdAt.toISOString(),
    })),
    stockCounts: mappedCounts,
    anomalies: mappedAnomalies,
    alerts: alertRows.map((alert) => ({
      id: alert.id,
      siteId: alert.siteId,
      productId: alert.productId,
      packagingVariantId: alert.packagingVariantId,
      triggerType: alert.triggerType,
      urgency: alert.urgency === 'URGENT' ? 'URGENT' : 'NORMAL',
      indicatedQty: alert.indicatedQty,
      currentQtySnapshot: alert.currentQtySnapshot,
      thresholdSnapshot: alert.thresholdSnapshot,
      note: alert.note,
      status: alert.status,
      createdBy: alert.createdBy ?? '',
      createdAt: alert.createdAt.toISOString(),
    })),
    replenishmentRequests: mappedRequests,
    transfers: mappedTransfers,
    promotions: mappedPromotions,
    promotionUsages: [],
    sales: mappedSales,
    cashSessions: mappedCashSessions,
    expenseCategories: expenseCategoryRows.map((category) => ({
      id: category.id,
      name: category.name,
      isActive: category.isActive,
    })),
    recurringExpenses: mappedRecurring,
    expenses: mappedExpenses,
    messages: messages.map<Message>((message) => ({ ...message })),
    notifications: notifications.map<AppNotification>((notification) => ({ ...notification })),
    auditLogs: audit,
    idempotencyKeys: [],
  };
}

export type ErpSnapshot = ErpDatabaseState;
