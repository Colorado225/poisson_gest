'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import type { NavKey } from './AppShell';
import { NAV_HREF } from '../../lib/navigation';
import { OwnerDashboard } from '../../features/owner/OwnerDashboard';
import { OwnerSitesView, OwnerStocksAndAnomaliesView } from '../../features/owner/OwnerSitesAndStocks';
import { OwnerCatalogView, OwnerPricesView } from '../../features/owner/OwnerCatalogAndPrices';
import { OwnerPromotionsView } from '../../features/owner/OwnerPromotions';
import { OwnerReplenishmentsView } from '../../features/owner/OwnerReplenishments';
import {
  OwnerPurchasesAnalyticsView,
  OwnerSupplierAccountsView,
  OwnerSupplierInvoicesView, OwnerSuppliersView,
  OwnerSupplierPaymentsView,
} from '../../features/owner/OwnerSupplierFinance';
import {
  OwnerCashAndSalesView,
  OwnerExpensesView,
  OwnerReportsView,
  OwnerSettingsView,
  OwnerUsersView,
} from '../../features/owner/OwnerFinanceAndAdmin';
import {
  CentralDailyCountView,
  CentralDashboard,
  CentralReceiptsView,
  CentralRequestsView,
  CentralStocksView,
  CentralTransfersView,
} from '../../features/central/CentralViews';
import {
  SellerCashView,
  SellerPosView,
  SellerSignalsView,
  SellerStockView,
  SellerTransfersView,
} from '../../features/seller/SellerViews';
import { MessagesView, NotificationsView } from '../../features/shared/MessagingAndNotifications';

export type ViewKey =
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

/**
 * Hôte des vues métier : chaque route Next.js rend une vue riche existante.
 * Les permissions sont vérifiées côté serveur (pages + services) ; ce composant
 * ne fait que la présentation et la navigation.
 */
export function ViewHost({ view }: { view: ViewKey }) {
  const router = useRouter();
  const navigate = (key: NavKey) => router.push(NAV_HREF[key]);

  switch (view) {
    case 'owner-dashboard':
      return <OwnerDashboard onNavigate={navigate} />;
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
    case 'owner-suppliers':
      return <OwnerSuppliersView />;
    case 'owner-supplier-invoices':
      return <OwnerSupplierInvoicesView />;
    case 'owner-supplier-payments':
      return <OwnerSupplierPaymentsView />;
    case 'owner-supplier-accounts':
      return <OwnerSupplierAccountsView />;
    case 'owner-purchases-analytics':
      return <OwnerPurchasesAnalyticsView />;
    case 'owner-cash':
      return <OwnerCashAndSalesView />;
    case 'owner-reports':
      return <OwnerReportsView />;
    case 'owner-users':
      return <OwnerUsersView />;
    case 'owner-settings':
      return <OwnerSettingsView />;
    case 'central-dashboard':
      return <CentralDashboard onNavigate={navigate} />;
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
    case 'messages':
      return <MessagesView />;
    case 'notifications':
      return <NotificationsView />;
  }
}
