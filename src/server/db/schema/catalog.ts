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

/**
 * Variantes commerciales d'un produit : les formats de cartons (Phase 1 de la
 * migration cartons/fournisseurs). Un même poisson peut être vendu en plusieurs
 * formats indépendants (ex. tilapia 12 kg et 15 kg), chacun avec son propre
 * stock (Phase 2) et son propre prix. Une modification importante de poids
 * nominal crée une NOUVELLE variante : les anciennes lignes ne sont jamais
 * réécrites.
 */
export const productPackagingVariants = pgTable(
  'product_packaging_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    sku: text('sku').notNull(),
    label: text('label').notNull(),
    netWeightGrams: integer('net_weight_grams').notNull(),
    piecesCount: integer('pieces_count'),
    description: text('description').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Référence commerciale unique dans l'organisation (insensible à la casse).
    uniqueIndex('packaging_variants_org_sku_uq').on(table.organizationId, sql`lower(${table.sku})`),
    // Support des FK composites garantissant « la variante appartient au produit ».
    uniqueIndex('packaging_variants_id_product_uq').on(table.id, table.productId),
    check('packaging_variant_weight_positive', sql`${table.netWeightGrams} > 0`),
    check('packaging_variant_pieces_positive', sql`${table.piecesCount} IS NULL OR ${table.piecesCount} > 0`),
    index('packaging_variants_product_idx').on(table.productId, table.isActive),
  ]
);

/**
 * Versions tarifaires PAR FORMAT de carton : le prix de vente est désormais
 * attaché à la variante. Une seule version ouverte par variante, les versions
 * clôturées restent consultables et les anciennes ventes ne changent jamais.
 */
export const productPackagingPriceVersions = pgTable(
  'product_packaging_price_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    packagingVariantId: uuid('packaging_variant_id')
      .notNull()
      .references(() => productPackagingVariants.id, { onDelete: 'restrict' }),
    priceAmount: integer('price_amount').notNull(),
    currency: text('currency').notNull().default('FCFA'),
    reason: text('reason').notNull().default(''),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
    effectiveTo: timestamp('effective_to', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('carton_price_positive', sql`${table.priceAmount} > 0`),
    uniqueIndex('carton_price_open_version_uq')
      .on(table.packagingVariantId)
      .where(sql`${table.effectiveTo} IS NULL`),
    index('carton_price_effective_idx').on(table.packagingVariantId, table.effectiveFrom),
  ]
);

/**
 * Versions tarifaires AU KILOGRAMME, par produit (migration 0022) : le prix
 * de vente d'un carton physique = son poids réel × ce tarif. Une seule
 * version ouverte par produit ; les versions clôturées restent consultables
 * et les anciennes ventes ne changent jamais. Le prix par carton
 * (product_packaging_price_versions) reste le repli pour les produits sans
 * tarif kg publié — dès qu'un tarif kg est applicable, il prime.
 */
export const productKgPriceVersions = pgTable(
  'product_kg_price_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    pricePerKgFcfa: integer('price_per_kg_fcfa').notNull(),
    currency: text('currency').notNull().default('FCFA'),
    reason: text('reason').notNull().default(''),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).notNull().defaultNow(),
    effectiveTo: timestamp('effective_to', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('kg_price_positive', sql`${table.pricePerKgFcfa} > 0`),
    uniqueIndex('kg_price_open_version_uq')
      .on(table.productId)
      .where(sql`${table.effectiveTo} IS NULL`),
    index('kg_price_effective_idx').on(table.productId, table.effectiveFrom),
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
    // Phase 2 : seuil par format (NULL = seuil legacy du produit entier, dans
    // l'unité canonique historique ; non-NULL = seuil en nombre de cartons).
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'cascade',
    }),
    minQty: integer('min_qty').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('thresholds_legacy_uq')
      .on(table.productId, table.siteId)
      .where(sql`${table.packagingVariantId} IS NULL`),
    uniqueIndex('thresholds_carton_uq')
      .on(table.productId, table.siteId, table.packagingVariantId)
      .where(sql`${table.packagingVariantId} IS NOT NULL`),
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
    // Phase 4 : fiche fournisseur externe (aucun compte utilisateur lié).
    // `code` optionnel unique par organisation (insensible à la casse) ;
    // NCC/RCCM et conditions de paiement restent informatifs à ce stade.
    code: text('code'),
    origin: text('origin').notNull().default(''),
    contact: text('contact').notNull().default(''),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    address: text('address').notNull().default(''),
    taxId: text('tax_id').notNull().default(''),
    tradeRegister: text('trade_register').notNull().default(''),
    paymentTerms: text('payment_terms').notNull().default(''),
    notes: text('notes').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('suppliers_org_name_uq').on(table.organizationId, sql`lower(${table.name})`),
    uniqueIndex('suppliers_org_code_uq')
      .on(table.organizationId, sql`lower(${table.code})`)
      .where(sql`${table.code} IS NOT NULL AND ${table.code} <> ''`),
  ]
);
