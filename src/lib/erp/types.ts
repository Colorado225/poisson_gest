// Domain types for PoissonneriePro CI ERP
// Stock units: "PIECE" | "KG" (historique pré-bascule) et "CARTON" (nouveau
// modèle commercial : cartons entiers uniquement). Never "CUT".
// Weights for KG products are ALWAYS stored in integer grams.
// Currency values are ALWAYS integer FCFA (XOF).

export type Role = 'OWNER' | 'CENTRAL_MANAGER' | 'SELLER';

export type SiteType = 'CENTRAL_WAREHOUSE' | 'SHOP';

export type StockUnit = 'PIECE' | 'KG' | 'CARTON';

export type PaymentMethod = 'CASH' | 'MOBILE_MONEY';

export type Organization = {
  id: string;
  name: string;
  country: string;
  city: string;
  currency: 'FCFA';
  /** Raison sociale imprimée sur les documents de vente. */
  legalName: string;
  /** Numéro de compte contribuable (NCC). Vide = document non fiscal. */
  taxId: string;
  /** Registre du commerce et du crédit mobilier (RCCM). */
  tradeRegister: string;
  phone: string;
  address: string;
  /** Taux de TVA ivoirien appliqué aux prix TTC (0 = aucune mention de TVA). */
  vatRatePercent: number;
  receiptFooter: string;
  /** Bascule carton : null = modèle carton non activé (Phase 8). */
  cartonSalesActivatedAt: string | null;
};

export type Site = {
  id: string;
  organizationId: string;
  /** Code fonctionnel unique par organisation (ex. CENTRAL, SHOP_A, SHOP_B…). */
  code: string;
  name: string;
  type: SiteType;
  location: string;
  isActive: boolean;
  /** Phase 8 : bascule POS carton de cette boutique (null = non activée). */
  cartonSalesActivatedAt: string | null;
};

export type User = {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: Role;
  assignedSiteId: string | null; // null for OWNER (accesses all sites)
  isActive: boolean;
  passwordSalt?: string;
  passwordHash?: string;
  createdAt: string;
};

export type ProductCategory = {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  displayOrder: number;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
};

