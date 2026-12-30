import React, { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { ErpProvider, useErp } from './lib/erp/store';
import { PAGE_TRANSITION } from './lib/erp/format';
import { LoginView } from './components/auth/LoginView';
import { AppShell, getDefaultNavForRole, type NavKey } from './components/layout/AppShell';
import { ToastStack } from './components/ui/Primitives';

// Owner Views
import { OwnerDashboard } from './features/owner/OwnerDashboard';
import { OwnerSitesView, OwnerStocksAndAnomaliesView } from './features/owner/OwnerSitesAndStocks';
import { OwnerCatalogView, OwnerPricesView } from './features/owner/OwnerCatalogAndPrices';
import { OwnerPromotionsView } from './features/owner/OwnerPromotions';
import { OwnerReplenishmentsView } from './features/owner/OwnerReplenishments';
import {
  OwnerCashAndSalesView,
  OwnerExpensesView,
  OwnerReportsView,
  OwnerSettingsView,
  OwnerUsersView,
} from './features/owner/OwnerFinanceAndAdmin';

// Central Views
import {
  CentralDailyCountView,
  CentralDashboard,
  CentralReceiptsView,
  CentralRequestsView,
  CentralStocksView,
  CentralTransfersView,
} from './features/central/CentralViews';

// Seller Views
import {
  SellerCashView,
  SellerPosView,
  SellerSignalsView,
  SellerStockView,
  SellerTransfersView,
} from './features/seller/SellerViews';

// Shared Views
import { MessagesView, NotificationsView } from './features/shared/MessagingAndNotifications';

function ErpRouter() {
  const { currentUser, toasts, dismissToast } = useErp();
  const [activeNav, setActiveNav] = useState<NavKey>('owner-dashboard');

  // Always snap navigation back to role default when user/role changes (strict RBAC)
  useEffect(() => {
    if (currentUser) {
      setActiveNav(getDefaultNavForRole(currentUser.role));
    }
  }, [currentUser?.id, currentUser?.role]);

  if (!currentUser) {
    return (
      <>
        <LoginView />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const renderView = () => {
    // Shared views allowed for all active roles
    if (activeNav === 'messages') return <MessagesView />;
    if (activeNav === 'notifications') return <NotificationsView />;

    // Strict role scoping for views (backed by strict permission checks in services.ts)
    if (currentUser.role === 'OWNER') {
      switch (activeNav) {
        case 'owner-dashboard':
          return <OwnerDashboard onNavigate={setActiveNav} />;
        case 'owner-sites':
          return <OwnerSitesView />;
        case 'owner-catalog':
          return <OwnerCatalogView />;
        case 'owner-prices':
          return <OwnerPricesView />;
        case 'owner-promotions':
          return <OwnerPromotionsView />;
        case 'owner-replenishments':
          return <OwnerReplenishmentsView />;
        case 'owner-stocks':
          return <OwnerStocksAndAnomaliesView />;
        case 'owner-expenses':
          return <OwnerExpensesView />;
        case 'owner-cash':
          return <OwnerCashAndSalesView />;
        case 'owner-reports':
          return <OwnerReportsView />;
        case 'owner-users':
          return <OwnerUsersView />;
        case 'owner-settings':
          return <OwnerSettingsView />;
        default:
          return <OwnerDashboard onNavigate={setActiveNav} />;
      }
    }

    if (currentUser.role === 'CENTRAL_MANAGER') {
      switch (activeNav) {
        case 'central-dashboard':
          return <CentralDashboard onNavigate={setActiveNav} />;
        case 'central-receipts':
          return <CentralReceiptsView />;
        case 'central-stocks':
          return <CentralStocksView />;
        case 'central-count':
          return <CentralDailyCountView />;
        case 'central-requests':
          return <CentralRequestsView />;
        case 'central-transfers':
          return <CentralTransfersView />;
        default:
          return <CentralDashboard onNavigate={setActiveNav} />;
      }
    }

    // SELLER
    switch (activeNav) {
      case 'seller-pos':
        return <SellerPosView />;
      case 'seller-cash':
        return <SellerCashView />;
      case 'seller-stock':
        return <SellerStockView />;
      case 'seller-transfers':
        return <SellerTransfersView />;
      case 'seller-signals':
        return <SellerSignalsView />;
      default:
        return <SellerPosView />;
    }
  };

  return (
    <>
      <AppShell activeNav={activeNav} onNavigate={setActiveNav}>
        <AnimatePresence mode="wait">
          <motion.div key={`${currentUser.id}_${activeNav}`} {...PAGE_TRANSITION}>
            {renderView()}
          </motion.div>
        </AnimatePresence>
      </AppShell>
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErpProvider>
        <ErpRouter />
      </ErpProvider>
    </MotionConfig>
  );
}
