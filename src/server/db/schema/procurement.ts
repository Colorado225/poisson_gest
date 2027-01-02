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
  lotStatusEnum,
  stockUnitEnum,
  supplierAccountEntryTypeEnum,
  supplierCostAllocationMethodEnum,
  supplierCostKindEnum,
  supplierCostTreatmentEnum,
  supplierDocumentTypeEnum,
  supplierInvoiceStatusEnum,
  supplierPaymentMethodEnum,
  supplierPaymentStatusEnum,
  supplierReceiptStatusEnum,
} from './enums';
import { organizations, sites, users } from './organization';
import { productPackagingVariants, productPackagingVersions, products, suppliers } from './catalog';

/** Arrivages fournisseur : réceptions physiques (module Arrivages). */
export const supplierArrivals = pgTable(
  'supplier_arrivals',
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
    uniqueIndex('supplier_arrivals_org_ref_uq').on(table.organizationId, table.reference),
    index('supplier_arrivals_received_idx').on(table.receivedAt),
  ]
);

/**
 * Lignes de réception : la quantité théorique (cartons × pièces) et la quantité
 * physique sont stockées séparément. Seule la quantité physique entre en stock.
 */
export const supplierArrivalLines = pgTable(
  'supplier_arrival_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => supplierArrivals.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    unit: stockUnitEnum('unit').notNull(),
    cartonsReceived: integer('cartons_received').notNull().default(0),
    packagingVariantId: uuid('packaging_variant_id').references(
      () => productPackagingVariants.id,
      { onDelete: 'set null' }
    ),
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
    index('supplier_arrival_lines_product_idx').on(table.productId),
  ]
);

/**
 * Réceptions fournisseurs (Phase 4) — circuit de création actuel, distinct
 * des arrivages fournisseur (`supplier_arrivals`, lecture seule après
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
    receiptId: uuid('receipt_id').references(() => supplierArrivals.id, { onDelete: 'set null' }),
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
    // Migration 0022 : poids total réel des cartons physiques du lot
    // (grammes entiers, NULL = lot legacy sans pesée individuelle).
    totalWeightGrams: integer('total_weight_grams'),
    status: lotStatusEnum('status').notNull().default('AVAILABLE'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('inventory_lots_code_uq').on(table.organizationId, table.lotCode),
    index('inventory_lots_product_site_idx').on(table.productId, table.siteId),
    index('inventory_lots_variant_idx').on(table.productId, table.siteId, table.packagingVariantId),
    check('lot_qty_non_negative', sql`${table.availableQty} >= 0 AND ${table.receivedQty} >= 0`),
    check('lot_cost_non_negative', sql`${table.unitCost} >= 0`),
    check('lot_weight_non_negative', sql`${table.totalWeightGrams} IS NULL OR ${table.totalWeightGrams} >= 0`),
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
    invoiceId: uuid('invoice_id').references(() => supplierInvoices.id, { onDelete: 'restrict' }),
    paymentId: uuid('payment_id').references(() => supplierPayments.id, { onDelete: 'restrict' }),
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
    uniqueIndex('supplier_documents_invoice_version_uq')
      .on(table.organizationId, table.invoiceId, table.documentType, table.version)
      .where(sql`${table.invoiceId} IS NOT NULL`),
    uniqueIndex('supplier_documents_payment_version_uq')
      .on(table.organizationId, table.paymentId, table.documentType, table.version)
      .where(sql`${table.paymentId} IS NOT NULL`),
  ]
);

/**
 * Factures fournisseurs (Phase 6). Une facture est saisie en BROUILLON
 * avec ses lignes et ses ventilations optionnelles vers les réceptions
 * VALIDÉES du même fournisseur ; la validation du propriétaire écrit
 * l'entrée INVOICE du journal fournisseur (dette). Les montants sont en
 * FCFA entiers : total = net (somme des lignes) + taxe. Le statut PAID
 * est maintenu par les paiements (couverture complète). Jamais de
 * modification après validation : annuler/corriger passe par le journal.
 */
