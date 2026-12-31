import type { Role, StockUnit } from '@/lib/erp/types';

/**
 * Permissions métier granulaires.
 * Le RBAC est appliqué côté serveur, dans les services et les Server Actions.
 * Masquer un bouton n'est jamais une mesure de sécurité.
 */
export type Permission =
  | 'CATALOG_MANAGE'
  | 'PACKAGING_MANAGE'
  | 'PRICE_MANAGE'
  | 'CARTON_PRICE_MANAGE'
  | 'KG_PRICE_MANAGE'
  | 'OPENING_STOCK_MANAGE'
  | 'THRESHOLD_MANAGE'
  | 'PROMOTION_MANAGE'
  | 'SUPPLIER_ARRIVAL_CREATE'
  | 'SUPPLIER_MANAGE'
  | 'SUPPLIER_RECEIPT_CREATE'
  | 'SUPPLIER_RECEIPT_VALIDATE'
  | 'SUPPLIER_DOCUMENT_UPLOAD'
  | 'SUPPLIER_DOCUMENT_READ'
  | 'SUPPLIER_DOCUMENT_VOID'
  | 'SUPPLIER_INVOICE_MANAGE'
  | 'SUPPLIER_PAYMENT_MANAGE'
  | 'SUPPLIER_ACCOUNT_ADJUST'
  | 'SUPPLIER_COSTING_MANAGE'
  | 'CARTON_SALES_ACTIVATE'
  | 'DAILY_COUNT_CREATE'
  | 'STOCK_ADJUSTMENT_APPROVE'
  | 'REPLENISHMENT_PROPOSE'
  | 'REPLENISHMENT_APPROVE'
  | 'TRANSFER_PREPARE_DISPATCH'
  | 'TRANSFER_RECEIVE'
  | 'SELLER_SIGNAL_CREATE'
  | 'SALE_CREATE'
  | 'SALE_READ'
  | 'SALE_REFUND'
  | 'CASH_OPERATE'
  | 'CASH_VIEW_ALL'
  | 'EXPENSE_MANAGE'
  | 'FINANCE_VIEW'
  | 'AUDIT_VIEW'
  | 'USER_MANAGE'
  | 'ORG_SETTINGS_MANAGE'
  | 'MESSAGE_SEND';

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: [
    'CATALOG_MANAGE',
    'PACKAGING_MANAGE',
    'PRICE_MANAGE',
    'CARTON_PRICE_MANAGE',
    'KG_PRICE_MANAGE',
    'OPENING_STOCK_MANAGE',
    'THRESHOLD_MANAGE',
    'PROMOTION_MANAGE',
    'SUPPLIER_ARRIVAL_CREATE',
    'SUPPLIER_MANAGE',
    'SUPPLIER_RECEIPT_CREATE',
    'SUPPLIER_RECEIPT_VALIDATE',
    'SUPPLIER_DOCUMENT_UPLOAD',
    'SUPPLIER_DOCUMENT_READ',
    'SUPPLIER_DOCUMENT_VOID',
    'SUPPLIER_INVOICE_MANAGE',
    'SUPPLIER_PAYMENT_MANAGE',
    'SUPPLIER_ACCOUNT_ADJUST',
    'SUPPLIER_COSTING_MANAGE',
    'CARTON_SALES_ACTIVATE',
    'DAILY_COUNT_CREATE',
    'STOCK_ADJUSTMENT_APPROVE',
    'REPLENISHMENT_PROPOSE',
    'REPLENISHMENT_APPROVE',
    'TRANSFER_PREPARE_DISPATCH',
    'TRANSFER_RECEIVE',
    'SELLER_SIGNAL_CREATE',
    'SALE_CREATE',
    'SALE_READ',
    'SALE_REFUND',
    'CASH_OPERATE',
    'CASH_VIEW_ALL',
    'EXPENSE_MANAGE',
    'FINANCE_VIEW',
    'AUDIT_VIEW',
    'USER_MANAGE',
    'ORG_SETTINGS_MANAGE',
    'MESSAGE_SEND',
  ],
  CENTRAL_MANAGER: [
    'SUPPLIER_ARRIVAL_CREATE',
    'SUPPLIER_RECEIPT_CREATE',
    'SUPPLIER_DOCUMENT_UPLOAD',
    'SUPPLIER_DOCUMENT_READ',
    'DAILY_COUNT_CREATE',
    'REPLENISHMENT_PROPOSE',
    'TRANSFER_PREPARE_DISPATCH',
    'TRANSFER_RECEIVE',
    'MESSAGE_SEND',
  ],
  SELLER: [
    'SELLER_SIGNAL_CREATE',
    'TRANSFER_RECEIVE',
    'SALE_CREATE',
    'SALE_READ',
    'CASH_OPERATE',
    'MESSAGE_SEND',
  ],
};

export type Actor = {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: Role;
  /** Établissement de rattachement (null pour le propriétaire). */
  siteId: string | null;
  isActive: boolean;
  /** Un site central est requis pour le responsable d'entrepôt. */
  siteType: 'CENTRAL_WAREHOUSE' | 'SHOP' | null;
  siteCode: string | null;
};

export function hasPermission(actor: Pick<Actor, 'role'> | null | undefined, permission: Permission): boolean {
  if (!actor) return false;
  return ROLE_PERMISSIONS[actor.role].includes(permission);
}

/**
 * Vérification d'accès complète : rôle + permission + établissement ciblé.
 * Lève une erreur explicite, journalisée par la couche action.
 */
export function assertPermission(
  actor: Actor | null | undefined,
  permission: Permission,
  targetSiteId?: string | null
): asserts actor is Actor {
  if (!actor || !actor.isActive) {
    throw new PermissionError('Session invalide ou compte désactivé.');
  }
  if (!ROLE_PERMISSIONS[actor.role].includes(permission)) {
    throw new PermissionError(
      `Accès refusé : le rôle ${actor.role} ne possède pas la permission ${permission}.`
    );
  }
  if (targetSiteId) {
    assertSiteAccess(actor, targetSiteId);
  }
}

/** Un vendeur n'agit que sur sa boutique ; le propriétaire voit tout. */
export function assertSiteAccess(actor: Actor, siteId: string): void {
  if (actor.role === 'OWNER') return;
  if (actor.role === 'CENTRAL_MANAGER') {
    if (actor.siteId !== siteId) {
      throw new PermissionError(
        'Accès refusé : le responsable central agit sur l’entrepôt et les opérations de distribution.'
      );
    }
    return;
  }
  if (actor.siteId !== siteId) {
    throw new PermissionError('Accès refusé : un vendeur ne peut agir que sur sa propre boutique.');
  }
}

/** Le vendeur ne consulte que sa boutique ; l'entrepôt voit toutes les boutiques. */
export function canViewSite(actor: Actor, siteId: string): boolean {
  if (actor.role === 'OWNER' || actor.role === 'CENTRAL_MANAGER') return true;
  return actor.siteId === siteId;
}

export type QuantityUnit = StockUnit;

export class PermissionError extends Error {
  readonly code = 'PERMISSION_DENIED';
  constructor(message: string) {
    super(message);
    this.name = 'PermissionError';
  }
}

export class BusinessRuleError extends Error {
  readonly code = 'BUSINESS_RULE';
  constructor(message: string) {
    super(message);
    this.name = 'BusinessRuleError';
  }
}
