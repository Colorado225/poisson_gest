import 'server-only';
import { and, asc, count, desc, eq } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import {
  auditLogs,
  expenseCategories,
  expenses,
  inventoryCartons,
  productPackagingVariants,
  products,
  saleLines,
  sales,
  sites,
  stockBalances,
  users,
} from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { fail, ok, toUserMessage, type Result } from './result';

/**
 * Exports serveur paginés.
 *
 * Les exports générés dans le navigateur étaient bornés par la taille de
 * l'instantané chargé. Ici, chaque page est une requête SQL bornée
 * (`LIMIT/OFFSET`) triée de façon déterministe : le client assemble les pages
 * et peut exporter des dizaines de milliers de lignes sans saturer la mémoire.
 *
 * Les exports sont des outils de pilotage : ils exigent `FINANCE_VIEW`
 * (propriétaire) et restent filtrés sur son organisation.
 */
export const EXPORT_DATASETS = {
  sales: { label: 'Ventes', defaultPageSize: 500, maxPageSize: 2000 },
  expenses: { label: 'Charges', defaultPageSize: 500, maxPageSize: 2000 },
  stock: { label: 'Stocks', defaultPageSize: 500, maxPageSize: 2000 },
  cartons: { label: 'Cartons physiques', defaultPageSize: 500, maxPageSize: 2000 },
  audit: { label: 'Journal d’audit', defaultPageSize: 500, maxPageSize: 2000 },
} as const;

export type ExportDataset = keyof typeof EXPORT_DATASETS;

export type ExportPage = {
  dataset: ExportDataset;
  columns: string[];
  rows: (string | number)[][];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
};

export function isExportDataset(value: unknown): value is ExportDataset {
  return typeof value === 'string' && value in EXPORT_DATASETS;
}

type PageInput = { dataset: string; page?: number; pageSize?: number };

const MAX_ROWS_HARD_CAP = 20_000;

