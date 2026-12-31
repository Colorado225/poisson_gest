import type { NavKey } from '@/components/layout/AppShell';

/** Correspondance entre les modules métier et les routes Next.js. */
export const NAV_HREF: Record<NavKey, string> = {
  'owner-dashboard': '/proprietaire/dashboard',
  'owner-sites': '/proprietaire/etablissements',
  'owner-catalog': '/proprietaire/catalogue',
  'owner-prices': '/proprietaire/prix',
  'owner-promotions': '/proprietaire/promotions',
  'owner-replenishments': '/proprietaire/approvisionnements',
  'owner-stocks': '/proprietaire/stocks',
  'owner-expenses': '/proprietaire/charges',
  'owner-suppliers': '/proprietaire/fournisseurs',
  'owner-supplier-invoices': '/proprietaire/factures-fournisseurs',
  'owner-supplier-payments': '/proprietaire/paiements-fournisseurs',
  'owner-supplier-accounts': '/proprietaire/comptes-fournisseurs',
  'owner-purchases-analytics': '/proprietaire/analyses-achats',
  'owner-cash': '/proprietaire/caisses',
  'owner-reports': '/proprietaire/rapports',
  'owner-users': '/proprietaire/utilisateurs',
  'owner-settings': '/proprietaire/parametres',
  'owner-monitoring': '/proprietaire/supervision',
  'central-dashboard': '/entrepot/dashboard',
  'central-receipts': '/entrepot/arrivages',
  'central-stocks': '/entrepot/stocks',
  'central-count': '/entrepot/inventaire',
  'central-requests': '/entrepot/demandes',
  'central-transfers': '/entrepot/transferts',
  'seller-pos': '/boutique/vente',
  'seller-cash': '/boutique/caisse',
  'seller-stock': '/boutique/stock',
  'seller-transfers': '/boutique/receptions',
  'seller-signals': '/boutique/signalements',
  messages: '/messages',
  notifications: '/notifications',
};

const HREF_NAV = Object.fromEntries(
  Object.entries(NAV_HREF).map(([key, href]) => [href, key])
) as Record<string, NavKey>;

export function navKeyFromPath(pathname: string): NavKey | null {
  if (HREF_NAV[pathname]) return HREF_NAV[pathname]!;
  const match = Object.keys(HREF_NAV)
    .filter((href) => pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
  return match ? HREF_NAV[match]! : null;
}

export function defaultNavForRole(role: 'OWNER' | 'CENTRAL_MANAGER' | 'SELLER'): NavKey {
  if (role === 'OWNER') return 'owner-dashboard';
  if (role === 'CENTRAL_MANAGER') return 'central-dashboard';
  return 'seller-pos';
}
