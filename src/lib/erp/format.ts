import type {
  ReplenishmentStatus,
  Role,
  StockUnit,
  TransferStatus,
} from './types';

export function formatFcfa(amount: number): string {
  const safe = Math.round(Number.isFinite(amount) ? amount : 0);
  return `${new Intl.NumberFormat('fr-FR').format(safe)} FCFA`;
}

export function formatNumberFr(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: maxDecimals,
    minimumFractionDigits: 0,
  }).format(value);
}

/**
 * Formats a stored quantity:
 * - PIECE: integer pieces (e.g. "45 pcs")
 * - KG: stored in integer grams, displayed in kg (e.g. "12,5 kg")
 */
export function formatQty(qty: number, unit: StockUnit): string {
  if (!Number.isFinite(qty)) return '—';
  if (unit === 'KG') {
    const kg = qty / 1000;
    return `${formatNumberFr(kg, 2)} kg`;
  }
  if (unit === 'CARTON') {
    return `${formatNumberFr(Math.round(qty), 0)} carton(s)`;
  }
  return `${formatNumberFr(Math.round(qty), 0)} pcs`;
}

export function formatUnitLabel(unit: StockUnit): string {
  return unit === 'KG' ? 'kg' : unit === 'CARTON' ? 'carton' : 'pièce';
}

export function formatPricePerUnit(priceFcfa: number, unit: StockUnit): string {
  return `${formatFcfa(priceFcfa)} / ${unit === 'KG' ? 'kg' : unit === 'CARTON' ? 'carton' : 'pcs'}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatRoleLabel(role: Role): string {
  switch (role) {
    case 'OWNER':
      return 'Propriétaire';
    case 'CENTRAL_MANAGER':
      return 'Responsable central';
    case 'SELLER':
      return 'Vendeur';
  }
}

export function formatReplenishmentStatus(status: ReplenishmentStatus): string {
  const map: Record<ReplenishmentStatus, string> = {
    ALERT_CREATED: 'Alerte créée',
    NEED_REVIEW: 'À examiner',
    PROPOSED_BY_CENTRAL: 'Proposée (Central)',
    PENDING_OWNER_APPROVAL: 'Attente validation',
    APPROVED: 'Approuvée',
    REJECTED: 'Refusée',
    PREPARING: 'En préparation',
    DISPATCHED: 'Expédiée (En transit)',
    PARTIALLY_RECEIVED: 'Reçue partiellement',
    RECEIVED: 'Reçue',
    COMPLETED: 'Clôturée',
    CANCELLED: 'Annulée',
    DISCREPANCY: 'Écart signalé',
    EXPIRED: 'Expirée',
  };
  return map[status];
}

export function formatTransferStatus(status: TransferStatus): string {
  const map: Record<TransferStatus, string> = {
    PREPARING: 'En préparation',
    DISPATCHED: 'En transit',
    PARTIALLY_RECEIVED: 'Réception partielle',
    RECEIVED: 'Reçu',
    DISCREPANCY: 'Écart livraison',
    COMPLETED: 'Clôturé',
    CANCELLED: 'Annulé',
  };
  return map[status];
}

export function formatMovementType(type: string): string {
  const map: Record<string, string> = {
    SUPPLIER_ARRIVAL: 'Arrivage fournisseur',
    TRANSFER_DISPATCH: 'Expédition transfert',
    TRANSFER_RECEIPT: 'Réception transfert',
    SALE: 'Vente boutique',
    RETURN_ACCEPTED: 'Retour accepté',
    INVENTORY_ADJUSTMENT_APPROVED: 'Ajustement approuvé',
    OPENING_STOCK: 'Ouverture de stock',
    SUPPLIER_RECEIPT: 'Réception fournisseur',
  };
  return map[type] ?? type;
}

export function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// Centralized Motion variants (mobile-first tactile physics & pronounced elevation)
export const EASE_PREMIUM: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const SPRING_SNAPPY = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 30,
  mass: 0.75,
};

export const SPRING_SHEET = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 34,
  mass: 0.85,
};

export const CARD_HOVER_PROPS = {
  whileHover: {
    y: -5,
    scale: 1.018,
    transition: { duration: 0.2, ease: EASE_PREMIUM },
  },
  whileTap: {
    y: -1,
    scale: 0.975,
    transition: { duration: 0.1 },
  },
};

export const LIST_CARD_MOTION = {
  whileHover: {
    y: -3,
    scale: 1.008,
    transition: { duration: 0.18, ease: EASE_PREMIUM },
  },
  whileTap: {
    scale: 0.985,
    transition: { duration: 0.1 },
  },
};

export const BTN_MOTION_PROPS = {
  whileHover: { scale: 1.03, y: -1.5, transition: { duration: 0.16, ease: EASE_PREMIUM } },
  whileTap: { scale: 0.95, y: 0, transition: { duration: 0.08 } },
};

export const STAGGER_CONTAINER = {
  initial: 'hidden',
  animate: 'visible',
  variants: {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: 0.055,
        delayChildren: 0.03,
      },
    },
  },
};

export const STAGGER_ITEM = {
  variants: {
    hidden: { opacity: 0, y: 16, scale: 0.97 },
    visible: {
      opacity: 1,
      y: 0,
      scale: 1,
      transition: { duration: 0.32, ease: EASE_PREMIUM },
    },
  },
};

export const PAGE_TRANSITION = {
  initial: { opacity: 0, y: 18, scale: 0.988 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -10, scale: 0.99 },
  transition: { duration: 0.28, ease: EASE_PREMIUM },
};

export const MODAL_OVERLAY = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.2 },
};

export const MODAL_PANEL = {
  initial: { opacity: 0, scale: 0.92, y: 24 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.95, y: 14 },
  transition: SPRING_SNAPPY,
};

export const BOTTOM_SHEET_PANEL = {
  initial: { opacity: 0, y: '100%' },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: '100%' },
  transition: SPRING_SHEET,
};

export function isSameDay(isoA: string, isoB: string): boolean {
  const a = new Date(isoA);
  const b = new Date(isoB);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function daysAgoIso(days: number, hour = 10, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export function daysFromNowIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}
