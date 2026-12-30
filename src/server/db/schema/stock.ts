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
import {
  anomalySourceEnum,
  anomalyStatusEnum,
  replenishmentAlertStatusEnum,
  replenishmentAlertTriggerEnum,
  stockCountStatusEnum,
  stockMovementTypeEnum,
  stockUnitEnum,
} from './enums';
import { organizations, sites, users } from './organization';
import { products } from './catalog';
import { inventoryLots } from './procurement';

/**
 * Soldes matérialisés : maintenus exclusivement par les services métier
 * transactionnels. Aucune écriture manuelle n'est acceptée.
 */
export const stockBalances = pgTable(
  'stock_balances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    availableQty: integer('available_qty').notNull().default(0),
    reservedQty: integer('reserved_qty').notNull().default(0),
    inTransitQty: integer('in_transit_qty').notNull().default(0),
    lastCountAt: timestamp('last_count_at', { withTimezone: true }),
    lastReceiptAt: timestamp('last_receipt_at', { withTimezone: true }),
    lastOutAt: timestamp('last_out_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('stock_balances_site_product_uq').on(table.siteId, table.productId),
    check(
      'stock_balances_non_negative',
      sql`${table.availableQty} >= 0 AND ${table.reservedQty} >= 0 AND ${table.inTransitQty} >= 0`
    ),
  ]
);

/** Journal de référence des mouvements. Immuable du point de vue métier. */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    sourceSiteId: uuid('source_site_id').references(() => sites.id, { onDelete: 'restrict' }),
    destinationSiteId: uuid('destination_site_id').references(() => sites.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull(),
    unit: stockUnitEnum('unit').notNull(),
    type: stockMovementTypeEnum('type').notNull(),
    businessRef: text('business_ref').notNull().default(''),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('stock_movement_qty_positive', sql`${table.qty} > 0`),
    index('stock_movements_product_idx').on(table.productId, table.createdAt),
    index('stock_movements_site_idx').on(table.sourceSiteId, table.destinationSiteId),
  ]
);

/** Points journaliers (comptages physiques). */
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    countedAt: timestamp('counted_at', { withTimezone: true }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    status: stockCountStatusEnum('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('stock_counts_site_idx').on(table.siteId, table.countedAt)]
);

export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    countId: uuid('count_id')
      .notNull()
      .references(() => stockCounts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    unit: stockUnitEnum('unit').notNull(),
    theoreticalQty: integer('theoretical_qty').notNull(),
    physicalQty: integer('physical_qty').notNull(),
    discrepancyQty: integer('discrepancy_qty').notNull(),
    comment: text('comment').notNull().default(''),
  },
  (table) => [uniqueIndex('stock_count_lines_uq').on(table.countId, table.productId)]
);

/**
 * Anomalies de stock : un écart ne modifie jamais directement le stock disponible.
 * Il doit être expliqué puis validé par le propriétaire.
 */
export const stockAnomalies = pgTable(
  'stock_anomalies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    sourceType: anomalySourceEnum('source_type').notNull(),
    sourceRef: text('source_ref').notNull().default(''),
    unit: stockUnitEnum('unit').notNull(),
    theoreticalQty: integer('theoretical_qty').notNull(),
    observedQty: integer('observed_qty').notNull(),
    discrepancyQty: integer('discrepancy_qty').notNull(),
    explanation: text('explanation').notNull().default(''),
    status: anomalyStatusEnum('status').notNull().default('PENDING_OWNER'),
    resolutionNote: text('resolution_note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [index('stock_anomalies_status_idx').on(table.status, table.siteId)]
);

/** Traçabilité des décisions d'ajustement de stock (propriétaire uniquement). */
export const inventoryAdjustmentApprovals = pgTable(
  'inventory_adjustment_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    anomalyId: uuid('anomaly_id')
      .notNull()
      .references(() => stockAnomalies.id, { onDelete: 'cascade' }),
    decision: text('decision').notNull(),
    approvedQty: integer('approved_qty').notNull().default(0),
    note: text('note').notNull().default(''),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('inventory_adjustments_anomaly_idx').on(table.anomalyId)]
);

/** Alertes de réapprovisionnement (une alerte active par établissement et produit). */
export const replenishmentAlerts = pgTable(
  'replenishment_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    triggerType: replenishmentAlertTriggerEnum('trigger_type').notNull(),
    urgency: text('urgency').notNull().default('NORMAL'),
    indicatedQty: integer('indicated_qty'),
    currentQtySnapshot: integer('current_qty_snapshot').notNull().default(0),
    thresholdSnapshot: integer('threshold_snapshot').notNull().default(0),
    note: text('note').notNull().default(''),
    status: replenishmentAlertStatusEnum('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    // Regroupement : une seule alerte ACTIVE par établissement et produit.
    uniqueIndex('replenishment_alerts_active_uq')
      .on(table.siteId, table.productId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index('replenishment_alerts_site_idx').on(table.siteId, table.status),
  ]
);
