import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { buildSeedState } from './seed';
import { parseAndValidateBackupJson } from './backup';
import * as services from './services';
import type {
  AllocationMethod,
  DiscountType,
  ErpDatabaseState,
  ExpenseRecurrence,
  PaymentMethod,
  Role,
  Sale,
  StockUnit,
  User,
} from './types';

const STORAGE_KEY = 'poissonneriepro_ci_erp_v1';
const THEME_KEY = 'poissonneriepro_ci_theme';
const SESSION_KEY = 'poissonneriepro_ci_active_user';

export type ToastMessage = {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
};

type ErpContextValue = {
  state: ErpDatabaseState;
  currentUser: User | null;
  theme: 'light' | 'dark';
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  notifyToast: (type: ToastMessage['type'], message: string) => void;
  toggleTheme: () => void;
  signInAsUser: (userId: string) => void;
  signInByEmail: (email: string) => boolean;
  signOut: () => void;
  resetDemoData: () => void;
  restoreBackupState: (rawJson: string) => boolean;

  // Derived helpers
  getSiteName: (siteId: string | null | undefined) => string;
  getUserName: (userId: string | null | undefined) => string;
  getProductName: (productId: string) => string;
  getActivePrice: (productId: string) => number;
  getActivePackaging: (productId: string) => number;
  unreadNotificationsCount: number;
  unreadMessagesCount: number;

  // Domain actions (all RBAC-checked inside services.ts)
  createCategory: (input: { name: string; description?: string }) => boolean;
  updateCategory: (input: { categoryId: string; name: string; description?: string }) => boolean;
  toggleCategoryActive: (categoryId: string) => boolean;
  createProduct: (input: {
    categoryId: string;
    sku: string;
    name: string;
    description?: string;
    stockUnit: StockUnit;
    piecesPerCarton: number;
    priceAmountFcfa: number;
  }) => boolean;
  updateProduct: (input: {
    productId: string;
    categoryId: string;
    sku: string;
    name: string;
    description?: string;
  }) => boolean;
  toggleProductActive: (productId: string) => boolean;
  updatePrice: (input: { productId: string; priceAmountFcfa: number; reason: string }) => boolean;
  updatePackaging: (input: { productId: string; piecesPerCarton: number }) => boolean;
  updateThreshold: (input: { siteId: string; productId: string; minQty: number }) => boolean;
  recordPortReceipt: (input: {
    supplierName: string;
    origin: string;
    productId: string;
    cartonsReceived: number;
    actualQty: number;
    theoreticalQtyOverride?: number;
    unitCostFcfa: number;
    expiryDate?: string | null;
    notes?: string;
  }) => boolean;
  recordDailyCount: (input: { siteId: string; productId: string; physicalQty: number; comment: string }) => boolean;
  resolveAnomaly: (input: { anomalyId: string; decision: 'APPROVE_ADJUSTMENT' | 'REJECT'; note: string }) => boolean;
  createSellerSignal: (input: { productId: string; siteId: string; urgency: 'NORMAL' | 'URGENT'; indicatedQty?: number | null; note: string }) => boolean;
  proposeReplenishment: (input: {
    targetSiteId: string;
    productId: string;
    proposedQty: number;
    alertId?: string | null;
    reason: string;
    centralNote?: string;
  }) => boolean;
  decideReplenishment: (input: {
    requestId: string;
    decision: 'APPROVE' | 'REJECT';
    approvedQty?: number;
    ownerNote?: string;
  }) => boolean;
  cancelReplenishment: (input: { requestId: string; ownerNote?: string }) => boolean;
  dispatchTransfer: (input: { transferId: string; dispatchQty?: number }) => boolean;
  receiveTransfer: (input: { transferId: string; receivedQty: number; note?: string }) => boolean;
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
    includeFutureRestocks: boolean;
    endsAt?: string | null;
  }) => boolean;
  stopPromotion: (promotionId: string) => boolean;
  openCashSession: (input: { siteId: string; openingFloatFcfa: number; note?: string }) => boolean;
  recordCashOut: (input: { sessionId: string; amountFcfa: number; reason: string }) => boolean;
  closeCashSession: (input: { sessionId: string; countedCashFcfa: number; closingNote?: string }) => boolean;
  createSale: (input: {
    siteId: string;
    paymentMethod: PaymentMethod;
    idempotencyKey: string;
    items: { productId: string; qty: number }[];
  }) => Sale | null;
  refundSale: (input: { saleId: string; reason: string }) => boolean;
  createExpense: (input: {
    title: string;
    categoryId: string;
    siteScope: string;
    amountFcfa: number;
    paymentMethod: PaymentMethod;
    allocationMethod: AllocationMethod;
    customShopAPercent?: number;
    notes?: string;
    recurringTemplateId?: string | null;
  }) => boolean;
  createExpenseCategory: (input: { name: string }) => boolean;
  createRecurringExpense: (input: {
    title: string;
    categoryId: string;
    siteScope: string;
    plannedAmountFcfa: number;
    recurrence: Exclude<ExpenseRecurrence, 'ONE_TIME'>;
    nextDueDate: string;
    allocationMethod: AllocationMethod;
  }) => boolean;
  sendMessage: (input: { recipientScope: string; subject: string; body: string }) => boolean;
  markNotificationRead: (notificationId: string) => void;
  markAllNotificationsRead: () => void;
  markMessageRead: (messageId: string) => void;
  toggleUserActive: (userId: string) => boolean;
  createUser: (input: { name: string; email: string; role: Role; assignedSiteId: string | null }) => boolean;
};

