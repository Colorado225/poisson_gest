import {
  boolean,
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
  discountTypeEnum,
  promotionStatusEnum,
  promotionTargetKindEnum,
  stockUnitEnum,
} from './enums';
import { organizations, sites, users } from './organization';
import { productCategories, products } from './catalog';

/** Promotion définie par le propriétaire (moteur de promotions). */
export const promotions = pgTable(
  'promotions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    discountType: discountTypeEnum('discount_type').notNull(),
    discountValue: integer('discount_value').notNull(),
    targetScope: text('target_scope').notNull().default('PRODUCTS'),
    targetCategoryId: uuid('target_category_id').references(() => productCategories.id, {
      onDelete: 'restrict',
    }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    includeFutureRestocks: boolean('include_future_restocks').notNull().default(false),
    status: promotionStatusEnum('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('promotion_discount_positive', sql`${table.discountValue} > 0`),
    check(
      'promotion_percentage_bound',
      sql`${table.discountType} <> 'PERCENTAGE' OR (${table.discountValue} > 0 AND ${table.discountValue} < 100)`
    ),
    index('promotions_status_idx').on(table.status, table.startsAt),
  ]
);

/**
 * Ciblage d'une promotion : un produit, une catégorie, ou une boutique.
 * Type `SITE` = boutique ciblée ; `PRODUCT`/`CATEGORY` = périmètre catalogue.
 */
export const promotionTargets = pgTable(
  'promotion_targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id, { onDelete: 'cascade' }),
    kind: promotionTargetKindEnum('kind').notNull(),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => productCategories.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id').references(() => sites.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('promotion_targets_promo_idx').on(table.promotionId),
    check(
      'promotion_target_shape',
      sql`(${table.kind} = 'PRODUCT' AND ${table.productId} IS NOT NULL AND ${table.categoryId} IS NULL AND ${table.siteId} IS NULL)
          OR (${table.kind} = 'CATEGORY' AND ${table.categoryId} IS NOT NULL AND ${table.productId} IS NULL AND ${table.siteId} IS NULL)
          OR (${table.kind} = 'SITE' AND ${table.siteId} IS NOT NULL AND ${table.productId} IS NULL AND ${table.categoryId} IS NULL)`
    ),
    uniqueIndex('promotion_target_product_uq')
      .on(table.promotionId, table.productId)
      .where(sql`${table.kind} = 'PRODUCT'`),
    uniqueIndex('promotion_target_site_uq')
      .on(table.promotionId, table.siteId)
      .where(sql`${table.kind} = 'SITE'`),
  ]
);

/**
 * Quota promotionnel : allocation distincte par produit, boutique et unité.
 * Le décrément est transactionnel : aucune surconsommation possible.
 */
export const promotionQuotaAllocations = pgTable(
  'promotion_quota_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    unit: stockUnitEnum('unit').notNull(),
    initialQuota: integer('initial_quota').notNull(),
    consumedQuota: integer('consumed_quota').notNull().default(0),
    remainingQuota: integer('remaining_quota').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('promotion_quota_uq').on(table.promotionId, table.productId, table.siteId, table.unit),
    check(
      'promotion_quota_consistent',
      sql`${table.initialQuota} >= 0 AND ${table.consumedQuota} >= 0 AND ${table.remainingQuota} >= 0
          AND ${table.remainingQuota} = ${table.initialQuota} - ${table.consumedQuota}`
    ),
  ]
);

/** Utilisations d'une promotion, tracées et réversibles. */
export const promotionUsages = pgTable(
  'promotion_usages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id, { onDelete: 'restrict' }),
    saleId: uuid('sale_id').notNull(),
    saleLineId: uuid('sale_line_id').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull(),
    unit: stockUnitEnum('unit').notNull(),
    discountAmount: integer('discount_amount').notNull().default(0),
    usedAt: timestamp('used_at', { withTimezone: true }).notNull().defaultNow(),
    reversed: boolean('reversed').notNull().default(false),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
  },
  (table) => [
    index('promotion_usages_promo_idx').on(table.promotionId, table.usedAt),
    check('promotion_usage_qty_positive', sql`${table.qty} > 0`),
  ]
);

/** Journal des événements promotionnels (activation, vigilance quota, épuisement). */
export const promotionEvents = pgTable(
  'promotion_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    promotionId: uuid('promotion_id')
      .notNull()
      .references(() => promotions.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    note: text('note').notNull().default(''),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('promotion_events_promo_idx').on(table.promotionId)]
);