function normalizePagination(input: PageInput) {
  const meta = EXPORT_DATASETS[input.dataset as ExportDataset];
  const pageSize = Math.min(Math.max(input.pageSize ?? meta.defaultPageSize, 1), meta.maxPageSize);
  const page = Math.max(input.page ?? 1, 1);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

async function countRows(db: Database, dataset: ExportDataset, organizationId: string): Promise<number> {
  const table =
    dataset === 'sales'
      ? sales
      : dataset === 'expenses'
        ? expenses
        : dataset === 'stock'
          ? stockBalances
          : dataset === 'cartons'
            ? inventoryCartons
            : auditLogs;
  const [row] = await db.select({ value: count() }).from(table).where(eq(table.organizationId, organizationId));
  return Number(row?.value ?? 0);
}

export async function exportPage(actor: Actor, input: unknown): Promise<Result<ExportPage>> {
  try {
    assertPermission(actor, 'FINANCE_VIEW');
  } catch (error) {
    return fail(toUserMessage(error));
  }
  if (!isExportDataset((input as PageInput | undefined)?.dataset)) {
    return fail('Jeu de données inconnu.');
  }
  const dataset = (input as PageInput).dataset as ExportDataset;
  const { page, pageSize, offset } = normalizePagination(input as PageInput);

  try {
    const db = await getDb();
    const organizationId = actor.organizationId;

    if (dataset === 'sales') {
      const total = await countRows(db, dataset, organizationId);
      const rows = await db
        .select({
          reference: sales.reference,
          createdAt: sales.createdAt,
          siteName: sites.name,
          sellerName: users.name,
          paymentMethod: sales.paymentMethod,
          subtotal: sales.subtotalNormal,
          discount: sales.discountTotal,
          net: sales.netTotal,
          cogs: sales.totalCogs,
          status: sales.status,
        })
        .from(sales)
        .innerJoin(sites, eq(sites.id, sales.siteId))
        .innerJoin(users, eq(users.id, sales.sellerId))
        .where(eq(sales.organizationId, organizationId))
        .orderBy(desc(sales.createdAt), asc(sales.reference))
        .limit(pageSize)
        .offset(offset);

      return ok({
        dataset,
        columns: ['Référence', 'Date', 'Établissement', 'Vendeur', 'Paiement', 'Sous-total', 'Remise', 'Net', 'COGS', 'Statut'],
        rows: rows.map((row) => [
          row.reference,
          row.createdAt.toISOString(),
          row.siteName,
          row.sellerName,
          row.paymentMethod === 'CASH' ? 'Espèces' : 'Mobile Money',
          row.subtotal,
          row.discount,
          row.net,
          row.cogs,
          row.status,
        ]),
        page,
        pageSize,
        total,
        hasMore: page * pageSize < total,
      });
    }

    if (dataset === 'expenses') {
      const total = await countRows(db, dataset, organizationId);
      const rows = await db
        .select({
          date: expenses.date,
          title: expenses.title,
          category: expenseCategories.name,
          scope: expenses.siteScope,
          amount: expenses.amount,
          method: expenses.paymentMethod,
          status: expenses.status,
          reference: expenses.reference,
        })
        .from(expenses)
        .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
        .where(eq(expenses.organizationId, organizationId))
        .orderBy(desc(expenses.date), asc(expenses.id))
        .limit(pageSize)
        .offset(offset);

      return ok({
        dataset,
        columns: ['Date', 'Charge', 'Catégorie', 'Périmètre', 'Montant', 'Paiement', 'Statut', 'Référence'],
        rows: rows.map((row) => [
          row.date.toISOString(),
          row.title,
          row.category,
          row.scope,
          row.amount,
          row.method === 'CASH' ? 'Espèces' : 'Mobile Money',
          row.status,
          row.reference,
        ]),
        page,
        pageSize,
        total,
        hasMore: page * pageSize < total,
      });
    }

    if (dataset === 'cartons') {
      const total = await countRows(db, dataset, organizationId);
      const rows = await db
        .select({
          cartonReference: inventoryCartons.cartonReference,
          productName: products.name,
          variantLabel: productPackagingVariants.label,
          netWeightGrams: inventoryCartons.netWeightGrams,
          siteName: sites.name,
          status: inventoryCartons.status,
          receivedAt: inventoryCartons.receivedAt,
          soldAt: inventoryCartons.soldAt,
          saleId: inventoryCartons.saleId,
        })
        .from(inventoryCartons)
        .innerJoin(products, eq(products.id, inventoryCartons.productId))
        .innerJoin(sites, eq(sites.id, inventoryCartons.currentSiteId))
        .leftJoin(productPackagingVariants, eq(productPackagingVariants.id, inventoryCartons.packagingVariantId))
        .where(eq(inventoryCartons.organizationId, organizationId))
        .orderBy(asc(inventoryCartons.cartonReference))
        .limit(pageSize)
        .offset(offset);

      return ok({
        dataset,
        columns: [
          'Référence carton',
          'Produit',
          'Format',
          'Poids réel (kg)',
          'Établissement',
          'Statut',
          'Réception',
          'Vente',
          'Vente (réf.)',
        ],
        rows: rows.map((row) => [
          row.cartonReference,
          row.productName,
          row.variantLabel ?? '—',
          row.netWeightGrams / 1000,
          row.siteName,
          row.status,
          row.receivedAt.toISOString(),
          row.soldAt ? row.soldAt.toISOString() : '',
          row.saleId ?? '',
        ]),
        page,
        pageSize,
        total,
        hasMore: page * pageSize < total,
      });
    }

    if (dataset === 'stock') {
      const total = await countRows(db, dataset, organizationId);
      const rows = await db
        .select({
          siteName: sites.name,
          productName: products.name,
          unit: products.stockUnit,
          packagingVariantId: stockBalances.packagingVariantId,
          variantLabel: productPackagingVariants.label,
          variantSku: productPackagingVariants.sku,
          available: stockBalances.availableQty,
          reserved: stockBalances.reservedQty,
          inTransit: stockBalances.inTransitQty,
          availableWeightGrams: stockBalances.availableWeightGrams,
          reservedWeightGrams: stockBalances.reservedWeightGrams,
          inTransitWeightGrams: stockBalances.inTransitWeightGrams,
        })
        .from(stockBalances)
        .innerJoin(sites, eq(sites.id, stockBalances.siteId))
        .innerJoin(products, eq(products.id, stockBalances.productId))
        .leftJoin(productPackagingVariants, eq(productPackagingVariants.id, stockBalances.packagingVariantId))
        .where(eq(stockBalances.organizationId, organizationId))
        .orderBy(asc(sites.name), asc(products.name))
        .limit(pageSize)
        .offset(offset);

      return ok({
        dataset,
        // Poids exprimés en kilogrammes (lisibles), quantités en cartons :
        // deux indicateurs distincts, jamais additionnés entre eux.
        columns: [
          'Établissement',
          'Produit',
          'Format',
          'Unité',
          'Disponible',
          'Poids disponible (kg)',
          'Réservé',
          'Poids réservé (kg)',
          'En transit',
          'Poids en transit (kg)',
        ],
        rows: rows.map((row) => [
          row.siteName,
          row.productName,
          row.packagingVariantId ? `${row.variantLabel ?? ''} (${row.variantSku ?? ''})` : '—',
          row.packagingVariantId ? 'CARTON' : row.unit,
          row.available,
          row.packagingVariantId ? row.availableWeightGrams / 1000 : '',
          row.reserved,
          row.packagingVariantId ? row.reservedWeightGrams / 1000 : '',
          row.inTransit,
          row.packagingVariantId ? row.inTransitWeightGrams / 1000 : '',
        ]),
        page,
        pageSize,
        total,
        hasMore: page * pageSize < total,
      });
    }

    const total = await countRows(db, 'audit', organizationId);
    const rows = await db
      .select({
        createdAt: auditLogs.createdAt,
        actorName: auditLogs.actorName,
        actorRole: auditLogs.actorRole,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        summary: auditLogs.summary,
      })
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, organizationId))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(pageSize)
      .offset(offset);

    return ok({
      dataset: 'audit',
      columns: ['Horodatage', 'Acteur', 'Rôle', 'Action', 'Entité', 'Identifiant', 'Résumé'],
      rows: rows.map((row) => [
        row.createdAt.toISOString(),
        row.actorName,
        row.actorRole,
        row.action,
        row.entityType,
        row.entityId,
        row.summary,
      ]),
      page,
      pageSize,
      total,
      hasMore: page * pageSize < total,
    });
  } catch (error) {
    return fail(toUserMessage(error));
  }
}

/** Garde-fou : un export ne peut pas dépasser `MAX_ROWS_HARD_CAP` lignes. */
export const EXPORT_MAX_ROWS = MAX_ROWS_HARD_CAP;

/** Ventes d'une journée pour un site : base du contrôle de caisse (utilitaire). */
export async function countSaleLines(actor: Actor): Promise<Result<number>> {
  try {
    assertPermission(actor, 'FINANCE_VIEW');
    const db = await getDb();
    const [row] = await db
      .select({ value: count() })
      .from(saleLines)
      .innerJoin(sales, eq(sales.id, saleLines.saleId))
      .where(and(eq(sales.organizationId, actor.organizationId)));
    return ok(Number(row?.value ?? 0));
  } catch (error) {
    return fail(toUserMessage(error));
  }
}
