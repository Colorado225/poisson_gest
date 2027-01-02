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
  inventoryCartonStatusEnum,
  cartonWeightSourceEnum,
  replenishmentAlertStatusEnum,
  replenishmentAlertTriggerEnum,
  stockCountStatusEnum,
  stockMovementTypeEnum,
  stockUnitEnum,
} from './enums';
import { organizations, sites, users } from './organization';
import { productPackagingVariants, products } from './catalog';
import { inventoryLots, supplierReceipts } from './procurement';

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
    // Phase 2 (cartons) : NULL = stock legacy (PIECE/KG, historique conservé
    // tel quel, jamais converti) ; non-NULL = stock d'un format de carton,
    // suivi indépendamment des autres formats du même produit.
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    availableQty: integer('available_qty').notNull().default(0),
    reservedQty: integer('reserved_qty').notNull().default(0),
    inTransitQty: integer('in_transit_qty').notNull().default(0),
    // Migration 0022 : poids réels (grammes entiers) des cartons physiques
    // correspondants, maintenus transactionnellement avec les quantités.
    // « 10 cartons » et « 175 kg » ne sont jamais confondus.
    availableWeightGrams: integer('available_weight_grams').notNull().default(0),
    reservedWeightGrams: integer('reserved_weight_grams').notNull().default(0),
    inTransitWeightGrams: integer('in_transit_weight_grams').notNull().default(0),
    lastCountAt: timestamp('last_count_at', { withTimezone: true }),
    lastReceiptAt: timestamp('last_receipt_at', { withTimezone: true }),
    lastOutAt: timestamp('last_out_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Un solde legacy par (site, produit) et un solde par (site, produit,
    // format) : les index partiels garantissent l'indépendance des formats
    // sans jamais fusionner le stock historique.
    uniqueIndex('stock_balances_legacy_uq')
      .on(table.siteId, table.productId)
      .where(sql`${table.packagingVariantId} IS NULL`),
    uniqueIndex('stock_balances_carton_uq')
      .on(table.siteId, table.productId, table.packagingVariantId)
      .where(sql`${table.packagingVariantId} IS NOT NULL`),
    check(
      'stock_balances_non_negative',
      sql`${table.availableQty} >= 0 AND ${table.reservedQty} >= 0 AND ${table.inTransitQty} >= 0`
    ),
    check(
      'stock_balances_weight_non_negative',
      sql`${table.availableWeightGrams} >= 0 AND ${table.reservedWeightGrams} >= 0 AND ${table.inTransitWeightGrams} >= 0`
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
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'restrict' }),
    // Format de carton concerné (NULL pour les mouvements legacy PIECE/KG).
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    sourceSiteId: uuid('source_site_id').references(() => sites.id, { onDelete: 'restrict' }),
    destinationSiteId: uuid('destination_site_id').references(() => sites.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull(),
    unit: stockUnitEnum('unit').notNull(),
    type: stockMovementTypeEnum('type').notNull(),
    businessRef: text('business_ref').notNull().default(''),
    note: text('note').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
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
    // NULL = ligne legacy (produit entier) ; non-NULL = comptage d'un format.
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    unit: stockUnitEnum('unit').notNull(),
    theoreticalQty: integer('theoretical_qty').notNull(),
    physicalQty: integer('physical_qty').notNull(),
    discrepancyQty: integer('discrepancy_qty').notNull(),
    comment: text('comment').notNull().default(''),
  },
  (table) => [
    uniqueIndex('stock_count_lines_legacy_uq')
      .on(table.countId, table.productId)
      .where(sql`${table.packagingVariantId} IS NULL`),
    uniqueIndex('stock_count_lines_carton_uq')
      .on(table.countId, table.productId, table.packagingVariantId)
      .where(sql`${table.packagingVariantId} IS NOT NULL`),
  ]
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
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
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
    // NULL = alerte legacy (produit entier) ; non-NULL = alerte d'un format.
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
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
    // Regroupement : une seule alerte ACTIVE par établissement, produit
    // (legacy) ou format de carton — chaque format alerte indépendamment.
    uniqueIndex('replenishment_alerts_active_legacy_uq')
      .on(table.siteId, table.productId)
      .where(sql`${table.status} = 'ACTIVE' AND ${table.packagingVariantId} IS NULL`),
    uniqueIndex('replenishment_alerts_active_carton_uq')
      .on(table.siteId, table.productId, table.packagingVariantId)
      .where(sql`${table.status} = 'ACTIVE' AND ${table.packagingVariantId} IS NOT NULL`),
    index('replenishment_alerts_site_idx').on(table.siteId, table.status),
  ]
);

/**
 * Carton physique traçable (migration 0022) : l'objet central de la gestion
 * des stocks. Chaque carton réel possède sa référence unique, son poids net
 * réel (grammes entiers, pesé à la réception, jamais recalculé), son
 * établissement courant et son statut. Le produit reste la référence
 * commerciale ; le format (packaging_variant_id) est un regroupement nominal
 * optionnel. Un carton vendu reste identifiable jusqu'à son entrée en stock
 * (supplier_receipt_id / inventory_lot_id / sale_id).
 */
export const inventoryCartons = pgTable(
  'inventory_cartons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    cartonReference: text('carton_reference').notNull(),
    supplierReceiptId: uuid('supplier_receipt_id').references(() => supplierReceipts.id, {
      onDelete: 'set null',
    }),
    supplierReceiptLineId: uuid('supplier_receipt_line_id'),
    inventoryLotId: uuid('inventory_lot_id').references(() => inventoryLots.id, {
      onDelete: 'set null',
    }),
    netWeightGrams: integer('net_weight_grams').notNull(),
    weightSource: cartonWeightSourceEnum('weight_source').notNull().default('LEGACY_ESTIMATED'),
    weightVerifiedAt: timestamp('weight_verified_at', { withTimezone: true }),
    weightVerifiedBy: uuid('weight_verified_by').references(() => users.id, { onDelete: 'restrict' }),

    currentSiteId: uuid('current_site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    status: inventoryCartonStatusEnum('status').notNull().default('IN_STOCK'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    soldAt: timestamp('sold_at', { withTimezone: true }),
    saleId: uuid('sale_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('inventory_cartons_org_ref_uq').on(table.organizationId, table.cartonReference),
    index('inventory_cartons_site_product_idx').on(table.currentSiteId, table.productId, table.status),
    index('inventory_cartons_lot_idx').on(table.inventoryLotId),
    check('inventory_carton_weight_positive', sql`${table.netWeightGrams} > 0`),
    check('inventory_carton_weight_evidence', sql`(${table.weightSource} = 'MEASURED' AND ${table.weightVerifiedAt} IS NOT NULL AND ${table.weightVerifiedBy} IS NOT NULL) OR (${table.weightSource} = 'LEGACY_ESTIMATED' AND ${table.weightVerifiedAt} IS NULL AND ${table.weightVerifiedBy} IS NULL)`),
  ]
);
