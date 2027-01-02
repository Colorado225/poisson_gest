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
import { stockUnitEnum, transferStatusEnum } from './enums';
import { organizations, sites, users } from './organization';
import { productPackagingVariants, products } from './catalog';
import { inventoryLots } from './procurement';
import { inventoryCartons as importCartons } from './stock';
import { replenishmentRequests } from './replenishment';

/**
 * Transfert physique entre l'entrepôt central et une boutique.
 * Créé uniquement après approbation explicite du propriétaire.
 */
export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    reference: text('reference').notNull(),
    replenishmentRequestId: uuid('replenishment_request_id')
      .notNull()
      .references(() => replenishmentRequests.id, { onDelete: 'restrict' }),
    sourceSiteId: uuid('source_site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    destinationSiteId: uuid('destination_site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    // Phase 2 : transfert d'un format de carton (NULL = legacy produit).
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    unit: stockUnitEnum('unit').notNull(),
    approvedQty: integer('approved_qty').notNull(),
    dispatchNote: text('dispatch_note').notNull().default(''),
    dispatchedQty: integer('dispatched_qty').notNull().default(0),
    receivedQty: integer('received_qty').notNull().default(0),
    discrepancyQty: integer('discrepancy_qty').notNull().default(0),
    status: transferStatusEnum('status').notNull().default('PREPARING'),
    dispatchedBy: uuid('dispatched_by').references(() => users.id, { onDelete: 'set null' }),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    receivedBy: uuid('received_by').references(() => users.id, { onDelete: 'set null' }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    receiptNote: text('receipt_note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('stock_transfers_org_ref_uq').on(table.organizationId, table.reference),
    uniqueIndex('stock_transfers_request_uq').on(table.replenishmentRequestId),
    check('transfer_qty_non_negative', sql`${table.dispatchedQty} >= 0 AND ${table.receivedQty} >= 0`),
    index('stock_transfers_status_idx').on(table.status, table.destinationSiteId),
  ]
);

/** Lignes de transfert : conservent le lot source et les quantités par étape. */
export const stockTransferLines = pgTable(
  'stock_transfer_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => stockTransfers.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => inventoryLots.id, { onDelete: 'restrict' }),
    lotCode: text('lot_code').notNull(),
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    unit: stockUnitEnum('unit').notNull(),
    approvedQty: integer('approved_qty').notNull(),
    dispatchedQty: integer('dispatched_qty').notNull().default(0),
    receivedQty: integer('received_qty').notNull().default(0),
    unitCost: integer('unit_cost').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('stock_transfer_lines_uq').on(table.transferId, table.lotId),
    check('transfer_line_qty_non_negative', sql`${table.dispatchedQty} >= 0 AND ${table.receivedQty} >= 0`),
  ]
);

/** Journal des événements de transfert. */
export const stockTransferEvents = pgTable(
  'stock_transfer_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => stockTransfers.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull().default(''),
    action: text('action').notNull(),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('stock_transfer_events_transfer_idx').on(table.transferId)]
);

/** Anomalies constatées à la réception (quantité manquante en transit). */
export const stockTransferDiscrepancies = pgTable(
  'stock_transfer_discrepancies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => stockTransfers.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    unit: stockUnitEnum('unit').notNull(),
    qty: integer('qty').notNull(),
    note: text('note').notNull().default(''),
    status: text('status').notNull().default('PENDING_OWNER'),
    anomalyId: uuid('anomaly_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [check('transfer_discrepancy_positive', sql`${table.qty} > 0`)]
);

/**
 * Cartons physiques déplacés par un transfert (migration 0022) : chaque
 * carton expédié est identifié, avec son poids réel conservé de l'entrepôt
 * central jusqu'à la boutique. Depuis 0027, la sélection est figée dès
 * l’approbation OWNER ; les anciennes lignes demeurent LEGACY en lecture seule.
 */
export const stockTransferCartonItems = pgTable(
  'stock_transfer_carton_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => stockTransfers.id, { onDelete: 'cascade' }),
    inventoryCartonId: uuid('inventory_carton_id').notNull().references(() => importCartons.id, { onDelete: 'restrict' }),
    sourceLotId: uuid('source_lot_id').references(() => inventoryLots.id, { onDelete: 'restrict' }),
    reservationStatus: text('reservation_status').notNull().default('LEGACY'),
    reservedAt: timestamp('reserved_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    cartonReferenceSnapshot: text('carton_reference_snapshot').notNull(),
    netWeightGramsSnapshot: integer('net_weight_grams_snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('stock_transfer_carton_items_uq').on(table.transferId, table.inventoryCartonId),
    uniqueIndex('transfer_carton_one_reservation_uq').on(table.inventoryCartonId).where(sql`${table.reservationStatus} IN ('RESERVED','DISPATCHED')`),
    check('transfer_carton_weight_positive', sql`${table.netWeightGramsSnapshot} > 0`),
  ]
);
