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
import { lotStatusEnum, stockUnitEnum, supplierDocumentTypeEnum, supplierReceiptStatusEnum } from './enums';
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

/**
 * Réceptions fournisseurs (Phase 4) — circuit de création actuel, distinct
 * des arrivages port historiques (`port_receipts`, lecture seule après
 * bascule d'interface). Une réception est d'abord enregistrée (quantités et
 * coûts d'achat déclarés par le responsable central ou le propriétaire),
 * puis VALIDÉE par le propriétaire seul : c'est la validation qui crée
 * atomiquement les lots, crédite les soldes et écrit les mouvements. Aucun
 * stock n'existe avant validation ; un refus ne crée rien.
 *
 * Les références `REC-…` proviennent d'une séquence PostgreSQL dédiée
 * (`supplier_receipt_seq`, migration 0011) — jamais d'un COUNT(*)+1.
 */
export const supplierReceipts = pgTable(
  'supplier_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    reference: text('reference').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    supplierNameSnapshot: text('supplier_name_snapshot').notNull(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    notes: text('notes').notNull().default(''),
    status: supplierReceiptStatusEnum('status').notNull().default('PENDING_OWNER_VALIDATION'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    validatedBy: uuid('validated_by').references(() => users.id, { onDelete: 'set null' }),
    validatedAt: timestamp('validated_at', { withTimezone: true }),
    validationNote: text('validation_note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('supplier_receipts_org_ref_uq').on(table.organizationId, table.reference),
    index('supplier_receipts_status_idx').on(table.organizationId, table.status, table.receivedAt),
    index('supplier_receipts_supplier_idx').on(table.supplierId, table.receivedAt),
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
    // Phase 4 : origine fournisseur du lot (réception validée par le OWNER).
    supplierReceiptId: uuid('supplier_receipt_id').references(() => supplierReceipts.id, {
      onDelete: 'set null',
    }),
    // Lien logique vers la ligne (le FK inverse ligne→lot porte l'intégrité ;
    // une FK lot→ligne créerait un cycle d'inférence dans ce module).
    supplierReceiptLineId: uuid('supplier_receipt_line_id'),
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

/** Lignes multilignes : quantités en cartons entiers par format, coût d'achat par carton déclaré. */
export const supplierReceiptLines = pgTable(
  'supplier_receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => supplierReceipts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    packagingVariantId: uuid('packaging_variant_id')
      .notNull()
      .references(() => productPackagingVariants.id, { onDelete: 'restrict' }),
    qtyCartons: integer('qty_cartons').notNull(),
    unitCostFcfa: integer('unit_cost_fcfa').notNull(),
    expiryDate: timestamp('expiry_date', { withTimezone: true }),
    lotId: uuid('lot_id').references(() => inventoryLots.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_receipt_line_qty_positive', sql`${table.qtyCartons} > 0`),
    check('supplier_receipt_line_cost_non_negative', sql`${table.unitCostFcfa} >= 0`),
    index('supplier_receipt_lines_receipt_idx').on(table.receiptId),
    index('supplier_receipt_lines_variant_idx').on(table.packagingVariantId),
  ]
);

/** Journal des transitions d'une réception fournisseur. */
export const supplierReceiptEvents = pgTable(
  'supplier_receipt_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => supplierReceipts.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull().default(''),
    action: text('action').notNull(),
    note: text('note').notNull().default(''),
    fromStatus: supplierReceiptStatusEnum('from_status'),
    toStatus: supplierReceiptStatusEnum('to_status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('supplier_receipt_events_receipt_idx').on(table.receiptId, table.createdAt)]
);

/**
 * Documents fournisseurs numérisés (Phase 5) : bordereaux et pièces
 * rattachées EXCLUSIVEMENT à une réception (ou, à terme, à une facture ou
 * un paiement de la Phase 6 — colonnes réservées, FK ajoutées alors).
 * Le binaire vit dans le bucket privé `supplier-documents` ; la base ne
 * conserve que les métadonnées et l'empreinte SHA-256 vérifiée côté
 * serveur. `version` forme une chaîne par (rattachement, type) : un
 * remplacement numérise une nouvelle version, jamais un écrasement.
 * `supplier_id` est dénormalisé (cohérence contrôlée par le service) pour
 * les requêtes par fournisseur. Un document annulé (`voided_at`) reste
 * consultable par le propriétaire comme preuve, barré dans l'interface.
 */
export const supplierDocuments = pgTable(
  'supplier_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    supplierReceiptId: uuid('supplier_receipt_id').references(() => supplierReceipts.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id'),
    paymentId: uuid('payment_id'),
    documentType: supplierDocumentTypeEnum('document_type').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    storageBucket: text('storage_bucket').notNull().default('supplier-documents'),
    storageKey: text('storage_key').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    version: integer('version').notNull().default(1),
    notes: text('notes').notNull().default(''),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    uploadedByName: text('uploaded_by_name').notNull().default(''),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => users.id, { onDelete: 'set null' }),
    voidReason: text('void_reason').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'supplier_document_single_link',
      sql`(((${table.supplierReceiptId} IS NOT NULL)::integer + (${table.invoiceId} IS NOT NULL)::integer + (${table.paymentId} IS NOT NULL)::integer) = 1)`
    ),
    check('supplier_document_size_positive', sql`${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 15000000`),
    check('supplier_document_sha256_format', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check('supplier_document_version_positive', sql`${table.version} >= 1`),
    index('supplier_documents_receipt_idx').on(table.organizationId, table.supplierReceiptId, table.createdAt),
    index('supplier_documents_supplier_idx').on(table.organizationId, table.supplierId, table.createdAt),
    index('supplier_documents_sha256_idx').on(table.organizationId, table.sha256),
    uniqueIndex('supplier_documents_receipt_version_uq')
      .on(table.organizationId, table.supplierReceiptId, table.documentType, table.version)
      .where(sql`${table.supplierReceiptId} IS NOT NULL`),
  ]
);