export type Product = {
  id: string;
  organizationId: string;
  categoryId: string;
  sku: string;
  name: string;
  description: string;
  /** Les nouveaux produits utilisent CARTON. Les autres valeurs décrivent uniquement l’historique. */
  stockUnit: StockUnit;
  /**
   * Poids physique moyen mesuré d'un poisson (grammes/pièce), configuré par
   * le propriétaire à partir des pesées réelles. Clé du rapprochement entre
   * l'unité de vente choisie (pièce/kg) et l'unité de stock canonique.
   * 0 = non configuré → les ventes dans l'autre unité sont refusées.
   */
  referenceWeightGramsPerPiece: number;
  imageUrl?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ProductPackagingVersion = {
  id: string;
  productId: string;
  piecesPerCarton: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
};

export type ProductPriceVersion = {
  id: string;
  productId: string;
  unit: StockUnit;
  priceAmountFcfa: number; // Price per PIECE or per KG (1000g)
  reason: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
};

/**
 * Format de carton d'un produit (variante commerciale et logistique).
 * Le poids net nominal est propre à chaque format ; le prix de vente est
 * attaché à la variante via CartonPriceVersion.
 */
export type PackagingVariant = {
  id: string;
  productId: string;
  sku: string;
  label: string;
  netWeightGrams: number;
  piecesCount: number | null;
  description: string;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

/** Version tarifaire d'un format de carton (prix FCFA strictement positif). */
export type CartonPriceVersion = {
  id: string;
  packagingVariantId: string;
  priceAmountFcfa: number;
  currency: string;
  reason: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
};

/**
 * Tarif de vente au kilogramme, versionné par produit (refonte cartons/kg).
 * Le tarif kg est la référence de valorisation : `Prix_carton = Poids_réel ×
 * Prix_kg`. Une nouvelle version ne réécrit jamais les ventes passées (chaque
 * ligne de vente fige son tarif kg et son poids réel).
 */
export type ProductKgPriceVersion = {
  id: string;
  productId: string;
  pricePerKgFcfa: number;
  currency: string;
  reason: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string | null;
  createdAt: string;
};

/** Statut d'un carton physique traçable. */
export type InventoryCartonStatus =
  | 'IN_STOCK'
  | 'RESERVED'
  | 'IN_TRANSIT'
  | 'SOLD'
  | 'RETURNED'
  | 'DAMAGED'
  | 'MISSING';

/**
 * Carton physique traçable : objet central du stock.
 * Le produit est la référence commerciale, le format (optionnel) le
 * regroupement nominal, et `netWeightGrams` la vérité physique — pesée à la
 * réception fournisseur puis préservée à l'identique pendant les transferts.
 */
export type InventoryCarton = {
  id: string;
  organizationId: string;
  productId: string;
  packagingVariantId: string | null;
  cartonReference: string;
  supplierReceiptId: string | null;
  inventoryLotId: string | null;
  netWeightGrams: number;
  weightSource: 'MEASURED' | 'LEGACY_ESTIMATED';
  weightVerifiedAt: string | null;
  weightVerifiedBy: string | null;
  currentSiteId: string;
  status: InventoryCartonStatus;
  receivedAt: string;
  soldAt: string | null;
  saleId: string | null;
  createdAt: string;
};

export type CartonInventoryCommand = {
  cartonId: string; siteId: string;
  action: 'WEIGH' | 'CONFIRM_PRESENT' | 'MARK_DAMAGED' | 'MARK_MISSING';
  expectedWeightGrams: number; expectedWeightSource: 'MEASURED' | 'LEGACY_ESTIMATED'; expectedStatus: 'IN_STOCK';
  weightGrams?: number; reason: string; evidence: string; idempotencyKey: string; confirmPhysicalCheck: true;
};
export type CartonInventoryEvent = {
  id: string; inventoryCartonId: string; siteId: string; action: string;
  oldWeightGrams: number; newWeightGrams: number; oldWeightSource: string; newWeightSource: string;
  oldStatus: string; newStatus: string; reason: string; evidence: string; actorId: string; createdAt: string;
};

/**
 * Agrégat de stock : nombre de cartons ET poids total — deux indicateurs
 * distincts, jamais confondus (« 10 cartons » ≠ « 175 kg »).
 */
export type CartonStockSummaryRow = {
  availableVerifiedCartons: number;
  /** Tous statuts confondus ; pas un stock commercialisable. */
  unverifiedCartons: number;
  missingCartons: number;
  missingWeightGrams: number;
  damagedCartons: number;
  damagedWeightGrams: number;
  reservedWeightGrams: number;
  inTransitWeightGrams: number;
  siteId: string;
  siteName: string;
  productId: string;
  productName: string;
  packagingVariantId: string | null;
  availableCartons: number;
  availableWeightGrams: number;
  reservedCartons: number;
  inTransitCartons: number;
  soldCartons: number;
  soldWeightGrams: number;
  averageCartonWeightGrams: number | null;
};

export type ProductStockThreshold = {
  id: string;
  productId: string;
  siteId: string;
  packagingVariantId: string | null; // null = seuil legacy du produit
  minQty: number; // pieces or grams depending on product.stockUnit (cartons si format)
  updatedBy: string;
  updatedAt: string;
};

export type Supplier = {
  id: string;
  name: string;
  code: string | null;
  origin: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  taxId: string;
  tradeRegister: string;
  paymentTerms: string;
  notes: string;
  isActive: boolean;
};

export type SupplierCostKind = 'TRANSPORT' | 'CUSTOMS' | 'HANDLING' | 'COLD_STORAGE' | 'OTHER';
export type SupplierCostTreatment = 'CAPITALIZE' | 'EXPENSE';
export type SupplierCostAllocationMethod = 'BY_VALUE' | 'BY_CARTON' | 'EQUAL_LINES';

export type ReceiptCostComponent = {
  id: string;
  receiptId: string;
  kind: SupplierCostKind;
  label: string;
  amountFcfa: number;
  treatment: SupplierCostTreatment;
  documentId: string | null;
  allocatedAt: string | null;
  allocationMethod: SupplierCostAllocationMethod | null;
  createdAt: string;
};

export type ReceiptLandedCost = {
  receiptId: string;
  purchaseFcfa: number;
  capitalizedFcfa: number;
  expensedFcfa: number;
  landedFcfa: number;
};

export type StockValuationRow = {
  packagingVariantId: string | null;
  productId: string;
  availableQty: number;
  valueFcfa: number;
};

export type CartonMarginRow = {
  packagingVariantId: string;
  qty: number;
  revenueFcfa: number;
  cogsFcfa: number;
  marginFcfa: number;
};

export type SupplierInvoiceStatus = 'DRAFT' | 'VALIDATED' | 'PAID' | 'CANCELLED';

export type SupplierInvoiceLine = {
  id: string;
  description: string;
  qty: number;
  unitPriceFcfa: number;
  lineTotalFcfa: number;
};

export type SupplierInvoiceReceiptAllocation = {
  receiptId: string;
  amountFcfa: number;
};

export type SupplierInvoice = {
  id: string;
  supplierId: string;
  reference: string;
  invoiceDate: string;
  dueDate: string | null;
  status: SupplierInvoiceStatus;
  netFcfa: number;
  taxFcfa: number;
  totalFcfa: number;
  paidFcfa: number;
  outstandingFcfa: number;
  notes: string;
  validatedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  lines: SupplierInvoiceLine[];
  allocations: SupplierInvoiceReceiptAllocation[];
};

export type SupplierPaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'MOBILE_MONEY' | 'CHEQUE' | 'OTHER';
export type SupplierPaymentStatus = 'RECORDED' | 'CANCELLED';

export type SupplierPaymentAllocation = {
  invoiceId: string;
  amountFcfa: number;
};

export type SupplierPayment = {
  id: string;
  supplierId: string;
  amountFcfa: number;
  method: SupplierPaymentMethod;
  paidAt: string;
  reference: string;
  notes: string;
  status: SupplierPaymentStatus;
  cancelReason: string;
  allocations: SupplierPaymentAllocation[];
};

export type SupplierAccountEntryType = 'INVOICE' | 'PAYMENT' | 'ADJUSTMENT';

export type SupplierAccountEntry = {
  id: string;
  supplierId: string;
  entryType: SupplierAccountEntryType;
  amountFcfa: number;
  label: string;
  invoiceId: string | null;
  paymentId: string | null;
  createdAt: string;
};

export type SupplierBalance = {
  supplierId: string;
  balanceFcfa: number;
};

export type SupplierReceiptStatus = 'PENDING_OWNER_VALIDATION' | 'VALIDATED' | 'REJECTED';

export type SupplierReceiptLine = {
  cartons?: { id: string; cartonReference: string; netWeightGrams: number; unitCostFcfa: number; inventoryCartonId: string | null }[];
  id: string;
  productId: string;
  packagingVariantId: string;
  qtyCartons: number;
  unitCostFcfa: number;
  expiryDate: string | null;
  lotId: string | null;
};

export type SupplierDocumentType = 'DELIVERY_NOTE' | 'INVOICE' | 'PAYMENT_PROOF' | 'OTHER';

/** Métadonnées d'un document numérisé (Phase 5) — jamais la clé de stockage ni le binaire. */
export type SupplierDocument = {
  id: string;
  supplierId: string;
  supplierReceiptId: string | null;
  invoiceId: string | null;
  paymentId: string | null;
  documentType: SupplierDocumentType;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  version: number;
  notes: string;
  uploadedByName: string;
  voidedAt: string | null;
  voidReason: string;
  createdAt: string;
};

export type SupplierReceipt = {
  id: string;
  reference: string;
  supplierId: string;
  supplierNameSnapshot: string;
  siteId: string;
  receivedAt: string;
  notes: string;
  status: SupplierReceiptStatus;
  createdBy: string;
  validatedBy: string | null;
  validatedAt: string | null;
  validationNote: string;
  lines: SupplierReceiptLine[];
};

export type SupplierArrival = {
  id: string;
  reference: string;
  supplierName: string;
  origin: string;
  receivedAt: string;
  siteId: string; // Always CENTRAL
  notes: string;
  createdBy: string;
  createdAt: string;
  lines: SupplierArrivalLine[];
};

export type SupplierArrivalLine = {
  id: string;
  receiptId: string;
  productId: string;
  packagingVariantId: string | null; // format carton (null = ancien circuit physique)
  cartonsReceived: number;
  packagingVersionId: string | null;
  piecesPerCartonSnapshot: number;
  theoreticalQty: number; // cartons déclarés (ancien circuit : pièces ou grammes)
  actualQty: number; // cartons comptés (ancien circuit : pièces/grammes) — ONLY this enters stock!
  discrepancyQty: number; // actual - theoretical
  measuredWeightGrams: number | null;
  unitCostFcfa: number; // cost per carton (ancien circuit : per PIECE or per KG)
  lotId: string;
  expiryDate: string | null;
};

export type InventoryLot = {
  id: string;
  lotCode: string;
  productId: string;
  siteId: string;
  packagingVariantId: string | null; // null = lot legacy PIECE/KG
  supplierReceiptId: string | null;
  supplierReceiptLineId: string | null;
  receiptId: string;
  receivedAt: string;
  expiryDate: string | null;
  unit: StockUnit;
  receivedQty: number; // pieces or grams
  availableQty: number; // pieces or grams
  totalWeightGrams: number | null; // poids réel des cartons physiques du lot
  unitCostFcfa: number; // per PIECE or per KG
  status: 'AVAILABLE' | 'DEPLETED' | 'QUARANTINED';
};

export type StockBalance = {
  siteId: string;
  productId: string;
  packagingVariantId: string | null; // null = solde legacy du produit
  availableQty: number; // pieces or grams
  inTransitQty: number; // incoming transfer in transit (on destination) or outgoing reserved
  reservedQty: number; // reserved at central for approved transfers
  // Poids réels (grammes) des cartons physiques correspondants — additifs et
  // distincts des quantités : jamais « 10 » pour « 175 kg ».
  availableWeightGrams: number;
  inTransitWeightGrams: number;
  reservedWeightGrams: number;
  lastCountAt: string | null;
  lastReceiptAt: string | null;
  lastOutAt: string | null;
};

export type StockMovementType =
  | 'SUPPLIER_ARRIVAL'
  | 'TRANSFER_DISPATCH'
  | 'TRANSFER_RECEIPT'
  | 'SALE'
  | 'RETURN_ACCEPTED'
  | 'INVENTORY_ADJUSTMENT_APPROVED'
  | 'OPENING_STOCK'
  | 'SUPPLIER_RECEIPT';

export type StockMovement = {
  id: string;
  productId: string;
  packagingVariantId: string | null;
  lotId: string | null;
  sourceSiteId: string | null;
  destinationSiteId: string | null;
  qty: number; // positive magnitude in product unit (pieces or grams)
  unit: StockUnit;
  type: StockMovementType;
  businessRef: string;
  note: string;
  createdBy: string;
  createdAt: string;
};

export type StockCountLine = {
  id: string;
  productId: string;
  packagingVariantId: string | null;
  theoreticalQty: number;
  physicalQty: number;
  discrepancyQty: number;
  comment: string;
};

export type StockCount = {
  id: string;
  siteId: string;
  countedAt: string;
  createdBy: string;
  status: 'MATCHED' | 'HAS_ANOMALIES';
  lines: StockCountLine[];
};

export type StockAnomaly = {
  id: string;
  siteId: string;
  productId: string;
  packagingVariantId: string | null;
  sourceType: 'DAILY_COUNT' | 'TRANSFER_DISCREPANCY' | 'SUPPLIER_ARRIVAL';
  sourceRef: string;
  theoreticalQty: number;
  observedQty: number;
  discrepancyQty: number;
  unit: StockUnit;
  explanation: string;
  status: 'PENDING_OWNER' | 'APPROVED_ADJUSTMENT' | 'REJECTED';
  resolutionNote: string;
  createdBy: string;
  createdAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
};

export type ReplenishmentStatus =
  | 'ALERT_CREATED'
  | 'NEED_REVIEW'
  | 'PROPOSED_BY_CENTRAL'
  | 'PENDING_OWNER_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'PREPARING'
  | 'DISPATCHED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'DISCREPANCY'
  | 'EXPIRED';

export type ReplenishmentAlert = {
  id: string;
  siteId: string;
  productId: string;
  packagingVariantId: string | null;
  triggerType: 'LOW_STOCK' | 'OUT_OF_STOCK' | 'SELLER_SIGNAL';
  urgency: 'NORMAL' | 'URGENT';
  indicatedQty: number | null;
  currentQtySnapshot: number;
  thresholdSnapshot: number;
  note: string;
  status: 'ACTIVE' | 'CONVERTED' | 'RESOLVED';
  createdBy: string;
  createdAt: string;
};

export type ReplenishmentEvent = {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  action: string;
  note: string;
  fromStatus: ReplenishmentStatus | null;
  toStatus: ReplenishmentStatus;
};

export type ReplenishmentRequest = {
  sourceSiteId: string | null;
  id: string;
  reference: string;
  targetSiteId: string; // SHOP_A or SHOP_B
  productId: string;
  packagingVariantId: string | null; // format de carton visé (null = legacy)
  unit: StockUnit;
  alertId: string | null;
  proposedQty: number;
  approvedQty: number | null;
  status: ReplenishmentStatus;
  reason: string;
  centralNote: string;
  ownerNote: string;
  proposedBy: string;
  proposedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  transferId: string | null;
  events: ReplenishmentEvent[];
};

export type TransferStatus =
  | 'PREPARING'
  | 'DISPATCHED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'DISCREPANCY'
  | 'COMPLETED'
  | 'CANCELLED';

export type TransferLotAllocation = {
  packagingVariantId: string | null;
  lotId: string;
  lotCode: string;
  qty: number;
  unitCostFcfa: number;
};

export type StockTransfer = {
  reservedCartons: { cartonId: string; reference: string; weightGrams: number; status: string; reservedAt: string | null; releasedAt: string | null; dispatchedAt: string | null }[];
  id: string;
  reference: string;
  replenishmentRequestId: string;
  sourceSiteId: string; // Always CENTRAL
  destinationSiteId: string; // SHOP_A or SHOP_B
  productId: string;
  packagingVariantId: string | null;
  unit: StockUnit;
  approvedQty: number;
  dispatchedQty: number;
  receivedQty: number;
  discrepancyQty: number; // dispatched - received (when received < dispatched)
  lotAllocations: TransferLotAllocation[];
  status: TransferStatus;
  dispatchedBy: string | null;
  dispatchedAt: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
  receiptNote: string;
  createdAt: string;
};

export type DiscountType = 'PERCENTAGE' | 'FIXED_AMOUNT';

export type PromotionStatus = 'ACTIVE' | 'PAUSED' | 'EXHAUSTED' | 'ENDED' | 'SCHEDULED';

export type PromotionQuotaAllocation = {
  productId: string;
  siteId: string;
  unit: StockUnit;
  initialQuota: number; // pieces or grams
  consumedQuota: number; // pieces or grams
  remainingQuota: number; // pieces or grams
};

export type PromotionUsage = {
  id: string;
  promotionId: string;
  saleId: string;
  saleLineId: string;
  productId: string;
  siteId: string;
  qty: number;
  unit: StockUnit;
  discountAmountFcfa: number;
  usedAt: string;
  reversed: boolean;
};

export type Promotion = {
  id: string;
  name: string;
  description: string;
  discountType: DiscountType;
  discountValue: number; // percentage (1..90) or fixed FCFA amount per unit (PIECE or KG)
  targetScope: 'PRODUCTS' | 'CATEGORY';
  targetProductIds: string[];
  targetCategoryId: string | null;
  targetSiteIds: string[];
  startsAt: string;
  endsAt: string | null;
  includeFutureRestocks: boolean;
  status: PromotionStatus;
  allocations: PromotionQuotaAllocation[];
  createdBy: string;
  createdAt: string;
};

export type SaleLotAllocation = {
  lotId: string;
  lotCode: string;
  qty: number;
  unitCostFcfa: number;
};

export type SaleLine = {
  id: string;
  productId: string;
  productNameSnapshot: string;
  // Phase 3 : format de carton vendu et ses instantanés (null = ligne legacy).
  packagingVariantId: string | null;
  packagingSkuSnapshot: string;
  packagingLabelSnapshot: string;
  netWeightGramsSnapshot: number | null;
  packagingPriceVersionId: string | null;
  unit: StockUnit;
  qty: number; // pieces or grams
  normalUnitPriceFcfa: number;
  promotionId: string | null;
  promotionNameSnapshot: string | null;
  discountPerUnitFcfa: number;
  finalUnitPriceFcfa: number;
  lineTotalNormalFcfa: number;
  lineDiscountTotalFcfa: number;
  lineTotalFcfa: number;
  cogsFcfa: number; // calculated from exact allocated lot costs
  lotAllocations: SaleLotAllocation[];
};

export type Sale = {
  id: string;
  reference: string;
  siteId: string;
  sellerId: string;
  cashSessionId: string;
  paymentMethod: PaymentMethod;
  subtotalNormalFcfa: number;
  discountTotalFcfa: number;
  netTotalFcfa: number;
  totalCogsFcfa: number;
  status: 'COMPLETED' | 'REFUNDED';
  refundReason: string | null;
  refundedAt: string | null;
  idempotencyKey: string;
  createdAt: string;
  lines: SaleLine[];
};

export type CashMovement = {
  id: string;
  sessionId: string;
  type: 'OPENING_FLOAT' | 'CASH_SALE' | 'MOBILE_MONEY_SALE' | 'CASH_OUT' | 'REFUND_OUT';
  amountFcfa: number;
  reference: string;
  note: string;
  createdBy: string;
  createdAt: string;
};

export type CashSession = {
  id: string;
  siteId: string;
  sellerId: string;
  status: 'OPEN' | 'CLOSED';
  openingFloatFcfa: number;
  expectedCashFcfa: number;
  mobileMoneyTotalFcfa: number;
  countedCashFcfa: number | null;
  discrepancyFcfa: number | null;
  openingNote: string;
  closingNote: string;
  openedAt: string;
  closedAt: string | null;
  movements: CashMovement[];
};

export type ExpenseCategory = {
  id: string;
  name: string;
  isActive: boolean;
};

export type ExpenseRecurrence = 'ONE_TIME' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';

export type AllocationMethod = 'DIRECT' | 'EQUAL' | 'REVENUE_SHARE' | 'CUSTOM';

export type ExpenseAllocation = {
  siteId: string;
  amountFcfa: number;
  percentage: number;
};

export type RecurringExpenseTemplate = {
  id: string;
  title: string;
  categoryId: string;
  siteScope: string; // siteId or "COMPANY"
  plannedAmountFcfa: number;
  recurrence: Exclude<ExpenseRecurrence, 'ONE_TIME'>;
  nextDueDate: string;
  lastPaidDate: string | null;
  status: 'DUE' | 'UPCOMING' | 'PAID';
  allocationMethod: AllocationMethod;
};

export type Expense = {
  id: string;
  title: string;
  categoryId: string;
  siteScope: string; // siteId or "COMPANY"
  amountFcfa: number;
  date: string;
  paymentMethod: PaymentMethod;
  reference: string;
  notes: string;
  status: 'VALIDATED' | 'CANCELLED';
  allocationMethod: AllocationMethod;
  allocations: ExpenseAllocation[];
  recurringTemplateId: string | null;
  createdBy: string;
  createdAt: string;
};

export type Message = {
  id: string;
  senderId: string;
  recipientScope: 'ALL' | 'CENTRAL' | 'SHOP_A' | 'SHOP_B' | string;
  subject: string;
  body: string;
  createdAt: string;
  readByUserIds: string[];
};

export type AppNotification = {
  id: string;
  type:
    | 'LOW_STOCK'
    | 'OUT_OF_STOCK'
    | 'SELLER_SIGNAL'
    | 'REPLENISHMENT_REQUEST'
    | 'REPLENISHMENT_APPROVED'
    | 'REPLENISHMENT_REJECTED'
    | 'TRANSFER_DISPATCHED'
    | 'TRANSFER_RECEIVED'
    | 'TRANSFER_DISCREPANCY'
    | 'STOCK_ANOMALY'
    | 'PROMO_ACTIVATED'
    | 'PROMO_LOW_QUOTA'
    | 'PROMO_EXHAUSTED'
    | 'CASH_CLOSED'
    | 'CASH_DISCREPANCY'
    | 'EXPENSE_DUE'
    | 'PRICE_UPDATED'
    | 'SUPPLIER_RECEIPT_PENDING'
    | 'SUPPLIER_RECEIPT_VALIDATED';
  title: string;
  description: string;
  targetRoles: Role[];
  targetSiteId: string | null;
  businessRef: string | null;
  createdAt: string;
  readByUserIds: string[];
};

export type AuditLog = {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: Role;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  siteId: string | null;
  createdAt: string;
};

export type ErpDatabaseState = {
  version: number;
  organization: Organization;
  sites: Site[];
  users: User[];
  categories: ProductCategory[];
  products: Product[];
  packagingVersions: ProductPackagingVersion[];
  priceVersions: ProductPriceVersion[];
  packagingVariants: PackagingVariant[];
  cartonPriceVersions: CartonPriceVersion[];
  /** Tarifs au kilogramme versionnés (refonte cartons/kg). */
  kgPriceVersions: ProductKgPriceVersion[];
  /** Cartons physiques traçables (périmètre de l'acteur). */
  inventoryCartons: InventoryCarton[];
  cartonInventoryEvents: CartonInventoryEvent[];
  /** Agrégats cartons + poids par établissement/produit/format. */
  cartonStock: CartonStockSummaryRow[];
  thresholds: ProductStockThreshold[];
  suppliers: Supplier[];
  supplierArrivals: SupplierArrival[];
  supplierReceipts: SupplierReceipt[];
  supplierDocuments: SupplierDocument[];
  supplierInvoices: SupplierInvoice[];
  supplierPayments: SupplierPayment[];
  supplierAccountEntries: SupplierAccountEntry[];
  supplierBalances: SupplierBalance[];
  receiptCostComponents: ReceiptCostComponent[];
  receiptLandedCosts: ReceiptLandedCost[];
  stockValuation: StockValuationRow[];
  cartonMargins: CartonMarginRow[];
  lots: InventoryLot[];
  balances: StockBalance[];
  movements: StockMovement[];
  stockCounts: StockCount[];
  anomalies: StockAnomaly[];
  alerts: ReplenishmentAlert[];
  replenishmentRequests: ReplenishmentRequest[];
  transfers: StockTransfer[];
  promotions: Promotion[];
  promotionUsages: PromotionUsage[];
  sales: Sale[];
  cashSessions: CashSession[];
  expenseCategories: ExpenseCategory[];
  recurringExpenses: RecurringExpenseTemplate[];
  expenses: Expense[];
  messages: Message[];
  notifications: AppNotification[];
  auditLogs: AuditLog[];
  idempotencyKeys: string[];
};

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/** Nouveau contrat commercial : quantité et poids ne partagent jamais le même champ. */
export type CartonQuantity = { unit: 'CARTON'; count: number };
export type CartonDiscountBatch = {
  id: string; organizationId: string; name: string; reason: string;
  discountType: 'PERCENTAGE' | 'FIXED_AMOUNT'; discountValue: number;
  sourceSiteId: string; targetSiteId: string; startsAt: string; endsAt: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PENDING_DESTINATION' | 'PARTIALLY_CONSUMED' | 'CONSUMED' | 'STOPPED' | 'EXPIRED';
  createdBy: string; createdAt: string; updatedAt: string;
};
export type CartonDiscountAssignment = {
  id: string; organizationId: string; discountBatchId: string; inventoryCartonId: string;
  targetSiteId: string; status: 'ACTIVE' | 'CONSUMED' | 'CANCELLED';
  appliedAt: string; consumedAt: string | null; cancelledAt: string | null; createdAt: string;
};
