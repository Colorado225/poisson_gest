import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Anchor,
  ArrowLeftRight,
  Banknote,
  BarChart3,
  Bell,
  Building2,
  ClipboardCheck,
  FileText,
  Fish,
  LayoutDashboard,
  LogOut,
  UserRound,
  Menu,
  MessageSquare,
  Moon,
  PackagePlus,
  Receipt,
  Scale,
  Search,
  Settings,
  ShoppingCart,
  Sun,
  Tag,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Warehouse,
  X,
  AlertTriangle,
  Activity,
} from 'lucide-react';
import { TaskPowerUp } from './TaskPowerUp';
import { useErp } from '../../lib/erp/store';
import { formatRoleLabel, SPRING_SNAPPY, SPRING_SHEET } from '../../lib/erp/format';
import type { Role } from '../../lib/erp/types';

export type NavKey =
  | 'owner-dashboard'
  | 'owner-sites'
  | 'owner-catalog'
  | 'owner-prices'
  | 'owner-promotions'
  | 'owner-replenishments'
  | 'owner-stocks'
  | 'owner-expenses'
  | 'owner-suppliers'
  | 'owner-supplier-invoices'
  | 'owner-supplier-payments'
  | 'owner-supplier-accounts'
  | 'owner-purchases-analytics'
  | 'owner-cash'
  | 'owner-reports'
  | 'owner-users'
  | 'owner-settings'
  | 'owner-monitoring'
  | 'central-dashboard'
  | 'central-receipts'
  | 'central-stocks'
  | 'central-count'
  | 'central-requests'
  | 'central-transfers'
  | 'seller-pos'
  | 'seller-cash'
  | 'seller-stock'
  | 'seller-transfers'
  | 'seller-signals'
  | 'messages'
  | 'notifications';

type NavItem = {
  key: NavKey;
  label: string;
  shortLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
};

export function getDefaultNavForRole(role: Role): NavKey {
  if (role === 'OWNER') return 'owner-dashboard';
  if (role === 'CENTRAL_MANAGER') return 'central-dashboard';
  return 'seller-pos';
}