const ErpContext = createContext<ErpContextValue | null>(null);

function loadInitialState(): ErpDatabaseState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ErpDatabaseState;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.products)) {
        return parsed;
      }
    }
  } catch {
    // Fallback cleanly to seed
  }
  return buildSeedState();
}

function loadInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
}

export function ErpProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ErpDatabaseState>(loadInitialState);
  const [theme, setTheme] = useState<'light' | 'dark'>(loadInitialTheme);
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SESSION_KEY) || null;
    } catch {
      return null;
    }
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Persist DB state
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage full fallback ignored
    }
  }, [state]);

  // Persist & apply Tailwind dark class
  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  // Persist active user id
  useEffect(() => {
    try {
      if (currentUserId) localStorage.setItem(SESSION_KEY, currentUserId);
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }, [currentUserId]);

  const currentUser = useMemo(() => {
    if (!currentUserId) return null;
    return state.users.find((u) => u.id === currentUserId && u.isActive) ?? null;
  }, [state.users, currentUserId]);

  const notifyToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const signInAsUser = useCallback(
    (userId: string) => {
      const target = state.users.find((u) => u.id === userId && u.isActive);
      if (!target) {
        notifyToast('error', 'Compte introuvable ou désactivé.');
        return;
      }
      setCurrentUserId(target.id);
      notifyToast('info', `Connecté en tant que ${target.name}.`);
    },
    [state.users, notifyToast]
  );

  const signInByEmail = useCallback(
    (email: string) => {
      const normalized = email.trim().toLowerCase();
      const target = state.users.find((u) => u.email.toLowerCase() === normalized && u.isActive);
      if (!target) {
        notifyToast('error', 'Aucun compte actif trouvé pour cette adresse email.');
        return false;
      }
      setCurrentUserId(target.id);
      notifyToast('success', `Bienvenue, ${target.name}.`);
      return true;
    },
    [state.users, notifyToast]
  );

  const signOut = useCallback(() => {
    setCurrentUserId(null);
  }, []);

  const resetDemoData = useCallback(() => {
    const fresh = buildSeedState();
    setState(fresh);
    notifyToast('success', 'Données de démonstration réinitialisées.');
  }, [notifyToast]);

  const restoreBackupState = useCallback(
    (rawJson: string): boolean => {
      if (!currentUser || currentUser.role !== 'OWNER') {
        notifyToast('error', 'Seul le propriétaire peut restaurer une sauvegarde.');
        return false;
      }
      const res = parseAndValidateBackupJson(rawJson);
      if (!res.ok) {
        notifyToast('error', res.error);
        return false;
      }
      setState(res.data);
      const ownerStillActive = res.data.users.find((u) => u.id === currentUser.id && u.isActive)
        ?? res.data.users.find((u) => u.role === 'OWNER' && u.isActive);
      if (ownerStillActive) {
        setCurrentUserId(ownerStillActive.id);
      }
      notifyToast('success', 'Sauvegarde JSON validée et restaurée.');
      return true;
    },
    [currentUser, notifyToast]
  );

  const applyResult = useCallback(
    (
      result: { ok: true; data: ErpDatabaseState } | { ok: false; error: string },
      successMsg: string
    ): boolean => {
      if (!result.ok) {
        notifyToast('error', result.error);
        return false;
      }
      setState(result.data);
      notifyToast('success', successMsg);
      return true;
    },
    [notifyToast]
  );

  const getSiteName = useCallback(
    (siteId: string | null | undefined) => {
      if (!siteId) return 'Entreprise';
      if (siteId === 'COMPANY') return 'Charge commune (Entreprise)';
      return state.sites.find((s) => s.id === siteId)?.name ?? siteId;
    },
    [state.sites]
  );

  const getUserName = useCallback(
    (userId: string | null | undefined) => {
      if (!userId) return '—';
      return state.users.find((u) => u.id === userId)?.name ?? userId;
    },
    [state.users]
  );

  const getProductName = useCallback(
    (productId: string) => state.products.find((p) => p.id === productId)?.name ?? productId,
    [state.products]
  );

  const getActivePrice = useCallback(
    (productId: string) => services.getActivePriceForUi(state, productId),
    [state]
  );

  const getActivePackaging = useCallback(
    (productId: string) => services.getActivePackagingForUi(state, productId),
    [state]
  );

  const unreadNotificationsCount = useMemo(() => {
    if (!currentUser) return 0;
    return state.notifications.filter((n) => {
      if (!n.targetRoles.includes(currentUser.role)) return false;
      if (currentUser.role === 'SELLER' && n.targetSiteId && n.targetSiteId !== currentUser.assignedSiteId) {
        return false;
      }
      return !n.readByUserIds.includes(currentUser.id);
    }).length;
  }, [state.notifications, currentUser]);

  const unreadMessagesCount = useMemo(() => {
    if (!currentUser) return 0;
    const siteCode = state.sites.find((s) => s.id === currentUser.assignedSiteId)?.code;
    return state.messages.filter((m) => {
      const relevant =
        currentUser.role === 'OWNER' ||
        m.senderId === currentUser.id ||
        m.recipientScope === 'ALL' ||
        (currentUser.role === 'CENTRAL_MANAGER' && m.recipientScope === 'CENTRAL') ||
        (siteCode && m.recipientScope === siteCode);
      return relevant && !m.readByUserIds.includes(currentUser.id);
    }).length;
  }, [state.messages, state.sites, currentUser]);

  const value: ErpContextValue = {
    state,
    currentUser,
    theme,
    toasts,
    dismissToast,
    notifyToast,
    toggleTheme,
    signInAsUser,
    signInByEmail,
    signOut,
    resetDemoData,
    restoreBackupState,
    getSiteName,
    getUserName,
    getProductName,
    getActivePrice,
    getActivePackaging,
    unreadNotificationsCount,
    unreadMessagesCount,

    createCategory: (input) =>
      currentUser ? applyResult(services.createCategoryService(state, currentUser, input), 'Catégorie créée.') : false,
    updateCategory: (input) =>
      currentUser ? applyResult(services.updateCategoryService(state, currentUser, input), 'Catégorie mise à jour.') : false,
    toggleCategoryActive: (categoryId) =>
      currentUser ? applyResult(services.toggleCategoryActiveService(state, currentUser, categoryId), 'Statut de la catégorie mis à jour.') : false,
    createProduct: (input) =>
      currentUser ? applyResult(services.createProductService(state, currentUser, input), 'Produit ajouté au catalogue partagé.') : false,
    updateProduct: (input) =>
      currentUser ? applyResult(services.updateProductService(state, currentUser, input), 'Fiche produit mise à jour.') : false,
    toggleProductActive: (productId) =>
      currentUser ? applyResult(services.toggleProductActiveService(state, currentUser, productId), 'Statut du produit mis à jour.') : false,
    updatePrice: (input) =>
      currentUser ? applyResult(services.updatePriceService(state, currentUser, input), 'Nouveau tarif appliqué et historisé.') : false,
    updatePackaging: (input) =>
      currentUser ? applyResult(services.updatePackagingService(state, currentUser, input), 'Conditionnement carton mis à jour.') : false,
    updateThreshold: (input) =>
      currentUser ? applyResult(services.updateThresholdService(state, currentUser, input), 'Seuil d’alerte enregistré.') : false,
    recordPortReceipt: (input) =>
      currentUser ? applyResult(services.recordPortReceiptService(state, currentUser, input), 'Arrivage enregistré et lot créé au central.') : false,
    recordDailyCount: (input) =>
      currentUser ? applyResult(services.recordDailyCountService(state, currentUser, input), 'Point journalier enregistré.') : false,
    resolveAnomaly: (input) =>
      currentUser ? applyResult(services.resolveAnomalyService(state, currentUser, input), 'Décision sur anomalie enregistrée.') : false,
    createSellerSignal: (input) =>
      currentUser ? applyResult(services.createSellerSignalService(state, currentUser, input), 'Signalement transmis au responsable central.') : false,
    proposeReplenishment: (input) =>
      currentUser ? applyResult(services.proposeReplenishmentService(state, currentUser, input), 'Proposition soumise au propriétaire.') : false,
    decideReplenishment: (input) =>
      currentUser
        ? applyResult(
            services.decideReplenishmentService(state, currentUser, input),
            input.decision === 'APPROVE' ? 'Demande approuvée et transfert autorisé.' : 'Demande refusée.'
          )
        : false,
    cancelReplenishment: (input) =>
      currentUser
        ? applyResult(
            services.cancelReplenishmentService(state, currentUser, input),
            'Demande annulée et stock réservé libéré.'
          )
        : false,
    dispatchTransfer: (input) =>
      currentUser ? applyResult(services.dispatchTransferService(state, currentUser, input), 'Transfert expédié en transit.') : false,
    receiveTransfer: (input) =>
      currentUser ? applyResult(services.receiveTransferService(state, currentUser, input), 'Réception physique confirmée.') : false,
    createPromotion: (input) =>
      currentUser ? applyResult(services.createPromotionService(state, currentUser, input), 'Promotion activée automatiquement.') : false,
    stopPromotion: (id) =>
      currentUser ? applyResult(services.stopPromotionService(state, currentUser, id), 'Promotion arrêtée.') : false,
    openCashSession: (input) =>
      currentUser ? applyResult(services.openCashSessionService(state, currentUser, input), 'Session de caisse ouverte.') : false,
    recordCashOut: (input) =>
      currentUser ? applyResult(services.recordCashOutService(state, currentUser, input), 'Décaissement enregistré et tracé.') : false,
    closeCashSession: (input) =>
      currentUser ? applyResult(services.closeCashSessionService(state, currentUser, input), 'Caisse clôturée et verrouillée.') : false,
    createSale: (input) => {
      if (!currentUser) return null;
      const res = services.createSaleService(state, currentUser, input);
      if (!res.ok) {
        notifyToast('error', res.error);
        return null;
      }
      setState(res.data.state);
      notifyToast('success', `Vente ${res.data.sale.reference} validée.`);
      return res.data.sale;
    },
    refundSale: (input) =>
      currentUser ? applyResult(services.refundSaleService(state, currentUser, input), 'Vente remboursée et stock restauré.') : false,
    createExpense: (input) =>
      currentUser ? applyResult(services.createExpenseService(state, currentUser, input), 'Dépense validée et imputée.') : false,
    createExpenseCategory: (input) =>
      currentUser ? applyResult(services.createExpenseCategoryService(state, currentUser, input), 'Catégorie de charge ajoutée.') : false,
    createRecurringExpense: (input) =>
      currentUser ? applyResult(services.createRecurringExpenseService(state, currentUser, input), 'Charge récurrente programmée.') : false,
    sendMessage: (input) =>
      currentUser ? applyResult(services.sendMessageService(state, currentUser, input), 'Message envoyé.') : false,
    markNotificationRead: (id) => {
      if (!currentUser) return;
      setState((prev) => services.markNotificationReadService(prev, currentUser, id));
    },
    markAllNotificationsRead: () => {
      if (!currentUser) return;
      setState((prev) => services.markAllNotificationsReadService(prev, currentUser));
    },
    markMessageRead: (id) => {
      if (!currentUser) return;
      setState((prev) => services.markMessageReadService(prev, currentUser, id));
    },
    toggleUserActive: (id) =>
      currentUser ? applyResult(services.toggleUserActiveService(state, currentUser, id), 'Statut utilisateur mis à jour.') : false,
    createUser: (input) =>
      currentUser ? applyResult(services.createUserService(state, currentUser, input), 'Nouveau compte créé.') : false,
  };

  return <ErpContext.Provider value={value}>{children}</ErpContext.Provider>;
}

export function useErp(): ErpContextValue {
  const ctx = useContext(ErpContext);
  if (!ctx) throw new Error('useErp doit être utilisé à l’intérieur de ErpProvider.');
  return ctx;
}
