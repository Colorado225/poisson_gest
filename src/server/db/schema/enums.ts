import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * PostgreSQL enum types.
 *
 * Stock units: `PIECE` and `KG` (historique, ventes antérieures à la bascule
 * carton) et `CARTON` (nouveau modèle commercial : cartons entiers uniquement,
 * Phase 1 de la migration cartons/fournisseurs). No `CUT` value exists
 * anywhere in the database, so a cut-fish stock can never be persisted: the
 * constraint is enforced by PostgreSQL itself.
 */
export const roleEnum = pgEnum('role', ['OWNER', 'CENTRAL_MANAGER', 'SELLER']);

export const siteTypeEnum = pgEnum('site_type', ['CENTRAL_WAREHOUSE', 'SHOP']);

export const stockUnitEnum = pgEnum('stock_unit', ['PIECE', 'KG', 'CARTON']);

export const stockMovementTypeEnum = pgEnum('stock_movement_type', [
  'SUPPLIER_ARRIVAL',
  'TRANSFER_DISPATCH',
  'TRANSFER_RECEIPT',
  'SALE',
  'RETURN_ACCEPTED',
  'INVENTORY_ADJUSTMENT_APPROVED',
  // Ouverture sécurisée d'un stock initial en cartons (Phase 2) : mouvement
  // explicite, jamais une réécriture des soldes existants.
  'OPENING_STOCK',
  // Réception fournisseur validée par le propriétaire (Phase 4) : crée les lots.
  'SUPPLIER_RECEIPT',
]);

export const lotStatusEnum = pgEnum('lot_status', ['AVAILABLE', 'DEPLETED', 'QUARANTINED']);

/**
 * Statut d'un carton physique traçable (migration 0022). Le carton est
 * l'unité indivisible de la chaîne logistique : il naît IN_STOCK à la
 * réception, passe IN_TRANSIT lors d'un transfert, SOLD à la vente, et peut
 * revenir en stock (RETURNED → IN_STOCK au remboursement) ou être déclaré
 * DAMAGED lors d'un ajustement d'inventaire approuvé.
 */
export const inventoryCartonStatusEnum = pgEnum('inventory_carton_status', [
  'IN_STOCK',
  'RESERVED',
  'IN_TRANSIT',
  'SOLD',
  'RETURNED',
  'DAMAGED',
  'MISSING',
]);

export const stockCountStatusEnum = pgEnum('stock_count_status', ['MATCHED', 'HAS_ANOMALIES']);

export const anomalySourceEnum = pgEnum('anomaly_source', [
  'DAILY_COUNT',
  'TRANSFER_DISCREPANCY',
  'SUPPLIER_ARRIVAL',
]);

export const anomalyStatusEnum = pgEnum('anomaly_status', [
  'PENDING_OWNER',
  'APPROVED_ADJUSTMENT',
  'REJECTED',
]);

export const replenishmentAlertTriggerEnum = pgEnum('replenishment_alert_trigger', [
  'LOW_STOCK',
  'OUT_OF_STOCK',
  'SELLER_SIGNAL',
]);

export const replenishmentAlertStatusEnum = pgEnum('replenishment_alert_status', [
  'ACTIVE',
  'CONVERTED',
  'RESOLVED',
]);

export const replenishmentStatusEnum = pgEnum('replenishment_status', [
  'ALERT_CREATED',
  'NEED_REVIEW',
  'PROPOSED_BY_CENTRAL',
  'PENDING_OWNER_APPROVAL',
  'APPROVED',
  'REJECTED',
  'PREPARING',
  'DISPATCHED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'COMPLETED',
  'CANCELLED',
  'DISCREPANCY',
  'EXPIRED',
]);

export const replenishmentDecisionEnum = pgEnum('replenishment_decision', [
  'APPROVE',
  'REJECT',
  'REQUEST_DETAILS',
  'CANCEL',
]);

export const transferStatusEnum = pgEnum('transfer_status', [
  'PREPARING',
  'DISPATCHED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'DISCREPANCY',
  'COMPLETED',
  'CANCELLED',
]);

export const supplierReceiptStatusEnum = pgEnum('supplier_receipt_status', [
  'PENDING_OWNER_VALIDATION',
  'VALIDATED',
  'REJECTED',
]);

/**
 * Types de documents fournisseurs numérisés (Phase 5). Le rattachement
 * facture/paiement est réservé à la Phase 6 : les types existent déjà pour
 * que l'historique soit homogène.
 */
export const supplierDocumentTypeEnum = pgEnum('supplier_document_type', [
  'DELIVERY_NOTE',
  'INVOICE',
  'PAYMENT_PROOF',
  'OTHER',
]);

export const supplierInvoiceStatusEnum = pgEnum('supplier_invoice_status', [
  'DRAFT',
  'VALIDATED',
  'PAID',
  'CANCELLED',
]);

export const supplierPaymentStatusEnum = pgEnum('supplier_payment_status', [
  'RECORDED',
  'CANCELLED',
]);

