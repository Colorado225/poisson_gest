import type { Role, User } from './types';

export type Permission =
  | 'CATALOG_MANAGE'
  | 'PACKAGING_MANAGE'
  | 'PRICE_MANAGE'
  | 'THRESHOLD_MANAGE'
  | 'PROMOTION_MANAGE'
  | 'PORT_RECEIPT_CREATE'
  | 'DAILY_COUNT_CREATE'
  | 'STOCK_ADJUSTMENT_APPROVE'
  | 'REPLENISHMENT_PROPOSE'
  | 'REPLENISHMENT_APPROVE'
  | 'TRANSFER_PREPARE_DISPATCH'
  | 'TRANSFER_RECEIVE'
  | 'SELLER_SIGNAL_CREATE'
  | 'SALE_CREATE'
  | 'SALE_REFUND'
  | 'CASH_OPERATE'
  | 'CASH_VIEW_ALL'
  | 'EXPENSE_MANAGE'
  | 'FINANCE_VIEW'
  | 'AUDIT_VIEW'
  | 'USER_MANAGE'
  | 'MESSAGE_SEND';

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: [
    'CATALOG_MANAGE',
    'PACKAGING_MANAGE',
    'PRICE_MANAGE',
    'THRESHOLD_MANAGE',
    'PROMOTION_MANAGE',
    'PORT_RECEIPT_CREATE',
    'DAILY_COUNT_CREATE',
    'STOCK_ADJUSTMENT_APPROVE',
    'REPLENISHMENT_PROPOSE',
    'REPLENISHMENT_APPROVE',
    'TRANSFER_PREPARE_DISPATCH',
    'TRANSFER_RECEIVE',
    'SELLER_SIGNAL_CREATE',
    'SALE_CREATE',
    'SALE_REFUND',
    'CASH_OPERATE',
    'CASH_VIEW_ALL',
    'EXPENSE_MANAGE',
    'FINANCE_VIEW',
    'AUDIT_VIEW',
    'USER_MANAGE',
    'MESSAGE_SEND',
  ],
  CENTRAL_MANAGER: [
    'PORT_RECEIPT_CREATE',
    'DAILY_COUNT_CREATE',
    'REPLENISHMENT_PROPOSE',
    'TRANSFER_PREPARE_DISPATCH',
    'MESSAGE_SEND',
  ],
  SELLER: [
    'SELLER_SIGNAL_CREATE',
    'TRANSFER_RECEIVE',
    'SALE_CREATE',
    'CASH_OPERATE',
    'MESSAGE_SEND',
  ],
};

export function hasPermission(user: User | null | undefined, permission: Permission): boolean {
  if (!user || !user.isActive) return false;
  return ROLE_PERMISSIONS[user.role].includes(permission);
}

export function assertPermission(
  actor: User | null | undefined,
  permission: Permission,
  targetSiteId?: string | null
): void {
  if (!actor || !actor.isActive) {
    throw new Error('Session invalide ou compte désactivé.');
  }
  if (!ROLE_PERMISSIONS[actor.role].includes(permission)) {
    throw new Error(
      `Accès refusé : votre rôle (${actor.role}) ne possède pas l'autorisation requise (${permission}).`
    );
  }
  if (
    targetSiteId &&
    actor.role === 'SELLER' &&
    actor.assignedSiteId !== targetSiteId
  ) {
    throw new Error(
      'Accès refusé : un vendeur ne peut agir que sur son propre établissement.'
    );
  }
}

export function canViewSite(actor: User, siteId: string): boolean {
  if (actor.role === 'OWNER') return true;
  if (actor.role === 'CENTRAL_MANAGER') return true; // sees operational stock across sites
  return actor.assignedSiteId === siteId;
}