export const supplierInvoices = pgTable(
  'supplier_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    reference: text('reference').notNull(),
    invoiceDate: timestamp('invoice_date', { withTimezone: true }).notNull(),
    dueDate: timestamp('due_date', { withTimezone: true }),
    status: supplierInvoiceStatusEnum('status').notNull().default('DRAFT'),
    netFcfa: integer('net_fcfa').notNull(),
    taxFcfa: integer('tax_fcfa').notNull().default(0),
    totalFcfa: integer('total_fcfa').notNull(),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    validatedBy: uuid('validated_by').references(() => users.id, { onDelete: 'set null' }),
    validatedAt: timestamp('validated_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id, { onDelete: 'set null' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_invoice_amounts_non_negative', sql`${table.netFcfa} >= 0 AND ${table.taxFcfa} >= 0 AND ${table.totalFcfa} >= 0`),
    check('supplier_invoice_total_is_net_plus_tax', sql`${table.totalFcfa} = ${table.netFcfa} + ${table.taxFcfa}`),
    uniqueIndex('supplier_invoices_org_supplier_ref_uq')
      .on(table.organizationId, table.supplierId, sql`lower(${table.reference})`),
    index('supplier_invoices_supplier_idx').on(table.organizationId, table.supplierId, table.invoiceDate),
    index('supplier_invoices_status_idx').on(table.organizationId, table.status, table.dueDate),
  ]
);

export const supplierInvoiceLines = pgTable(
  'supplier_invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'cascade' }),
    description: text('description').notNull(),
    qty: integer('qty').notNull().default(1),
    unitPriceFcfa: integer('unit_price_fcfa').notNull(),
    lineTotalFcfa: integer('line_total_fcfa').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_invoice_line_qty_positive', sql`${table.qty} > 0`),
    check('supplier_invoice_line_amounts_non_negative', sql`${table.unitPriceFcfa} >= 0 AND ${table.lineTotalFcfa} >= 0`),
    check('supplier_invoice_line_total_is_qty_times_price', sql`${table.lineTotalFcfa} = ${table.qty} * ${table.unitPriceFcfa}`),
    index('supplier_invoice_lines_invoice_idx').on(table.invoiceId),
  ]
);

/** Ventilation d'une facture vers les réceptions VALIDÉES du même fournisseur. */
export const supplierInvoiceReceiptAllocations = pgTable(
  'supplier_invoice_receipt_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'cascade' }),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => supplierReceipts.id, { onDelete: 'restrict' }),
    amountFcfa: integer('amount_fcfa').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_invoice_receipt_allocation_positive', sql`${table.amountFcfa} > 0`),
    uniqueIndex('supplier_invoice_receipt_allocations_uq').on(table.invoiceId, table.receiptId),
    index('supplier_invoice_receipt_allocations_receipt_idx').on(table.receiptId),
  ]
);

/**
 * Paiements fournisseurs (Phase 6) : sorties de fonds enregistrées par le
 * propriétaire, ventilées sur les factures VALIDÉES du même fournisseur.
 * L'annulation écrit une écriture inverse ADJUSTMENT au journal ; les
 * ventilations d'un paiement annulé ne comptent plus dans les restes dus.
 */
export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    amountFcfa: integer('amount_fcfa').notNull(),
    method: supplierPaymentMethodEnum('method').notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }).notNull(),
    reference: text('reference').notNull().default(''),
    notes: text('notes').notNull().default(''),
    status: supplierPaymentStatusEnum('status').notNull().default('RECORDED'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    cancelledBy: uuid('cancelled_by').references(() => users.id, { onDelete: 'set null' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_payment_amount_positive', sql`${table.amountFcfa} > 0`),
    index('supplier_payments_supplier_idx').on(table.organizationId, table.supplierId, table.paidAt),
  ]
);

export const supplierPaymentAllocations = pgTable(
  'supplier_payment_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => supplierPayments.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => supplierInvoices.id, { onDelete: 'restrict' }),
    amountFcfa: integer('amount_fcfa').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_payment_allocation_positive', sql`${table.amountFcfa} > 0`),
    uniqueIndex('supplier_payment_allocations_uq').on(table.paymentId, table.invoiceId),
    index('supplier_payment_allocations_invoice_idx').on(table.invoiceId),
  ]
);

/**
 * Journal de compte fournisseur — APPEND-ONLY (trigger
 * `supplier_account_entries_immutable` issu de 0001, ajouté en
 * migration 0015). Une écriture par fait générateur : validation de
 * facture (+total), paiement (-montant), ajustement/annulation (±).
 * Le solde dû au fournisseur = SUM(amount_fcfa).
 */
