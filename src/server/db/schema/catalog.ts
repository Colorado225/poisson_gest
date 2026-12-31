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
import { stockUnitEnum } from './enums';
import { organizations, sites, users } from './organization';

/** Catégories de poissons (module Catalogue, administration propriétaire). */
export const productCategories = pgTable(
  'product_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    displayOrder: integer('display_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('product_categories_org_name_uq').on(table.organizationId, sql`lower(${table.name})`),
  ]
);

/**
 * Produits : uniquement des poissons d'origine.
 * `stock_unit` est contraint à PIECE | KG : aucun SKU « découpé » n'est possible.
 */
export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => productCategories.id, { onDelete: 'restrict' }),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    stockUnit: stockUnitEnum('stock_unit').notNull(),
    /**
     * Poids physique moyen mesuré (grammes/pièce) — clé de conversion entre
     * l'unité de vente choisie par ligne (PIECE/KG, double tarification) et
     * l'unité de stock canonique. 0 = non configuré : les ventes cross-unit
     * sont alors refusées par le serveur (aucune conversion inventée).
     */
    referenceWeightGramsPerPiece: integer('reference_weight_grams_per_piece').notNull().default(0),
    imageUrl: text('image_url'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('products_org_sku_uq').on(table.organizationId, sql`lower(${table.sku})`),
    index('products_category_idx').on(table.categoryId),
    check('reference_weight_non_negative', sql`${table.referenceWeightGramsPerPiece} >= 0`),
  ]
);

/**
 * Versions de conditionnement (un carton n'est pas un produit).
 * Une nouvelle version clôt la précédente : les opérations passées ne changent jamais.
 */
export const productPackagingVersions = pgTable(
  'product_packaging_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    piecesPerCarton: integer('pieces_per_carton').notNull(),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
    effectiveTo: timestamp('effective_to', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('packaging_product_idx').on(table.productId, table.effectiveFrom),
    check('packaging_pieces_positive', sql`${table.piecesPerCarton} > 0`),
    // Une seule version ouverte par produit.
    uniqueIndex('packaging_open_version_uq')
      .on(table.productId)
      .where(sql`${table.effectiveTo} IS NULL`),
  ]
);

/** Historique des prix : le prix appliqué est mémorisé sur chaque ligne de vente. */
export const productPriceVersions = pgTable(
  'product_price_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    unit: stockUnitEnum('unit').notNull(),
    priceAmount: integer('price_amount').notNull(),
    currency: text('currency').notNull().default('FCFA'),
    reason: text('reason').notNull().default(''),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
    effectiveTo: timestamp('effective_to', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('price_amount_positive', sql`${table.priceAmount} > 0`),
    index('price_product_idx').on(table.productId, table.effectiveFrom),
    // Double tarification : une seule version OUVERTE par produit ET par unité.
    // Un tarif actif PIECE et un tarif actif KG coexistent simultanément ;
    // l'ancienne unicité par produit seul empêchait les deux prix d'exister.
    uniqueIndex('price_open_version_uq')
      .on(table.productId, table.unit)
      .where(sql`${table.effectiveTo} IS NULL`),
  ]
);

/** Seuils d'alerte configurables par produit et par établissement. */
export const productStockThresholds = pgTable(
  'product_stock_thresholds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    minQty: integer('min_qty').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('thresholds_product_site_uq').on(table.productId, table.siteId),
    check('threshold_non_negative', sql`${table.minQty} >= 0`),
  ]
);

/** Fournisseurs / provenances déclarés au port. */
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    origin: text('origin').notNull().default(''),
    contact: text('contact').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('suppliers_org_name_uq').on(table.organizationId, sql`lower(${table.name})`)]
);