export function AppShell({
  activeNav,
  onNavigate,
  children,
}: {
  activeNav: NavKey;
  onNavigate: (key: NavKey) => void;
  children: React.ReactNode;
}) {
  const {
    state,
    currentUser,
    theme,
    toggleTheme,
    signOut,
    getSiteName,
    unreadNotificationsCount,
    unreadMessagesCount,
  } = useErp();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const searchResults = useMemo(() => {
    if (!currentUser) return [];
    const q = searchQuery.trim().toLowerCase();
    const hits: { id: string; label: string; meta: string; nav: NavKey }[] = [];

    const allowedNavKeys: { key: NavKey; label: string }[] =
      currentUser.role === 'OWNER'
        ? [
            { key: 'owner-dashboard', label: 'Vue générale' },
            { key: 'owner-sites', label: 'Établissements' },
            { key: 'owner-replenishments', label: 'Réapprovisionnements' },
            { key: 'owner-stocks', label: 'Stocks & anomalies' },
            { key: 'owner-catalog', label: 'Catalogue' },
            { key: 'owner-prices', label: 'Tarifs' },
            { key: 'owner-promotions', label: 'Promotions' },
            { key: 'owner-cash', label: 'Caisses & ventes' },
            { key: 'owner-expenses', label: 'Charges & dépenses' },
            { key: 'owner-reports', label: 'Analyses & KPI' },
            { key: 'owner-users', label: 'Utilisateurs' },
            { key: 'owner-monitoring', label: 'Supervision' },
            { key: 'owner-settings', label: 'Paramètres & sauvegardes' },
            { key: 'messages', label: 'Messagerie' },
            { key: 'notifications', label: 'Notifications' },
          ]
        : currentUser.role === 'CENTRAL_MANAGER'
          ? [
              { key: 'central-dashboard', label: 'Tableau central' },
              { key: 'central-receipts', label: 'Arrivages fournisseur' },
              { key: 'central-stocks', label: 'Stock & lots' },
              { key: 'central-count', label: 'Point journalier' },
              { key: 'central-requests', label: 'Alertes & demandes' },
              { key: 'central-transfers', label: 'Transferts' },
              { key: 'messages', label: 'Messagerie' },
              { key: 'notifications', label: 'Notifications' },
            ]
          : [
              { key: 'seller-pos', label: 'Nouvelle vente' },
              { key: 'seller-cash', label: 'Ma caisse' },
              { key: 'seller-stock', label: 'Stock boutique' },
              { key: 'seller-transfers', label: 'Réceptions' },
              { key: 'seller-signals', label: 'Signaler un manque' },
              { key: 'messages', label: 'Messagerie' },
              { key: 'notifications', label: 'Notifications' },
            ];

    for (const item of allowedNavKeys) {
      if (!q || item.label.toLowerCase().includes(q)) {
        hits.push({ id: `nav_${item.key}`, label: item.label, meta: 'Module', nav: item.key });
      }
    }

    if (q) {
      const prodNav: NavKey =
        currentUser.role === 'OWNER'
          ? 'owner-catalog'
          : currentUser.role === 'CENTRAL_MANAGER'
            ? 'central-stocks'
            : 'seller-stock';
      for (const p of state.products) {
        if (p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)) {
          hits.push({ id: `prod_${p.id}`, label: p.name, meta: `Produit · ${p.sku}`, nav: prodNav });
        }
      }

      if (currentUser.role === 'OWNER' || currentUser.role === 'CENTRAL_MANAGER') {
        for (const r of state.replenishmentRequests) {
          if (r.reference.toLowerCase().includes(q)) {
            hits.push({
              id: `rep_${r.id}`,
              label: r.reference,
              meta: 'Demande de réapprovisionnement',
              nav: currentUser.role === 'OWNER' ? 'owner-replenishments' : 'central-requests',
            });
          }
        }
      }

      for (const t of state.transfers) {
        const permitted =
          currentUser.role !== 'SELLER' || t.destinationSiteId === currentUser.assignedSiteId;
        if (permitted && t.reference.toLowerCase().includes(q)) {
          hits.push({
            id: `trf_${t.id}`,
            label: t.reference,
            meta: 'Transfert',
            nav:
              currentUser.role === 'OWNER'
                ? 'owner-replenishments'
                : currentUser.role === 'CENTRAL_MANAGER'
                  ? 'central-transfers'
                  : 'seller-transfers',
          });
        }
      }

      for (const s of state.sales) {
        const permitted =
          currentUser.role === 'OWNER' ||
          (currentUser.role === 'SELLER' && s.siteId === currentUser.assignedSiteId);
        if (permitted && s.reference.toLowerCase().includes(q)) {
          hits.push({
            id: `sale_${s.id}`,
            label: s.reference,
            meta: 'Vente',
            nav: currentUser.role === 'OWNER' ? 'owner-cash' : 'seller-pos',
          });
        }
      }
    }

    return hits.slice(0, 10);
  }, [currentUser, searchQuery, state.products, state.replenishmentRequests, state.transfers, state.sales]);

  if (!currentUser) return null;

  const pendingApprovalsCount = state.replenishmentRequests.filter(
    (r) => r.status === 'PENDING_OWNER_APPROVAL'
  ).length;

  const pendingAnomaliesCount = state.anomalies.filter(
    (a) => a.status === 'PENDING_OWNER'
  ).length;

  const pendingDispatchesCount = state.transfers.filter(
    (t) => t.status === 'PREPARING'
  ).length;

  const sellerPendingTransfers = state.transfers.filter(
    (t) => t.destinationSiteId === currentUser.assignedSiteId && t.status === 'DISPATCHED'
  ).length;

  const activeAlertsCount = state.alerts.filter((a) => a.status === 'ACTIVE').length;

  // Refonte boutique : la coquille adopte une variante « lagune & sable »
  // uniquement pour le vendeur ; propriétaire et central conservent le navy.
  const isBoutique = currentUser.role === 'SELLER';

  const ownerNav: NavItem[] = [
    { key: 'owner-dashboard', label: 'Vue générale', shortLabel: 'Accueil', icon: LayoutDashboard },
    { key: 'owner-sites', label: 'Établissements', shortLabel: 'Sites', icon: Building2 },
    { key: 'owner-replenishments', label: 'Réapprovisionnements', shortLabel: 'Réappro', icon: ArrowLeftRight, badge: pendingApprovalsCount },
    { key: 'owner-stocks', label: 'Stocks & anomalies', shortLabel: 'Stocks', icon: Warehouse, badge: pendingAnomaliesCount },
    { key: 'owner-catalog', label: 'Catalogue', icon: Fish },
    { key: 'owner-prices', label: 'Tarifs', icon: Receipt },
    { key: 'owner-promotions', label: 'Promotions', shortLabel: 'Promos', icon: Tag },
    { key: 'owner-cash', label: 'Caisses & ventes', shortLabel: 'Caisses', icon: Wallet },
    { key: 'owner-expenses', label: 'Charges & dépenses', icon: Receipt },
    { key: 'owner-suppliers', label: 'Fournisseurs', icon: Truck },
    { key: 'owner-supplier-invoices', label: 'Factures fournisseurs', shortLabel: 'Factures', icon: FileText },
    { key: 'owner-supplier-payments', label: 'Paiements fournisseurs', shortLabel: 'Paiements', icon: Banknote },
    { key: 'owner-supplier-accounts', label: 'Comptes fournisseurs', shortLabel: 'Comptes', icon: Scale },
    { key: 'owner-reports', label: 'Analyses & KPI', icon: BarChart3 },
    { key: 'owner-purchases-analytics', label: 'Analyses achats & coûts', shortLabel: 'Achats', icon: TrendingUp },
    { key: 'owner-users', label: 'Utilisateurs', icon: Users },
    { key: 'messages', label: 'Messagerie', icon: MessageSquare, badge: unreadMessagesCount },
    { key: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotificationsCount },
    { key: 'owner-monitoring', label: 'Supervision', shortLabel: 'Supervision', icon: Activity },
    { key: 'owner-settings', label: 'Paramètres', icon: Settings },
  ];

  const centralNav: NavItem[] = [
    { key: 'central-dashboard', label: 'Tableau central', shortLabel: 'Accueil', icon: LayoutDashboard },
    { key: 'central-receipts', label: 'Arrivages fournisseur', shortLabel: 'Arrivages', icon: PackagePlus },
    { key: 'central-stocks', label: 'Stock & lots', shortLabel: 'Stocks', icon: Warehouse },
    { key: 'central-count', label: 'Point journalier', shortLabel: 'Pointage', icon: ClipboardCheck },
    { key: 'central-requests', label: 'Alertes & demandes', shortLabel: 'Alertes', icon: AlertTriangle, badge: activeAlertsCount },
    { key: 'central-transfers', label: 'Transferts', shortLabel: 'Transferts', icon: ArrowLeftRight, badge: pendingDispatchesCount },
    { key: 'messages', label: 'Messagerie', icon: MessageSquare, badge: unreadMessagesCount },
    { key: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotificationsCount },
  ];

  const sellerNav: NavItem[] = [
    { key: 'seller-pos', label: 'Nouvelle vente', shortLabel: 'Vente', icon: ShoppingCart },
    { key: 'seller-cash', label: 'Ma caisse', shortLabel: 'Caisse', icon: Wallet },
    { key: 'seller-stock', label: 'Stock boutique', shortLabel: 'Stock', icon: Warehouse },
    { key: 'seller-transfers', label: 'Réceptions', shortLabel: 'Livraisons', icon: ArrowLeftRight, badge: sellerPendingTransfers },
    { key: 'seller-signals', label: 'Signaler un manque', shortLabel: 'Alerte', icon: AlertTriangle },
    { key: 'messages', label: 'Messagerie', icon: MessageSquare, badge: unreadMessagesCount },
    { key: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotificationsCount },
  ];

  const navItems =
    currentUser.role === 'OWNER'
      ? ownerNav
      : currentUser.role === 'CENTRAL_MANAGER'
        ? centralNav
        : sellerNav;

  // 4 primary thumb-zone tabs + "Menu" trigger for mobile bottom nav (keeps 5 crisp columns)
  const mobileBottomKeys: NavKey[] =
    currentUser.role === 'OWNER'
      ? ['owner-dashboard', 'owner-replenishments', 'owner-stocks', 'owner-promotions']
      : currentUser.role === 'CENTRAL_MANAGER'
        ? ['central-dashboard', 'central-receipts', 'central-stocks', 'central-transfers']
        : ['seller-pos', 'seller-cash', 'seller-stock', 'seller-transfers'];

  const mobileTabs = mobileBottomKeys
    .map((key) => navItems.find((n) => n.key === key))
    .filter((item): item is NavItem => Boolean(item));

  const activeItemLabel = navItems.find((i) => i.key === activeNav)?.label ?? 'Accueil';

  const handleSelectNav = (key: NavKey) => {
    onNavigate(key);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div
      className={`flex flex-col h-full text-slate-200 select-none shadow-2xl ${
        isBoutique
          ? 'bg-gradient-to-b from-[#0a3d37] via-[#0d4f47] to-[#062a26] border-r border-teal-200/20'
          : 'bg-[#061524] border-r border-sky-400/15'
      }`}
    >
      {/* Brand */}
      <div className="flex items-center justify-between px-5 h-16 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl shadow-lg flex items-center justify-center shrink-0 border ${
              isBoutique
                ? 'bg-gradient-to-br from-amber-400/45 to-teal-300/25 border-amber-200/45 shadow-teal-950/60 text-amber-100'
                : 'bg-gradient-to-br from-sky-400/30 to-teal-400/20 border-sky-300/35 shadow-sky-950/60 text-sky-200'
            }`}
          >
            <Anchor className="w-4 h-4" />
          </div>
          <span className="font-display text-sm font-bold tracking-tight text-white truncate">
            PoissonneriePro CI
          </span>
        </div>
        <button
          onClick={() => setMobileOpen(false)}
          className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          aria-label="Fermer le menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Role context */}
      <div className="px-5 py-3.5 border-b border-white/10 bg-white/[0.02]">
        <div className={`text-[11px] font-semibold ${isBoutique ? 'text-amber-300' : 'text-sky-300'}`}>
          {formatRoleLabel(currentUser.role)}
        </div>
        <div className="text-xs text-slate-300 truncate mt-0.5">
          {currentUser.assignedSiteId ? getSiteName(currentUser.assignedSiteId) : 'Direction générale'}
        </div>
      </div>

      {/* Nav links */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.key;
          return (
            <motion.button
              key={item.key}
              whileHover={{ x: 3 }}
              whileTap={{ scale: 0.97 }}
              transition={{ duration: 0.14 }}
              onClick={() => handleSelectNav(item.key)}
              className={`relative w-full flex items-center justify-between gap-2.5 px-3 min-h-[44px] lg:min-h-[40px] rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'text-white'
                  : 'text-slate-300/85 hover:bg-white/6 hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="sidebar-active-pill"
                  transition={SPRING_SNAPPY}
                  className={`absolute inset-0 rounded-xl border shadow-lg ${
                    isBoutique
                      ? 'bg-gradient-to-r from-teal-400/50 to-emerald-400/20 border-teal-200/45 shadow-teal-950/50'
                      : 'bg-gradient-to-r from-sky-600/45 to-sky-500/20 border-sky-300/40 shadow-sky-950/50'
                  }`}
                />
              )}
              <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? (isBoutique ? 'text-teal-100' : 'text-sky-200') : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="relative z-10 font-mono-num text-[11px] font-bold text-amber-300 shrink-0">
                  {item.badge}
                </span>
              )}
            </motion.button>
          );
        })}
      </nav>

      {/* Mobile role switch + Footer / Logout */}
      <div className="p-3 border-t border-white/10 space-y-2.5 bg-black/15 pb-safe">
        <div className="px-2 py-1">
          <div className="text-xs font-semibold text-white truncate">{currentUser.name}</div>
          <div className="text-[11px] text-slate-400 truncate">{currentUser.email}</div>
        </div>
        <Link
          href="/compte"
          onClick={() => setMobileOpen(false)}
          className="w-full min-h-[42px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-white/15 bg-white/5 text-xs font-semibold text-slate-200 hover:bg-white/12 hover:text-white transition-colors"
        >
          <UserRound className="w-4 h-4" />
          Mon compte
        </Link>
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.96 }}
          onClick={() => void signOut()}
          className="w-full min-h-[42px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-white/15 bg-white/5 text-xs font-semibold text-slate-200 hover:bg-white/12 hover:text-white transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Déconnexion
        </motion.button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col sticky top-0 h-screen z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={SPRING_SHEET}
              className="relative z-10 w-72 max-w-[85vw] h-full"
            >
              {sidebarContent}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Topbar (compact 52px on mobile so Top + Bottom <= 15% of phone screen!) */}
        <header
          className="sticky top-0 z-30 h-[52px] lg:h-16 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5 border-b-[1.5px] border-[var(--border-card)] bg-[var(--bg-surface)]/92 backdrop-blur-md"
          style={{ boxShadow: 'var(--shadow-header)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <motion.button
              whileTap={{ scale: 0.92 }}
              onClick={() => setMobileOpen(true)}
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface-muted)] text-slate-700 dark:text-slate-200 cursor-pointer shrink-0 shadow-xs"
              aria-label="Ouvrir le menu"
            >
              <Menu className="w-5 h-5" />
            </motion.button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-500 dark:text-slate-400 whitespace-nowrap">
                {formatRoleLabel(currentUser.role)}
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-600">/</span>
              <span className="font-display font-bold text-slate-900 dark:text-slate-50 truncate text-[15px] sm:text-sm">
                {activeItemLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <motion.button
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.94 }}
              onClick={() => setSearchOpen(true)}
              className="flex items-center justify-center gap-2 min-w-[40px] min-h-[40px] sm:px-3 rounded-xl border-[1.5px] border-[var(--border-card)] bg-[var(--bg-surface)] text-xs font-medium text-slate-600 dark:text-slate-300 shadow-sm hover:border-[var(--border-card-strong)] transition-colors cursor-pointer"
              aria-label="Recherche rapide"
            >
              <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">Rechercher…</span>
              <span className="hidden lg:inline font-mono-num text-[10px] text-slate-400">Ctrl+K</span>
            </motion.button>

            <motion.button
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.92 }}
              onClick={() => onNavigate('notifications')}
              className="relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border-[1.5px] border-[var(--border-card)] bg-[var(--bg-surface)] text-slate-700 dark:text-slate-200 shadow-sm hover:border-[var(--border-card-strong)] transition-colors cursor-pointer"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={SPRING_SNAPPY}
                  className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center font-mono-num shadow-md shadow-rose-600/40"
                >
                  {unreadNotificationsCount}
                </motion.span>
              )}
            </motion.button>

            <motion.button
              whileHover={{ scale: 1.06, rotate: 10 }}
              whileTap={{ scale: 0.92, rotate: -10 }}
              onClick={toggleTheme}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border-[1.5px] border-[var(--border-card)] bg-[var(--bg-surface)] text-slate-700 dark:text-slate-200 shadow-sm hover:border-[var(--border-card-strong)] transition-colors cursor-pointer"
              aria-label="Basculer le thème"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </motion.button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-3.5 pt-4 pb-mobile-nav sm:px-6 sm:pt-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation Bar (60px height) */}
      <nav
        aria-label="Navigation principale mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t-[1.5px] border-[var(--border-card)] bg-[var(--bg-surface)]/95 backdrop-blur-lg pb-safe"
        style={{ boxShadow: 'var(--shadow-nav)' }}
      >
        <div className="grid grid-cols-5 items-center h-[58px] px-1">
          {mobileTabs.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            return (
              <motion.button
                key={item.key}
                whileTap={{ scale: 0.9 }}
                onClick={() => handleSelectNav(item.key)}
                className="relative flex flex-col items-center justify-center gap-0.5 h-full min-w-0 px-1 cursor-pointer"
              >
                {active && (
                  <motion.span
                    layoutId="mobile-bottom-indicator"
                    transition={SPRING_SNAPPY}
                    className={`absolute inset-x-1.5 inset-y-1 rounded-2xl border shadow-sm ${
                      isBoutique
                        ? 'bg-teal-600/15 dark:bg-teal-400/20 border-teal-600/30 dark:border-teal-400/30'
                        : 'bg-sky-600/12 dark:bg-sky-400/18 border-sky-500/25'
                    }`}
                  />
                )}
                <span className="relative z-10 flex items-center justify-center">
                  <Icon
                    className={`w-5 h-5 transition-colors ${
                      active
                        ? isBoutique
                          ? 'text-teal-700 dark:text-teal-300'
                          : 'text-sky-700 dark:text-sky-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center font-mono-num shadow-sm">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span
                  className={`relative z-10 text-[10px] leading-tight truncate max-w-full ${
                    active
                      ? isBoutique
                        ? 'font-bold text-teal-800 dark:text-teal-200'
                        : 'font-bold text-sky-800 dark:text-sky-200'
                      : 'font-medium text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.shortLabel ?? item.label}
                </span>
              </motion.button>
            );
          })}

          <motion.button
            whileTap={{ scale: 0.9 }}
            onClick={() => setMobileOpen(true)}
            className="relative flex flex-col items-center justify-center gap-0.5 h-full min-w-0 px-1 cursor-pointer"
            aria-label="Plus de modules"
          >
            <Menu className="w-5 h-5 text-slate-500 dark:text-slate-400" />
            <span className="text-[10px] leading-tight font-medium text-slate-500 dark:text-slate-400">
              Plus
            </span>
          </motion.button>
        </div>
      </nav>

      {/* Power-up mobile-first : tâches primordiales de l'espace courant,
          ancré dans la zone du pouce (au-dessus de la barre d'onglets). */}
      <TaskPowerUp
        role={currentUser.role}
        tone={isBoutique ? 'boutique' : 'standard'}
        activeNav={activeNav}
        badges={{
          'seller-transfers': sellerPendingTransfers,
          'central-requests': activeAlertsCount,
          'central-transfers': pendingDispatchesCount,
          messages: unreadMessagesCount,
        }}
        onSelect={handleSelectNav}
      />

      {/* Role-scoped Quick Search Modal */}
      <AnimatePresence>
        {searchOpen && (
          <div className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-3 sm:px-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSearchOpen(false)}
              className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, y: -18, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.96 }}
              transition={SPRING_SNAPPY}
              className="relative z-10 w-full max-w-lg rounded-2xl bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-card-strong)] overflow-hidden"
              style={{ boxShadow: 'var(--shadow-modal)' }}
            >
              <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-[var(--border-subtle)]">
                <Search className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <input
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Rechercher module, produit ou réf. (VTE, REP, TRF)…"
                  className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                />
                <button
                  onClick={() => setSearchOpen(false)}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  aria-label="Fermer la recherche"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="max-h-[55dvh] overflow-y-auto divide-y divide-[var(--border-subtle)]">
                {searchResults.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Aucun résultat autorisé pour « {searchQuery} ».
                  </div>
                ) : (
                  searchResults.map((hit) => (
                    <motion.button
                      key={hit.id}
                      whileHover={{ x: 3 }}
                      onClick={() => {
                        onNavigate(hit.nav);
                        setSearchOpen(false);
                        setSearchQuery('');
                      }}
                      className="w-full min-h-[48px] px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-sky-50/70 dark:hover:bg-sky-950/35 transition-colors cursor-pointer"
                    >
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {hit.label}
                      </span>
                      <span className="text-[11px] text-slate-500 shrink-0">{hit.meta}</span>
                    </motion.button>
                  ))
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