export const supplierAccountEntries = pgTable(
  'supplier_account_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    entryType: supplierAccountEntryTypeEnum('entry_type').notNull(),
    amountFcfa: integer('amount_fcfa').notNull(),
    label: text('label').notNull(),
    invoiceId: uuid('invoice_id').references(() => supplierInvoices.id, { onDelete: 'restrict' }),
    paymentId: uuid('payment_id').references(() => supplierPayments.id, { onDelete: 'restrict' }),
    receiptId: uuid('receipt_id').references(() => supplierReceipts.id, { onDelete: 'restrict' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_account_entry_amount_non_zero', sql`${table.amountFcfa} <> 0`),
    index('supplier_account_entries_supplier_idx').on(table.organizationId, table.supplierId, table.createdAt),
  ]
);

/**
 * Composantes de coût d'une réception fournisseur (Phase 7) : frais
 * annexes réels (transport, douane, manutention, froid…) rattachés à la
 * réception, éventuellement justifiés par un document numérisé.
 * CAPITALIZE → ventilé dans les lots (allocations + lot_cost_components
 * + unit_cost) ; EXPENSE → charge de période suivie en analytique.
 */
export const supplierReceiptCostComponents = pgTable(
  'supplier_receipt_cost_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => supplierReceipts.id, { onDelete: 'restrict' }),
    kind: supplierCostKindEnum('kind').notNull(),
    label: text('label').notNull(),
    amountFcfa: integer('amount_fcfa').notNull(),
    treatment: supplierCostTreatmentEnum('treatment').notNull(),
    documentId: uuid('document_id').references(() => supplierDocuments.id, { onDelete: 'set null' }),
    allocatedAt: timestamp('allocated_at', { withTimezone: true }),
    allocationMethod: supplierCostAllocationMethodEnum('allocation_method'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_cost_component_amount_positive', sql`${table.amountFcfa} > 0`),
    index('supplier_cost_components_receipt_idx').on(table.organizationId, table.receiptId, table.createdAt),
  ]
);

/**
 * Ventilation d'une composante capitalisable vers une ligne de réception
 * (et son lot) : montants exacts en FCFA (arrondi largest-remainder côté
 * service), somme des ventilations = montant de la composante.
 */
export const supplierReceiptCostAllocations = pgTable(
  'supplier_receipt_cost_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    componentId: uuid('component_id')
      .notNull()
      .references(() => supplierReceiptCostComponents.id, { onDelete: 'cascade' }),
    receiptLineId: uuid('receipt_line_id')
      .notNull()
      .references(() => supplierReceiptLines.id, { onDelete: 'restrict' }),
    lotId: uuid('lot_id')
      .notNull()
      .references(() => inventoryLots.id, { onDelete: 'restrict' }),
    amountFcfa: integer('amount_fcfa').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_cost_allocation_non_negative', sql`${table.amountFcfa} >= 0`),
    uniqueIndex('supplier_cost_allocations_uq').on(table.componentId, table.receiptLineId),
    index('supplier_cost_allocations_lot_idx').on(table.lotId),
  ]
);

/**
 * Pesées individuelles déclarées sur une réception fournisseur (migration
 * 0022) : un carton physique = une ligne, avec son poids réel pesé à la
 * réception. La validation propriétaire crée les cartons physiques
 * correspondants (inventory_cartons) ; une pesée manquante bloque désormais
 * la validation. Aucun poids nominal ne remplace une pesée.
 */
export const supplierReceiptCartons = pgTable(
  'supplier_receipt_cartons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => supplierReceipts.id, { onDelete: 'cascade' }),
    lineId: uuid('line_id')
      .notNull()
      .references(() => supplierReceiptLines.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    packagingVariantId: uuid('packaging_variant_id').references(() => productPackagingVariants.id, {
      onDelete: 'restrict',
    }),
    cartonReference: text('carton_reference').notNull(),
    netWeightGrams: integer('net_weight_grams').notNull(),
    unitCostFcfa: integer('unit_cost_fcfa').notNull().default(0),
    inventoryCartonId: uuid('inventory_carton_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('supplier_receipt_carton_weight_positive', sql`${table.netWeightGrams} > 0`),
    check('supplier_receipt_carton_cost_non_negative', sql`${table.unitCostFcfa} >= 0`),
    index('supplier_receipt_cartons_receipt_idx').on(table.receiptId),
  ]
);
