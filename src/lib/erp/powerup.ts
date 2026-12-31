import type { ComponentType } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  ClipboardCheck,
  LayoutDashboard,
  MessageSquare,
  PackagePlus,
  ShoppingCart,
  Tag,
  Truck,
  Wallet,
  Warehouse,
} from 'lucide-react';
import type { NavKey } from '@/components/layout/AppShell';
import type { Role } from './types';

/**
 * Power-up mobile-first : raccourcis vers les tâches PRIMORDIALES de chaque
 * interface. Un seul geste depuis n'importe quel écran, sans ouvrir le menu.
 *
 * Règles de contenu :
 * - 6 tâches maximum par espace (grille 3 × 2 sur téléphone, lisible au pouce) ;
 * - la première tâche est toujours l'action de référence de l'espace ;
 * - chaque clé doit correspondre à un module autorisé pour le rôle et posséder
 *   une route dans `NAV_HREF` (vérifié par `tests/af-mobile-powerup.test.ts`).
 */
export type PowerUpTask = {
  /** Module ciblé (navigue via `onNavigate`, jamais d'URL en dur). */
  key: NavKey;
  /** Libellé court, affiché sous l'icône (≤ 22 caractères pour tenir sur 2 lignes). */
  label: string;
  /** Précision métier : reprise en infobulle et en description accessible. */
  hint: string;
  icon: ComponentType<{ className?: string }>;
};

/** Libellé de l'espace affiché dans l'en-tête du power-up. */
export const POWERUP_SPACE_LABEL: Record<Role, string> = {
  OWNER: 'Espace propriétaire',
  CENTRAL_MANAGER: 'Entrepôt central',
  SELLER: 'Boutique',
};

export const POWERUP_TASKS: Record<Role, readonly PowerUpTask[]> = {
  SELLER: [
    { key: 'seller-pos', label: 'Nouvelle vente', hint: 'Encaisser des cartons entiers au prix au kg', icon: ShoppingCart },
    { key: 'seller-cash', label: 'Ma caisse', hint: 'Ouvrir la caisse, encaisser et clôturer', icon: Wallet },
    { key: 'seller-transfers', label: 'Réceptions', hint: 'Cartons livrés par l’entrepôt central', icon: ArrowLeftRight },
    { key: 'seller-stock', label: 'Stock boutique', hint: 'Cartons et kilos réellement disponibles', icon: Warehouse },
    { key: 'seller-signals', label: 'Signaler un manque', hint: 'Alerter le central d’un réapprovisionnement', icon: AlertTriangle },
    { key: 'messages', label: 'Messagerie', hint: 'Échanger avec le central et le propriétaire', icon: MessageSquare },
  ],
  CENTRAL_MANAGER: [
    { key: 'central-receipts', label: 'Arrivage fournisseur', hint: 'Peser et réceptionner les cartons reçus', icon: PackagePlus },
    { key: 'central-count', label: 'Point journalier', hint: 'Compter les cartons et déclarer les écarts', icon: ClipboardCheck },
    { key: 'central-transfers', label: 'Transferts', hint: 'Expédier des cartons vers les boutiques', icon: ArrowLeftRight },
    { key: 'central-stocks', label: 'Stock & lots', hint: 'Lots FEFO, cartons et poids par format', icon: Warehouse },
    { key: 'central-requests', label: 'Alertes & demandes', hint: 'Propositions de réappro des boutiques', icon: AlertTriangle },
    { key: 'central-dashboard', label: 'Tableau central', hint: 'Vue d’ensemble de l’entrepôt', icon: LayoutDashboard },
  ],
  OWNER: [
    { key: 'owner-dashboard', label: 'Vue générale', hint: 'Chiffre d’affaires, marge et alertes', icon: LayoutDashboard },
    { key: 'owner-prices', label: 'Tarifs & prix/kg', hint: 'Fixer le prix au kilo par produit', icon: Tag },
    { key: 'owner-replenishments', label: 'Approvisionnements', hint: 'Valider les demandes des boutiques', icon: Truck },
    { key: 'owner-stocks', label: 'Stocks & anomalies', hint: 'Cartons, poids réels et écarts', icon: Warehouse },
    { key: 'owner-cash', label: 'Caisses & ventes', hint: 'Contrôler les caisses et les ventes', icon: Wallet },
    { key: 'owner-reports', label: 'Analyses & KPI', hint: 'Marges, poids vendus et tendances', icon: BarChart3 },
  ],
};

export function getPowerUpTasks(role: Role): readonly PowerUpTask[] {
  return POWERUP_TASKS[role];
}
