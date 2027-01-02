'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { executeCommand, type CommandResponse } from '@/server/actions/erp.actions';
import { signOutAction } from '@/server/actions/auth.actions';
import type {
  AllocationMethod,
  CartonInventoryCommand,
  DiscountType,
  ErpDatabaseState,
  ExpenseRecurrence,
  PaymentMethod,
  Role,
  Sale,
  SiteType,
  StockUnit,
  User,
} from './types';

const THEME_KEY = 'poissonneriepro_ci_theme';

export type ToastMessage = {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
};

type MutationMeta = { success: string };

type ErpContextValue = {
  state: ErpDatabaseState;
  currentUser: User;
  theme: 'light' | 'dark';
  toasts: ToastMessage[];
  pending: boolean;
  dismissToast: (id: string) => void;
  notifyToast: (type: ToastMessage['type'], message: string) => void;
  toggleTheme: () => void;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;

  getSiteName: (siteId: string | null | undefined) => string;
  getUserName: (userId: string | null | undefined) => string;
  getProductName: (productId: string) => string;
  getActivePrice: (productId: string, unit?: StockUnit) => number;
  getActivePrices: (productId: string) => { PIECE: number; KG: number };
  unreadNotificationsCount: number;
  unreadMessagesCount: number;

  createCategory: (input: { name: string; description?: string }) => Promise<boolean>;
  updateCategory: (input: { categoryId: string; name: string; description?: string }) => Promise<boolean>;
  toggleCategoryActive: (categoryId: string) => Promise<boolean>;
  createProduct: (input: {
    categoryId: string;
    sku: string;
    name: string;
    description?: string;
    stockUnit?: 'CARTON';
  }) => Promise<boolean>;
  updateProduct: (input: {
    productId: string;
    categoryId: string;
    sku: string;
    name: string;
    description?: string;
  }) => Promise<boolean>;
  toggleProductActive: (productId: string) => Promise<boolean>;
  updatePrice: (input: {
    productId: string;
    reason: string;
    /** Double tarifaire : chaque prix fourni différemment crée sa version. */
    priceByPieceFcfa?: number;
    priceByKgFcfa?: number;
    referenceWeightGramsPerPiece?: number;
    /** Compat ancien format (un seul tarif, unité optionnelle). */
    priceAmountFcfa?: number;
    unit?: StockUnit;
  }) => Promise<boolean>;
  createPackagingVariant: (input: {
    productId: string;
    sku: string;
    label: string;
    netWeightGrams: number;
    description?: string;
  }) => Promise<boolean>;
  updatePackagingVariant: (input: {
    variantId: string;
    label?: string;
    description?: string;
  }) => Promise<boolean>;
  togglePackagingVariant: (variantId: string) => Promise<boolean>;
  updateCartonPrice: (input: {
    packagingVariantId: string;
    priceAmount: number;
    reason?: string;
  }) => Promise<boolean>;
  updateThreshold: (input: { siteId: string; productId: string; packagingVariantId?: string | null; minQty: number }) => Promise<boolean>;
  recordSupplierArrival: (input: {
    supplierName: string;
    origin: string;
    packagingVariantId: string;
    cartonsReceived: number;
    cartonsCounted: number;
    unitCostFcfa: number;
    expiryDate?: string | null;
    notes?: string;
  }) => Promise<boolean>;
  recordCartonInventoryEvent: (input: CartonInventoryCommand) => Promise<boolean>;
  recordOpeningStock: (input: {
    siteId: string;
    packagingVariantId: string;
    qty: number;
    unitCostFcfa: number;
    cartonWeightsGrams: number[];
    confirmMeasuredWeights: true;
    idempotencyKey: string;
    expiryDate?: string;
    note: string;
  }) => Promise<boolean>;
  recordDailyCount: (input: {
    siteId: string;
    productId: string;
    packagingVariantId?: string | null;
    physicalQty: number;
    comment: string;
  }) => Promise<boolean>;
  resolveAnomaly: (input: {
    anomalyId: string;
    decision: 'APPROVE_ADJUSTMENT' | 'REJECT';
    note: string;
  }) => Promise<boolean>;
  createSellerSignal: (input: {
    productId: string;
    packagingVariantId?: string | null;
    siteId: string;
    urgency: 'NORMAL' | 'URGENT';
    indicatedQty?: number | null;
    note: string;
  }) => Promise<boolean>;
  proposeReplenishment: (input: {
    targetSiteId: string;
    productId: string;
    packagingVariantId?: string | null;
    proposedQty: number;
    alertId?: string | null;
    reason: string;
    centralNote?: string;
  }) => Promise<boolean>;
  decideReplenishment: (input: {
    requestId: string;
    decision: 'APPROVE' | 'REJECT';
    cartonIds?: string[];
    approvedQty?: number;
    ownerNote?: string;
  }) => Promise<boolean>;
  cancelReplenishment: (input: { requestId: string; ownerNote?: string }) => Promise<boolean>;
  payRecurringExpense: (input: {
    templateId: string;
    amountFcfa?: number;
    paymentMethod?: 'CASH' | 'MOBILE_MONEY';
    note?: string;
  }) => Promise<boolean>;
  dispatchTransfer: (input: { transferId: string; cartonIds: string[]; note?: string }) => Promise<boolean>;
  receiveTransfer: (input: { transferId: string; receivedQty: number; note?: string }) => Promise<boolean>;
  createPromotion: (input: {
    name: string;
    description: string;
    discountType: DiscountType;
    discountValue: number;
    targetScope?: 'PRODUCTS' | 'CATEGORY';
    targetProductId?: string;
    targetProductIds?: string[];
    targetCategoryId?: string | null;
    targetSiteIds: string[];
    quotaPerSite?: number;
    quotaPiecePerSite?: number;
    quotaKgGramsPerSite?: number;
    quotaCartonsPerSite?: number;
    includeFutureRestocks: boolean;
    endsAt?: string | null;
  }) => Promise<boolean>;
  stopPromotion: (promotionId: string) => Promise<boolean>;
  openCashSession: (input: { siteId: string; openingFloatFcfa: number; note?: string }) => Promise<boolean>;
  recordCashOut: (input: { sessionId: string; amountFcfa: number; reason: string }) => Promise<boolean>;
  closeCashSession: (input: {
    sessionId: string;
    countedCashFcfa: number;
    closingNote?: string;
  }) => Promise<boolean>;
  createSale: (input: {
    siteId: string;
    paymentMethod: PaymentMethod;
    idempotencyKey: string;
    items: { productId: string; qty: number; unit?: StockUnit }[];
  }) => Promise<Sale | null>;
  createCartonSale: (input: {
    siteId: string;
    paymentMethod: PaymentMethod;
    idempotencyKey: string;
    items: {
      /** Format nominal (facultatif : le produit + les cartons suffisent au kg). */
      packagingVariantId?: string;
      /** Produit vendu — référence commerciale du carton. */
      productId?: string;
      /** Cartons physiques identifiés (poids réel préservé). */
      cartonIds?: string[];
      /** Nombre entier de cartons (sélection automatique des plus anciens). */
      qty?: number;
    }[];
  }) => Promise<Sale | null>;
  /** Publication d'un tarif au kilogramme (propriétaire) — versionné. */
  setProductKgPrice: (input: { productId: string; pricePerKgFcfa: number; reason?: string; effectiveFrom?: string }) => Promise<boolean>;
  refundSale: (input: { saleId: string; reason: string }) => Promise<boolean>;
  createSupplier: (input: {
    name: string;
    code?: string;
    origin?: string;
    contact?: string;
    phone?: string;
    email?: string;
    address?: string;
    taxId?: string;
    tradeRegister?: string;
    paymentTerms?: string;
    notes?: string;
  }) => Promise<boolean>;
  recordSupplierReceipt: (input: {
    supplierId: string;
    siteId: string;
    receivedAt?: string;
    notes?: string;
    idempotencyKey: string;
    lines: { packagingVariantId: string; qtyCartons: number; unitCostFcfa: number; cartonWeightsGrams: number[]; expiryDate?: string }[];
  }) => Promise<boolean>;
  validateSupplierReceipt: (input: { receiptId: string; decision: 'VALIDATE' | 'REJECT'; note?: string; confirmMeasuredWeights?: boolean }) => Promise<boolean>;
  confirmSupplierDocument: (input: {
    receiptId?: string;
    invoiceId?: string;
    paymentId?: string;
    documentType: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    storageKey: string;
    notes?: string;
  }) => Promise<boolean>;
  voidSupplierDocument: (input: { documentId: string; reason: string }) => Promise<boolean>;
  createSupplierInvoice: (input: {
    supplierId: string;
    reference: string;
    invoiceDate: string;
    dueDate?: string;
    taxFcfa?: number;
    notes?: string;
    lines: { description: string; qty: number; unitPriceFcfa: number }[];
    allocations?: { receiptId: string; amountFcfa: number }[];
  }) => Promise<{ invoiceId: string } | null>;
  validateSupplierInvoice: (input: { invoiceId: string }) => Promise<boolean>;
  cancelSupplierInvoice: (input: { invoiceId: string; reason: string }) => Promise<boolean>;
  recordSupplierPayment: (input: {
    supplierId: string;
    amountFcfa: number;
    method: string;
    paidAt?: string;
    reference?: string;
    notes?: string;
    allocations?: { invoiceId: string; amountFcfa: number }[];
  }) => Promise<{ paymentId: string } | null>;
  cancelSupplierPayment: (input: { paymentId: string; reason: string }) => Promise<boolean>;
  recordSupplierAdjustment: (input: { supplierId: string; amountFcfa: number; reason: string }) => Promise<boolean>;
  addReceiptCostComponent: (input: {
    receiptId: string;
    label: string;
    kind: string;
    treatment: string;
    amountFcfa: number;
    documentId?: string;
  }) => Promise<{ componentId: string } | null>;
  removeReceiptCostComponent: (input: { componentId: string }) => Promise<boolean>;
  allocateReceiptCosts: (input: { receiptId: string; method: string }) => Promise<boolean>;
  createExpense: (input: {
    title: string;
    categoryId: string;
    siteScope: string;
    amountFcfa: number;
    paymentMethod: PaymentMethod;
    allocationMethod: AllocationMethod;
    customPercents?: Record<string, number>;
    notes?: string;
    recurringTemplateId?: string | null;
  }) => Promise<boolean>;
  createExpenseCategory: (input: { name: string }) => Promise<boolean>;
  createRecurringExpense: (input: {
    title: string;
    categoryId: string;
    siteScope: string;
    plannedAmountFcfa: number;
    recurrence: Exclude<ExpenseRecurrence, 'ONE_TIME'>;
    nextDueDate: string;
    allocationMethod: AllocationMethod;
  }) => Promise<boolean>;
  sendMessage: (input: { recipientScope: string; subject: string; body: string }) => Promise<boolean>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  markMessageRead: (messageId: string) => Promise<void>;
  toggleUserActive: (userId: string) => Promise<boolean>;
  createUser: (
    input: { name: string; email: string; role: Role; assignedSiteId: string | null },
    options?: { announcePassword?: boolean }
  ) => Promise<{ ok: boolean; temporaryPassword?: string }>;
  createSite: (input: {
    name: string;
    code: string;
    type: SiteType;
    location: string;
    manager?: { name: string; email: string };
  }) => Promise<{ ok: boolean; temporaryPassword?: string }>;
  setSiteCartonSalesActivation: (input: {
    siteId: string;
    activated: boolean;
    reason?: string;
  }) => Promise<boolean>;
  updateOrganizationSettings: (input: {
    legalName: string;
    taxId: string;
    tradeRegister: string;
    phone: string;
    address: string;
    vatRatePercent: number;
    receiptFooter: string;
  }) => Promise<boolean>;
};