export const supplierPaymentMethodEnum = pgEnum('supplier_payment_method', [
  'CASH',
  'BANK_TRANSFER',
  'MOBILE_MONEY',
  'CHEQUE',
  'OTHER',
]);

/**
 * Journal de compte fournisseur (Phase 6) : montants signés — INVOICE
 * positif (dette envers le fournisseur), PAYMENT négatif (règlement),
 * ADJUSTMENT libre (annulations et corrections tracées). Le solde d'un
 * fournisseur est la somme de ses écritures ; le journal est immuable
 * (trigger 0001), toute correction est une écriture inverse.
 */
export const supplierAccountEntryTypeEnum = pgEnum('supplier_account_entry_type', [
  'INVOICE',
  'PAYMENT',
  'ADJUSTMENT',
]);

/** Nature d'un frais annexe de réception (Phase 7). */
export const supplierCostKindEnum = pgEnum('supplier_cost_kind', [
  'TRANSPORT',
  'CUSTOMS',
  'HANDLING',
  'COLD_STORAGE',
  'OTHER',
]);

/**
 * Traitement d'un frais annexe : CAPITALIZE le fait entrer dans le coût
 * des lots (unit_cost + lot_cost_components) ; EXPENSE le laisse en
 * charge de la période (visible en analytique, jamais dans les lots).
 */
export const supplierCostTreatmentEnum = pgEnum('supplier_cost_treatment', [
  'CAPITALIZE',
  'EXPENSE',
]);

/** Clé de ventilation d'un frais capitalisable entre lignes de réception. */
export const supplierCostAllocationMethodEnum = pgEnum('supplier_cost_allocation_method', [
  'BY_VALUE',
  'BY_CARTON',
  'EQUAL_LINES',
]);

export const discountTypeEnum = pgEnum('discount_type', ['PERCENTAGE', 'FIXED_AMOUNT']);

export const promotionStatusEnum = pgEnum('promotion_status', [
  'ACTIVE',
  'PAUSED',
  'EXHAUSTED',
  'ENDED',
  'SCHEDULED',
]);

export const promotionTargetKindEnum = pgEnum('promotion_target_kind', [
  'PRODUCT',
  'CATEGORY',
  'SITE',
]);

export const paymentMethodEnum = pgEnum('payment_method', ['CASH', 'MOBILE_MONEY']);

export const saleStatusEnum = pgEnum('sale_status', ['COMPLETED', 'REFUNDED']);

export const cashSessionStatusEnum = pgEnum('cash_session_status', ['OPEN', 'CLOSED']);

export const cashMovementTypeEnum = pgEnum('cash_movement_type', [
  'OPENING_FLOAT',
  'CASH_SALE',
  'MOBILE_MONEY_SALE',
  'CASH_OUT',
  'REFUND_OUT',
]);

export const expenseRecurrenceEnum = pgEnum('expense_recurrence', [
  'ONE_TIME',
  'WEEKLY',
  'MONTHLY',
  'QUARTERLY',
  'ANNUAL',
]);

export const allocationMethodEnum = pgEnum('allocation_method', [
  'DIRECT',
  'EQUAL',
  'REVENUE_SHARE',
  'CUSTOM',
]);

export const expenseStatusEnum = pgEnum('expense_status', ['VALIDATED', 'CANCELLED']);

export const recurringExpenseStatusEnum = pgEnum('recurring_expense_status', [
  'DUE',
  'UPCOMING',
  'PAID',
]);

export const notificationTypeEnum = pgEnum('notification_type', [
  'LOW_STOCK',
  'OUT_OF_STOCK',
  'SELLER_SIGNAL',
  'REPLENISHMENT_REQUEST',
  'REPLENISHMENT_APPROVED',
  'REPLENISHMENT_REJECTED',
  'TRANSFER_DISPATCHED',
  'TRANSFER_RECEIVED',
  'TRANSFER_DISCREPANCY',
  'STOCK_ANOMALY',
  'PROMO_ACTIVATED',
  'PROMO_LOW_QUOTA',
  'PROMO_EXHAUSTED',
  'CASH_CLOSED',
  'CASH_DISCREPANCY',
  'EXPENSE_DUE',
  'PRICE_UPDATED',
  'SUPPLIER_RECEIPT_PENDING',
  'SUPPLIER_RECEIPT_VALIDATED',
]);


/** Provenance conservatrice : une ancienne valeur nominale n’est jamais une pesée. */
export const cartonWeightSourceEnum = pgEnum('carton_weight_source', ['MEASURED', 'LEGACY_ESTIMATED']);
export const cartonDiscountBatchStatusEnum = pgEnum('carton_discount_batch_status', [
  'DRAFT', 'ACTIVE', 'PENDING_DESTINATION', 'PARTIALLY_CONSUMED', 'CONSUMED', 'STOPPED', 'EXPIRED',
]);
export const cartonDiscountAssignmentStatusEnum = pgEnum('carton_discount_assignment_status', [
  'ACTIVE', 'CONSUMED', 'CANCELLED',
]);
