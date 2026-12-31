import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  BarChart,
  Bar,
} from 'recharts';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Tag,
  TrendingUp,
  Wallet,
  Receipt,
} from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import {
  EASE_PREMIUM,
  formatDateShort,
  formatFcfa,
  formatQty,
  isSameDay,
  SPRING_SNAPPY,
  STAGGER_CONTAINER,
} from '../../lib/erp/format';
import { KpiCard, MotionCard, MotionGrid, PageHeader, StatusText } from '../../components/ui/Primitives';
import type { NavKey } from '../../components/layout/AppShell';

export function OwnerDashboard({ onNavigate }: { onNavigate: (nav: NavKey) => void }) {
  const { state, getSiteName, getProductName } = useErp();
  const [period, setPeriod] = useState<'TODAY' | '7D' | '30D' | 'ALL'>('7D');
  const [siteFilter, setSiteFilter] = useState<string>('ALL');

  // Phase 8 (R10) : les comparatifs portent sur les boutiques réelles
  // (triées par nom), plus de codes SHOP_A/SHOP_B en dur.
  const shopSites = [...state.sites]
    .filter((s) => s.type === 'SHOP')
    .sort((a, b) => a.name.localeCompare(b.name));
  const shopA = shopSites[0];
  const shopB = shopSites[1];
  const todayIso = new Date().toISOString();

  const periodLabel =
    period === 'TODAY'
      ? "Aujourd'hui"
      : period === '7D'
        ? '7 derniers jours'
        : period === '30D'
          ? '30 derniers jours'
          : 'Historique complet';

  const matchesPeriod = (iso: string) => {
    if (period === 'ALL') return true;
    if (period === 'TODAY') return isSameDay(iso, todayIso);
    const days = period === '7D' ? 7 : 30;
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - (days - 1));
    return new Date(iso).getTime() >= cutoff.getTime();
  };

  const completedSales = useMemo(
    () =>
      state.sales.filter(
        (s) =>
          s.status === 'COMPLETED' &&
          matchesPeriod(s.createdAt) &&
          (siteFilter === 'ALL' || s.siteId === siteFilter)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.sales, period, siteFilter]
  );

  const metrics = useMemo(() => {
    const netRevenue = completedSales.reduce((s, x) => s + x.netTotalFcfa, 0);
    const totalCogs = completedSales.reduce((s, x) => s + x.totalCogsFcfa, 0);
    const grossMargin = netRevenue - totalCogs;
    const todayRevenue = state.sales
      .filter(
        (s) =>
          s.status === 'COMPLETED' &&
          isSameDay(s.createdAt, todayIso) &&
          (siteFilter === 'ALL' || s.siteId === siteFilter)
      )
      .reduce((s, x) => s + x.netTotalFcfa, 0);
    const validatedExpenses = state.expenses
      .filter((e) => e.status === 'VALIDATED' && matchesPeriod(e.date))
      .reduce((sum, e) => {
        if (siteFilter === 'ALL') return sum + e.amountFcfa;
        const alloc = e.allocations.find((a) => a.siteId === siteFilter);
        return sum + (alloc ? alloc.amountFcfa : 0);
      }, 0);
    const plannedRecurring = state.recurringExpenses
      .filter((r) => r.status !== 'PAID' && (siteFilter === 'ALL' || r.siteScope === siteFilter || r.siteScope === 'COMPANY'))
      .reduce((s, r) => s + r.plannedAmountFcfa, 0);
    const operatingResult = grossMargin - validatedExpenses;
    const pendingApprovals = state.replenishmentRequests.filter(
      (r) =>
        r.status === 'PENDING_OWNER_APPROVAL' &&
        (siteFilter === 'ALL' || r.targetSiteId === siteFilter)
    );
    const activePromos = state.promotions.filter(
      (p) => p.status === 'ACTIVE' && (siteFilter === 'ALL' || p.targetSiteIds.includes(siteFilter))
    );
    const pendingAnomalies = state.anomalies.filter(
      (a) => a.status === 'PENDING_OWNER' && (siteFilter === 'ALL' || a.siteId === siteFilter)
    );

    return {
      netRevenue,
      totalCogs,
      grossMargin,
      todayRevenue,
      validatedExpenses,
      plannedRecurring,
      operatingResult,
      pendingApprovals,
      activePromos,
      pendingAnomalies,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    completedSales,
    state.sales,
    state.expenses,
    state.recurringExpenses,
    state.replenishmentRequests,
    state.promotions,
    state.anomalies,
    period,
    siteFilter,
    todayIso,
  ]);

  const dailySeries = useMemo(() => {
    const windowDays = period === 'TODAY' ? 1 : period === '30D' ? 30 : 7;
    const days: { label: string; boutiqueA: number; boutiqueB: number; marge: number }[] = [];
    for (let i = windowDays - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString();
      const label = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short' }).format(d);
      const daySales = state.sales.filter((s) => s.status === 'COMPLETED' && isSameDay(s.createdAt, iso));
      const revA =
        siteFilter === 'ALL' || siteFilter === shopA?.id
          ? daySales.filter((s) => s.siteId === shopA?.id).reduce((sum, s) => sum + s.netTotalFcfa, 0)
          : 0;
      const revB =
        siteFilter === 'ALL' || siteFilter === shopB?.id
          ? daySales.filter((s) => s.siteId === shopB?.id).reduce((sum, s) => sum + s.netTotalFcfa, 0)
          : 0;
      const cogs = daySales
        .filter((s) => siteFilter === 'ALL' || s.siteId === siteFilter)
        .reduce((sum, s) => sum + s.totalCogsFcfa, 0);
      days.push({
        label,
        boutiqueA: revA,
        boutiqueB: revB,
        marge: revA + revB - cogs,
      });
    }
    return days;
  }, [state.sales, period, siteFilter, shopA?.id, shopB?.id]);

  const shopComparison = useMemo(() => {
    const periodSales = state.sales.filter((s) => s.status === 'COMPLETED' && matchesPeriod(s.createdAt));
    const revA = periodSales
      .filter((s) => s.siteId === shopA?.id)
      .reduce((s, x) => s + x.netTotalFcfa, 0);
    const revB = periodSales
      .filter((s) => s.siteId === shopB?.id)
      .reduce((s, x) => s + x.netTotalFcfa, 0);
    const cogsA = periodSales
      .filter((s) => s.siteId === shopA?.id)
      .reduce((s, x) => s + x.totalCogsFcfa, 0);
    const cogsB = periodSales
      .filter((s) => s.siteId === shopB?.id)
      .reduce((s, x) => s + x.totalCogsFcfa, 0);
    return [
      { name: shopA?.name ?? 'Boutique 1', ca: revA, marge: revA - cogsA },
      { name: shopB?.name ?? 'Boutique 2', ca: revB, marge: revB - cogsB },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.sales, period, shopA?.id, shopB?.id]);

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Tableau de bord propriétaire"
        description="Vision consolidée en FCFA des ventes réelles, marges sur lots, charges affectées et validations en attente."
        actions={
          <>
            <button onClick={() => onNavigate('owner-replenishments')} className="erp-btn-secondary flex-1 sm:flex-initial">
              <ArrowLeftRight className="w-4 h-4" />
              Validations ({metrics.pendingApprovals.length})
            </button>
            <button onClick={() => onNavigate('owner-promotions')} className="erp-btn-primary flex-1 sm:flex-initial">
              <Tag className="w-4 h-4" />
              Promos ({metrics.activePromos.length})
            </button>
          </>
        }
      />

      {/* Period & site filter bar (MAJ.md 12.1 & 16.3) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="erp-segment w-full sm:w-auto overflow-x-auto">
          {[
            { key: 'TODAY', label: 'Auj.' },
            { key: '7D', label: '7 jours' },
            { key: '30D', label: '30 jours' },
            { key: 'ALL', label: 'Tout' },
          ].map((opt) => {
            const active = period === opt.key;
            return (
              <button
                key={opt.key}
                onClick={() => setPeriod(opt.key as typeof period)}
                className={`relative flex-1 sm:flex-initial px-3.5 min-h-[38px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  active ? 'text-white' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="dash-period-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-700 to-sky-600 shadow-md"
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
        <select
          value={siteFilter}
          onChange={(e) => setSiteFilter(e.target.value)}
          aria-label="Filtrer le tableau de bord par boutique"
          className="erp-input w-full sm:!w-auto !py-2 !text-xs font-semibold"
        >
          <option value="ALL">Toutes les boutiques (consolidé)</option>
          {shopA && <option value={shopA.id}>{shopA.name}</option>}
          {shopB && <option value={shopB.id}>{shopB.name}</option>}
        </select>
      </div>

      {/* Primary KPI Grid — 2 crisp elevated cards per row on mobile */}
      <MotionGrid className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label={`CA net (${period === 'ALL' ? 'total' : period === 'TODAY' ? "auj." : period === '7D' ? '7j' : '30j'})`}
          value={formatFcfa(metrics.netRevenue)}
          sublabel={`Auj. : ${formatFcfa(metrics.todayRevenue)} · ${completedSales.length} v.`}
          icon={<TrendingUp className="w-4 h-4" />}
          tone="ocean"
          onClick={() => onNavigate('owner-reports')}
        />
        <KpiCard
          label="Marge brute"
          value={formatFcfa(metrics.grossMargin)}
          sublabel={`COGS : ${formatFcfa(metrics.totalCogs)}`}
          icon={<Wallet className="w-4 h-4" />}
          tone="teal"
          onClick={() => onNavigate('owner-reports')}
        />
        <KpiCard
          label="Résultat estimé"
          value={formatFcfa(metrics.operatingResult)}
          sublabel={`Charges : ${formatFcfa(metrics.validatedExpenses)}`}
          icon={<Receipt className="w-4 h-4" />}
          tone={metrics.operatingResult >= 0 ? 'default' : 'red'}
          onClick={() => onNavigate('owner-expenses')}
        />
        <KpiCard
          label="À décider"
          value={String(metrics.pendingApprovals.length + metrics.pendingAnomalies.length)}
          sublabel={`${metrics.pendingApprovals.length} réappro. · ${metrics.pendingAnomalies.length} anom.`}
          icon={<AlertTriangle className="w-4 h-4" />}
          tone={metrics.pendingApprovals.length + metrics.pendingAnomalies.length > 0 ? 'amber' : 'teal'}
          onClick={() => onNavigate('owner-replenishments')}
        />
      </MotionGrid>

      {/* Charts Row */}
      <motion.div {...STAGGER_CONTAINER} className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
        <MotionCard className="p-4 sm:p-5 xl:col-span-8">
          <div className="mb-3 sm:mb-4">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-50">
              Ventes journalières — {periodLabel}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Montants nets encaissés après remises · {siteFilter === 'ALL' ? 'Toutes boutiques' : getSiteName(siteFilter)} · FCFA
            </p>
          </div>
          <div className="h-[220px] sm:h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradA" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0369a1" stopOpacity={0.34} />
                    <stop offset="95%" stopColor="#0369a1" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gradB" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0d9488" stopOpacity={0.34} />
                    <stop offset="95%" stopColor="#0d9488" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  width={40}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatFcfa(Number(value)),
                    name === 'boutiqueA'
                      ? (shopA?.name ?? 'Boutique 1')
                      : name === 'boutiqueB'
                        ? (shopB?.name ?? 'Boutique 2')
                        : 'Marge brute',
                  ]}
                  contentStyle={{
                    borderRadius: 14,
                    border: '1.5px solid rgba(3,105,161,0.28)',
                    boxShadow: '0 12px 28px rgba(7,25,41,0.18)',
                    fontSize: 12,
                  }}
                />
                <Area type="monotone" dataKey="boutiqueA" stroke="#0369a1" strokeWidth={2.5} fill="url(#gradA)" />
                <Area type="monotone" dataKey="boutiqueB" stroke="#0d9488" strokeWidth={2.5} fill="url(#gradB)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-sky-700" />
              {shopA?.name ?? 'Boutique 1'}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-teal-600" />
              {shopB?.name ?? 'Boutique 2'}
            </span>
          </div>
        </MotionCard>

        <MotionCard className="p-4 sm:p-5 xl:col-span-4 flex flex-col">
          <div className="mb-3 sm:mb-4">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-50">
              Comparatif CA & marge
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Hors transferts internes
            </p>
          </div>
          <div className="h-[200px] sm:h-[220px] w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={shopComparison} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  width={40}
                />
                <Tooltip
                  formatter={(val: unknown) => formatFcfa(Number(val))}
                  contentStyle={{
                    borderRadius: 14,
                    border: '1.5px solid rgba(3,105,161,0.28)',
                    boxShadow: '0 12px 28px rgba(7,25,41,0.18)',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="ca" name="CA net" fill="#0369a1" radius={[8, 8, 0, 0]} />
                <Bar dataKey="marge" name="Marge brute" fill="#0d9488" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="pt-3 mt-3 border-t border-[var(--border-subtle)] text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Charges programmées</span>
            <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
              {formatFcfa(metrics.plannedRecurring)}
            </span>
          </div>
        </MotionCard>
      </motion.div>

      {/* Action Queues Row */}
      <motion.div {...STAGGER_CONTAINER} className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <MotionCard className="p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3.5">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-50">
              Demandes à valider
            </h2>
            <button
              onClick={() => onNavigate('owner-replenishments')}
              className="text-xs font-bold text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer min-h-[36px]"
            >
              Tout voir
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {metrics.pendingApprovals.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              Aucune demande en attente d’approbation.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {metrics.pendingApprovals.slice(0, 4).map((req) => (
                <motion.button
                  key={req.id}
                  whileHover={{ x: 4 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={() => onNavigate('owner-replenishments')}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      {getProductName(req.productId)} · {getSiteName(req.targetSiteId)}
                    </div>
                    <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {req.reference} · {formatDateShort(req.proposedAt)} · {formatQty(req.proposedQty, req.unit)}
                    </div>
                  </div>
                  <StatusText tone="warning">À valider</StatusText>
                </motion.button>
              ))}
            </div>
          )}
        </MotionCard>

        <MotionCard className="p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3.5">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-50">
              Promotions actives
            </h2>
            <button
              onClick={() => onNavigate('owner-promotions')}
              className="text-xs font-bold text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer min-h-[36px]"
            >
              Gérer
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {metrics.activePromos.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              Aucune promotion active actuellement.
            </p>
          ) : (
            <div className="space-y-4">
              {metrics.activePromos.slice(0, 3).map((promo) => {
                const alloc = promo.allocations[0];
                const pct = alloc ? Math.round((alloc.consumedQuota / alloc.initialQuota) * 100) : 0;
                return (
                  <div key={promo.id} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                      <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {promo.name}
                      </span>
                      <span className="font-mono-num text-xs font-bold text-teal-700 dark:text-teal-300 shrink-0">
                        {promo.discountType === 'PERCENTAGE'
                          ? `-${promo.discountValue} %`
                          : `-${formatFcfa(promo.discountValue)}`}
                      </span>
                    </div>
                    {alloc && (
                      <>
                        <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden shadow-inner">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(100, pct)}%` }}
                            transition={{ duration: 0.65, ease: EASE_PREMIUM }}
                            className="h-full bg-gradient-to-r from-teal-500 to-sky-500 rounded-full"
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                          <span>{getSiteName(alloc.siteId)}</span>
                          <span className="font-mono-num font-semibold">
                            Reste {formatQty(alloc.remainingQuota, alloc.unit)} / {formatQty(alloc.initialQuota, alloc.unit)}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </MotionCard>
      </motion.div>
    </div>
  );
}
