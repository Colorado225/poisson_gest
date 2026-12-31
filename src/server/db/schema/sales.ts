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
import { paymentMethodEnum, saleStatusEnum, stockUnitEnum } from './enums';
import { organizations, sites, users } from './organization';
import {
  productKgPriceVersions,
  productPackagingPriceVersions,
  productPackagingVariants,
  products,
} from './catalog';
import { inventoryLots } from './procurement';
import { promotions } from './promotions';
import { cashSessions } from './cash';

/** Vente validée. Chaque montant est un instantané : il ne change jamais. */
export const sales = pgTable(
  'sales',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    reference: text('reference').notNull(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    cashSessionId: uuid('cash_session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'restrict' }),
    paymentMethod: paymentMethodEnum('payment_method').notNull(),
    subtotalNormal: integer('subtotal_normal').notNull(),
    discountTotal: integer('discount_total').notNull().default(0),
    netTotal: integer('net_total').notNull(),
    totalCogs: integer('total_cogs').notNull().default(0),
    status: saleStatusEnum('status').notNull().default('COMPLETED'),
    refundReason: text('refund_reason'),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [
    uniqueIndex('sales_org_ref_uq').on(table.organizationId, table.reference),
    uniqueIndex('sales_idempotency_uq').on(table.organizationId, table.idempotencyKey),
    index('sales_site_date_idx').on(table.siteId, table.createdAt),
    check('sale_amounts_non_negative', sql`${table.netTotal} >= 0 AND ${table.subtotalNormal} >= 0 AND ${table.discountTotal} >= 0`),
  ]
);

/** Ligne de vente : mémorise le prix normal, la remise et le prix final appliqués. */
export const saleLines = pgTable(
  'sale_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    productNameSnapshot: text('product_name_snapshot').notNull(),
    // Phase 3 (ventes cartons) : format vendu + instantanés immuables. NULL
    // sur les lignes legacy PIECE/KG ; sur une ligne carton, la référence et
    // le libellé du format sont figés tels qu'ils étaient à la vente.
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    packagingSkuSnapshot: text('packaging_sku_snapshot').notNull().default(''),
    packagingLabelSnapshot: text('packaging_label_snapshot').notNull().default(''),
    netWeightGramsSnapshot: integer('net_weight_grams_snapshot'),
    packagingPriceVersionId: uuid('packaging_price_version_id').references(
      () => productPackagingPriceVersions.id,
      { onDelete: 'set null' }
    ),
    // Migration 0022 : vente au kilogramme — tarif kg applicable figé et
    // poids réel total des cartons vendus (grammes entiers). NULL sur les
    // lignes legacy et les ventes au prix par carton.
    pricePerKgFcfaSnapshot: integer('price_per_kg_fcfa_snapshot'),
    totalWeightGramsSnapshot: integer('total_weight_grams_snapshot'),
    kgPriceVersionId: uuid('kg_price_version_id').references(() => productKgPriceVersions.id, {
      onDelete: 'set null',
    }),
    unit: stockUnitEnum('unit').notNull(),
    qty: integer('qty').notNull(),
    normalUnitPrice: integer('normal_unit_price').notNull(),
    promotionId: uuid('promotion_id').references(() => promotions.id, { onDelete: 'set null' }),
    promotionNameSnapshot: text('promotion_name_snapshot'),
    discountPerUnit: integer('discount_per_unit').notNull().default(0),
    finalUnitPrice: integer('final_unit_price').notNull(),
    lineTotalNormal: integer('line_total_normal').notNull(),
    lineDiscountTotal: integer('line_discount_total').notNull().default(0),
    lineTotal: integer('line_total').notNull(),
    cogs: integer('cogs').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('sale_line_qty_positive', sql`${table.qty} > 0`),
    check('sale_line_amounts_non_negative', sql`${table.lineTotal} >= 0 AND ${table.finalUnitPrice} >= 0`),
    // Une ligne carton est toujours en cartons entiers, jamais en PIECE/KG.
    check(
      'sale_line_carton_consistency',
      sql`${table.packagingVariantId} IS NULL OR (${table.unit} = 'CARTON' AND ${table.packagingSkuSnapshot} <> '')`
    ),
    check(
      'sale_line_weight_non_negative',
      sql`${table.totalWeightGramsSnapshot} IS NULL OR ${table.totalWeightGramsSnapshot} >= 0`
    ),
    check(
      'sale_line_kg_price_positive',
      sql`${table.pricePerKgFcfaSnapshot} IS NULL OR ${table.pricePerKgFcfaSnapshot} > 0`
    ),
    index('sale_lines_sale_idx').on(table.saleId),
    index('sale_lines_product_idx').on(table.productId),
  ]
);

/** Lots réellement consommés par une ligne de vente (traçabilité physique). */
export const saleAllocations = pgTable(
  'sale_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    saleLineId: uuid('sale_line_id')
      .notNull()
      .references(() => saleLines.id, { onDelete: 'restrict' }),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => inventoryLots.id, { onDelete: 'restrict' }),
    lotCode: text('lot_code').notNull(),
    qty: integer('qty').notNull(),
    unitCost: integer('unit_cost').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('sale_allocation_qty_positive', sql`${table.qty} > 0`),
    index('sale_allocations_line_idx').on(table.saleLineId),
  ]
);

/** Encaissement rattaché à une vente et à une session de caisse. */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'restrict' }),
    cashSessionId: uuid('cash_session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'restrict' }),
    method: paymentMethodEnum('method').notNull(),
    amount: integer('amount').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('payment_amount_positive', sql`${table.amount} > 0`),
    index('payments_sale_idx').on(table.saleId),
  ]
);

/** Remboursements : opération inverse tracée, jamais une modification silencieuse. */
export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    amount: integer('amount').notNull(),
    status: text('status').notNull().default('APPROVED'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('refunds_sale_idx').on(table.saleId)]
);

/**
 * Allocations carton physique → ligne de vente (migration 0022) :
 * traçabilité individuelle — chaque carton vendu est identifiable jusqu'à
 * son entrée en stock, avec son poids réel et son prix figé (poids × tarif/kg
 * ou prix par carton selon le mode de tarification de la ligne).
 */
export const saleCartonAllocations = pgTable(
  'sale_carton_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    saleLineId: uuid('sale_line_id')
      .notNull()
      .references(() => saleLines.id, { onDelete: 'restrict' }),
    inventoryCartonId: uuid('inventory_carton_id').notNull(),
    cartonReferenceSnapshot: text('carton_reference_snapshot').notNull(),
    netWeightGramsSnapshot: integer('net_weight_grams_snapshot').notNull(),
    pricePerKgFcfaSnapshot: integer('price_per_kg_fcfa_snapshot'),
    linePriceFcfa: integer('line_price_fcfa').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('sale_carton_weight_positive', sql`${table.netWeightGramsSnapshot} > 0`),
    check('sale_carton_price_non_negative', sql`${table.linePriceFcfa} >= 0`),
    index('sale_carton_allocations_line_idx').on(table.saleLineId),
  ]
);