const ErpContext = createContext<ErpContextValue | null>(null);

function loadTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem(THEME_KEY);
  return saved === 'dark' ? 'dark' : 'light';
}

export function ErpProvider({
  initialState,
  currentUser,
  children,
}: {
  initialState: ErpDatabaseState;
  currentUser: User;
  children: React.ReactNode;
}) {
  const [state, setState] = useState<ErpDatabaseState>(initialState);
  const [theme, setTheme] = useState<'light' | 'dark'>(loadTheme);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [pending, setPending] = useState(false);
  const pendingCount = useRef(0);

  useEffect(() => {
    setState(initialState);
  }, [initialState]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Stockage local indisponible : le thème reste en mémoire.
    }
  }, [theme]);

  const dismissToast = useCallback((id: string) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const notifyToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((previous) => [...previous.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((toast) => toast.id !== id));
    }, 4600);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((previous) => (previous === 'light' ? 'dark' : 'light'));
  }, []);

  /**
   * Envoie une commande au serveur : la validation, l'autorisation et la
   * transaction y sont exécutées. Le serveur renvoie l'instantané filtré.
   */
  const dispatch = useCallback(
    async (type: string, input: unknown, successMessage?: string): Promise<CommandResponse> => {
      pendingCount.current += 1;
      setPending(true);
      try {
        const response = await executeCommand({ type, input });
        if (response.ok) {
          setState(response.state);
          if (successMessage) notifyToast('success', successMessage);
        } else {
          notifyToast('error', response.error);
        }
        return response;
      } catch {
        const failure: CommandResponse = { ok: false, error: 'Connexion au serveur impossible.' };
        notifyToast('error', failure.error);
        return failure;
      } finally {
        pendingCount.current -= 1;
        if (pendingCount.current === 0) setPending(false);
      }
    },
    [notifyToast]
  );

  const mutate = useCallback(
    async (type: string, input: unknown, successMessage: string, _meta?: MutationMeta): Promise<boolean> => {
      const response = await dispatch(type, input, successMessage);
      return response.ok;
    },
    [dispatch]
  );

  const signOut = useCallback(async () => {
    await signOutAction();
  }, []);

  const refresh = useCallback(async () => {
    const { fetchSnapshot } = await import('@/server/actions/erp.actions');
    const snapshot = await fetchSnapshot();
    if (snapshot.ok) setState(snapshot.state);
  }, []);

  const getSiteName = useCallback(
    (siteId: string | null | undefined) => {
      if (!siteId) return 'Entreprise';
      if (siteId === 'COMPANY') return 'Charge commune (Entreprise)';
      return state.sites.find((site) => site.id === siteId)?.name ?? siteId;
    },
    [state.sites]
  );

  const getUserName = useCallback(
    (userId: string | null | undefined) => {
      if (!userId) return '—';
      return state.users.find((user) => user.id === userId)?.name ?? userId;
    },
    [state.users]
  );

  const getProductName = useCallback(
    (productId: string) => state.products.find((product) => product.id === productId)?.name ?? productId,
    [state.products]
  );

  const getActivePrice = useCallback(
    (productId: string, unit?: StockUnit) => {
      const product = state.products.find((p) => p.id === productId);
      const targetUnit = unit ?? product?.stockUnit;
      const pricing = state.priceVersions.find(
        (version) =>
          version.productId === productId &&
          version.effectiveTo === null &&
          (targetUnit === undefined || version.unit === targetUnit)
      );
      return pricing?.priceAmountFcfa ?? 0;
    },
    [state.priceVersions, state.products]
  );

  const getActivePrices = useCallback(
    (productId: string) => ({
      PIECE: getActivePrice(productId, 'PIECE'),
      KG: getActivePrice(productId, 'KG'),
    }),
    [getActivePrice]
  );

  const unreadNotificationsCount = useMemo(() => {
    if (!currentUser) return 0;
    return state.notifications.filter((notification) => {
      if (!notification.targetRoles.includes(currentUser.role)) return false;
      if (
        currentUser.role === 'SELLER' &&
        notification.targetSiteId &&
        notification.targetSiteId !== currentUser.assignedSiteId
      ) {
        return false;
      }
      return !notification.readByUserIds.includes(currentUser.id);
    }).length;
  }, [state.notifications, currentUser]);

  const unreadMessagesCount = useMemo(() => {
    if (!currentUser) return 0;
    const siteCode = state.sites.find((site) => site.id === currentUser.assignedSiteId)?.code;
    return state.messages.filter((message) => {
      const relevant =
        currentUser.role === 'OWNER' ||
        message.senderId === currentUser.id ||
        message.recipientScope === 'ALL' ||
        (currentUser.role === 'CENTRAL_MANAGER' && message.recipientScope === 'CENTRAL') ||
        (siteCode && message.recipientScope === siteCode) ||
        message.recipientScope === currentUser.id;
      return relevant && !message.readByUserIds.includes(currentUser.id);
    }).length;
  }, [state.messages, state.sites, currentUser]);

  const value: ErpContextValue = {
    state,
    currentUser,
    theme,
    toasts,
    pending,
    dismissToast,
    notifyToast,
    toggleTheme,
    signOut,
    refresh,
    getSiteName,
    getUserName,
    getProductName,
    getActivePrice,
    getActivePrices,
    unreadNotificationsCount,
    unreadMessagesCount,

    createCategory: (input) => mutate('CREATE_CATEGORY', input, 'Catégorie créée.'),
    updateCategory: (input) => mutate('UPDATE_CATEGORY', input, 'Catégorie mise à jour.'),
    toggleCategoryActive: (categoryId) =>
      mutate('TOGGLE_CATEGORY_ACTIVE', { categoryId }, 'Statut de la catégorie mis à jour.'),
    createProduct: (input) => mutate('CREATE_PRODUCT', input, 'Produit ajouté au catalogue partagé.'),
    updateProduct: (input) => mutate('UPDATE_PRODUCT', input, 'Fiche produit mise à jour.'),
    toggleProductActive: (productId) =>
      mutate('TOGGLE_PRODUCT_ACTIVE', { productId }, 'Statut du produit mis à jour.'),
    updatePrice: (input) => mutate('UPDATE_PRICE', input, 'Nouveau tarif appliqué et historisé.'),
    createPackagingVariant: (input) => mutate('CREATE_PACKAGING_VARIANT', input, 'Format de carton créé.'),
    updatePackagingVariant: (input) => mutate('UPDATE_PACKAGING_VARIANT', input, 'Format de carton ajusté.'),
    togglePackagingVariant: (variantId) =>
      mutate('TOGGLE_PACKAGING_VARIANT', { variantId }, 'Statut du format mis à jour.'),
    updateCartonPrice: (input) =>
      mutate('UPDATE_CARTON_PRICE', input, 'Nouveau tarif carton publié et historisé.'),
    setProductKgPrice: (input) =>
      mutate('SET_PRODUCT_KG_PRICE', input, 'Nouveau tarif au kilogramme publié et historisé.'),
    updateThreshold: (input) => mutate('UPDATE_THRESHOLD', input, 'Seuil d’alerte enregistré.'),
    recordSupplierArrival: (input) =>
      mutate('RECORD_SUPPLIER_ARRIVAL', input, 'Arrivage enregistré et lot créé au central.'),
    recordCartonInventoryEvent: (input) => mutate('RECORD_CARTON_INVENTORY_EVENT', input, 'Constat physique enregistré et audité.'),
    recordOpeningStock: (input) =>
      mutate(
        'RECORD_OPENING_STOCK',
        input,
        'Stock d’ouverture enregistré (lot carton tracé).'
      ),
    recordDailyCount: (input) => mutate('RECORD_DAILY_COUNT', input, 'Point journalier enregistré.'),
    resolveAnomaly: (input) => mutate('RESOLVE_ANOMALY', input, 'Décision sur anomalie enregistrée.'),
    createSellerSignal: (input) =>
      mutate('CREATE_SELLER_SIGNAL', input, 'Signalement transmis au responsable central.'),
    proposeReplenishment: (input) =>
      mutate('PROPOSE_REPLENISHMENT', input, 'Proposition soumise au propriétaire.'),
    decideReplenishment: async (input) => {
      const response = await dispatch(
        'DECIDE_REPLENISHMENT',
        input,
        input.decision === 'APPROVE' ? 'Demande approuvée et transfert autorisé.' : 'Demande refusée.'
      );
      return response.ok;
    },
    cancelReplenishment: (input) =>
      mutate('CANCEL_REPLENISHMENT', input, 'Demande annulée et stock réservé libéré.'),
    payRecurringExpense: (input) =>
      mutate('PAY_RECURRING_EXPENSE', input, 'Charge récurrente réglée et comptabilisée.'),
    dispatchTransfer: (input) => mutate('DISPATCH_TRANSFER', input, 'Transfert expédié en transit.'),
    receiveTransfer: (input) => mutate('RECEIVE_TRANSFER', input, 'Réception physique confirmée.'),
    createPromotion: (input) => mutate('CREATE_PROMOTION', input, 'Promotion activée automatiquement.'),
    stopPromotion: (promotionId) => mutate('STOP_PROMOTION', { promotionId }, 'Promotion arrêtée.'),
    openCashSession: (input) => mutate('OPEN_CASH_SESSION', input, 'Session de caisse ouverte.'),
    recordCashOut: (input) => mutate('RECORD_CASH_OUT', input, 'Décaissement enregistré et tracé.'),
    closeCashSession: (input) => mutate('CLOSE_CASH_SESSION', input, 'Caisse clôturée et verrouillée.'),
    createSale: async (input) => {
      const response = await dispatch('CREATE_SALE', input);
      if (!response.ok) return null;
      const results = response.state.sales.filter((sale) => sale.idempotencyKey === input.idempotencyKey);
      return results[0] ?? null;
    },
    createCartonSale: async (input) => {
      const response = await dispatch('CREATE_CARTON_SALE', input);
      if (!response.ok) return null;
      const results = response.state.sales.filter((sale) => sale.idempotencyKey === input.idempotencyKey);
      return results[0] ?? null;
    },
    refundSale: (input) => mutate('REFUND_SALE', input, 'Vente remboursée et stock restauré.'),
    createSupplier: (input) => mutate('CREATE_SUPPLIER', input, 'Fournisseur créé.'),
    recordSupplierReceipt: (input) => mutate('RECORD_SUPPLIER_RECEIPT', input, 'Réception enregistrée — validation propriétaire requise.'),
    validateSupplierReceipt: (input) =>
      mutate('VALIDATE_SUPPLIER_RECEIPT', input, input.decision === 'VALIDATE' ? 'Réception validée : lots créés en stock.' : 'Réception refusée.'),
    confirmSupplierDocument: (input) => mutate('CONFIRM_SUPPLIER_DOCUMENT', input, 'Document enregistré.'),
    createSupplierInvoice: async (input) => {
      const response = await dispatch('CREATE_SUPPLIER_INVOICE', input, 'Facture créée en brouillon.');
      if (!response.ok) return null;
      return (response.data as { invoiceId?: string } | null)?.invoiceId
        ? (response.data as { invoiceId: string })
        : null;
    },
    validateSupplierInvoice: (input) => mutate('VALIDATE_SUPPLIER_INVOICE', input, 'Facture validée : dette enregistrée au compte fournisseur.'),
    cancelSupplierInvoice: (input) => mutate('CANCEL_SUPPLIER_INVOICE', input, 'Facture annulée.'),
    recordSupplierPayment: async (input) => {
      const response = await dispatch('RECORD_SUPPLIER_PAYMENT', input, 'Paiement enregistré.');
      if (!response.ok) return null;
      return (response.data as { paymentId?: string } | null)?.paymentId
        ? (response.data as { paymentId: string })
        : null;
    },
    cancelSupplierPayment: (input) => mutate('CANCEL_SUPPLIER_PAYMENT', input, 'Paiement annulé.'),
    recordSupplierAdjustment: (input) => mutate('RECORD_SUPPLIER_ADJUSTMENT', input, 'Ajustement enregistré au journal.'),
    addReceiptCostComponent: async (input) => {
      const response = await dispatch('ADD_RECEIPT_COST_COMPONENT', input, 'Composante de coût ajoutée.');
      if (!response.ok) return null;
      return (response.data as { componentId?: string } | null)?.componentId
        ? (response.data as { componentId: string })
        : null;
    },
    removeReceiptCostComponent: (input) => mutate('REMOVE_RECEIPT_COST_COMPONENT', input, 'Composante supprimée.'),
    allocateReceiptCosts: (input) => mutate('ALLOCATE_RECEIPT_COSTS', input, 'Frais ventilés dans les lots.'),
    voidSupplierDocument: (input) => mutate('VOID_SUPPLIER_DOCUMENT', input, 'Document annulé.'),
    createExpense: (input) => mutate('CREATE_EXPENSE', input, 'Dépense validée et imputée.'),
    createExpenseCategory: (input) =>
      mutate('CREATE_EXPENSE_CATEGORY', input, 'Catégorie de charge ajoutée.'),
    createRecurringExpense: (input) =>
      mutate('CREATE_RECURRING_EXPENSE', input, 'Charge récurrente programmée.'),
    sendMessage: (input) => mutate('SEND_MESSAGE', input, 'Message envoyé.'),
    markNotificationRead: async (notificationId) => {
      await dispatch('MARK_NOTIFICATION_READ', { notificationId });
    },
    markAllNotificationsRead: async () => {
      await dispatch('MARK_ALL_NOTIFICATIONS_READ', {});
    },
    markMessageRead: async (messageId) => {
      await dispatch('MARK_MESSAGE_READ', { messageId });
    },
    toggleUserActive: (userId) =>
      mutate('TOGGLE_USER_ACTIVE', { userId }, 'Statut utilisateur mis à jour.'),
    updateOrganizationSettings: (input) =>
      mutate('UPDATE_ORGANIZATION_SETTINGS', input, 'Mentions fiscales enregistrées.'),
    createUser: async (input, options) => {
      const response = await dispatch('CREATE_USER', input);
      if (!response.ok) return { ok: false };
      const password = (response.data as { temporaryPassword?: string } | null)?.temporaryPassword;
      if (options?.announcePassword !== false) {
        notifyToast(
          'info',
          password
            ? `Compte créé. Mot de passe temporaire à transmettre : ${password}`
            : 'Compte créé.'
        );
      }
      return { ok: true, temporaryPassword: password };
    },
    createSite: async (input) => {
      const response = await dispatch('CREATE_SITE', input, 'Établissement créé.');
      if (!response.ok) return { ok: false };
      const data = response.data as { temporaryPassword?: string } | null;
      return { ok: true, temporaryPassword: data?.temporaryPassword };
    },
    setSiteCartonSalesActivation: async (input) => {
      const response = await dispatch(
        'SET_SITE_CARTON_ACTIVATION',
        input,
        input.activated
          ? 'Ventes en cartons activées pour cette boutique.'
          : 'Ventes en cartons désactivées pour cette boutique.'
      );
      return response.ok;
    },
  };

  return <ErpContext.Provider value={value}>{children}</ErpContext.Provider>;
}

export function useErp(): ErpContextValue {
  const context = useContext(ErpContext);
  if (!context) throw new Error('useErp doit être utilisé à l’intérieur de ErpProvider.');
  return context;
}
