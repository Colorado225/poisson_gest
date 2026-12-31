import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { lotStatusEnum, stockUnitEnum } from './enums';
import { organizations, sites, users } from './organization';
import { productPackagingVariants, productPackagingVersions, products, suppliers } from './catalog';

/** Réceptions physiques au port (module Arrivages). */
export const portReceipts = pgTable(
  'port_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    reference: text('reference').notNull(),
    supplierId: uuid('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    supplierName: text('supplier_name').notNull().default(''),
    origin: text('origin').notNull().default(''),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    notes: text('notes').notNull().default(''),
    status: text('status').notNull().default('VALIDATED'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('port_receipts_org_ref_uq').on(table.organizationId, table.reference),
    index('port_receipts_received_idx').on(table.receivedAt),
  ]
);

/**
 * Lignes de réception : la quantité théorique (cartons × pièces) et la quantité
 * physique sont stockées séparément. Seule la quantité physique entre en stock.
 */
export const portReceiptLines = pgTable(
  'port_receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => portReceipts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    unit: stockUnitEnum('unit').notNull(),
    cartonsReceived: integer('cartons_received').notNull().default(0),
    packagingVersionId: uuid('packaging_version_id').references(
      () => productPackagingVersions.id,
      { onDelete: 'set null' }
    ),
    piecesPerCartonSnapshot: integer('pieces_per_carton_snapshot').notNull().default(0),
    theoreticalQty: integer('theoretical_qty').notNull(),
    actualQty: integer('actual_qty').notNull(),
    discrepancyQty: integer('discrepancy_qty').notNull(),
    measuredWeightGrams: integer('measured_weight_grams'),
    unitCost: integer('unit_cost').notNull(),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    expiryDate: timestamp('expiry_date', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('receipt_line_actual_positive', sql`${table.actualQty} > 0`),
    check('receipt_line_theoretical_non_negative', sql`${table.theoreticalQty} >= 0`),
    check('receipt_line_cost_non_negative', sql`${table.unitCost} >= 0`),
    index('port_receipt_lines_product_idx').on(table.productId),
  ]
);

/** Lots traçables : conservent leur origine, leur coût et leur quantité source. */
export const inventoryLots = pgTable(
  'inventory_lots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    lotCode: text('lot_code').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    parentLotId: uuid('parent_lot_id'),
    // Phase 2 : format de carton du lot (NULL = lot legacy PIECE/KG, jamais
    // converti). L'allocation FEFO/FIFO ne mélange jamais les formats.
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    receiptId: uuid('receipt_id').references(() => portReceipts.id, { onDelete: 'set null' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    expiryDate: timestamp('expiry_date', { withTimezone: true }),
    unit: stockUnitEnum('unit').notNull(),
    receivedQty: integer('received_qty').notNull(),
    availableQty: integer('available_qty').notNull(),
    unitCost: integer('unit_cost').notNull(),
    status: lotStatusEnum('status').notNull().default('AVAILABLE'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('inventory_lots_code_uq').on(table.organizationId, table.lotCode),
    index('inventory_lots_product_site_idx').on(table.productId, table.siteId),
    index('inventory_lots_variant_idx').on(table.productId, table.siteId, table.packagingVariantId),
    check('lot_qty_non_negative', sql`${table.availableQty} >= 0 AND ${table.receivedQty} >= 0`),
    check('lot_cost_non_negative', sql`${table.unitCost} >= 0`),
  ]
);

/** Composantes de coût d'un lot (achat, transport, manutention...). */
export const lotCostComponents = pgTable(
  'lot_cost_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => inventoryLots.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    amount: integer('amount').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('lot_cost_component_non_negative', sql`${table.amount} >= 0`)]
);
