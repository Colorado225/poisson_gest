import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Building2, Check, Download, MapPin, ShieldAlert, X } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateTime, formatFcfa, formatMovementType, formatQty, SPRING_SNAPPY } from '../../lib/erp/format';
import { downloadCsv } from '../../lib/erp/csv';
import { Modal, MotionCard, MotionGrid, PageHeader, ProductThumb, StatusText, Field } from '../../components/ui/Primitives';

export function OwnerSitesView() {
  const { state, getActivePrices } = useErp();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Établissements"
        description="Hiérarchie opérationnelle : l’entrepôt central approvisionne exclusivement les deux boutiques. Aucune vente consommateur n’a lieu au central."
      />

      <MotionGrid className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
        {state.sites.map((site) => {
          const balances = state.balances.filter((b) => b.siteId === site.id);
          const sales = state.sales.filter((s) => s.siteId === site.id && s.status === 'COMPLETED');
          const revenue = sales.reduce((sum, s) => sum + s.netTotalFcfa, 0);
          const sellers = state.users.filter((u) => u.assignedSiteId === site.id);

          return (
            <MotionCard key={site.id} className="p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {site.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    {site.location}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
              </div>

              <div className="py-3 border-y border-[var(--border-subtle)] grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Fonction</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {site.type === 'CENTRAL_WAREHOUSE' ? 'Stockage & distribution' : 'Vente au détail'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {site.type === 'CENTRAL_WAREHOUSE' ? 'Lots actifs' : 'CA net'}
                  </div>
                  <div className="font-mono-num font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {site.type === 'CENTRAL_WAREHOUSE'
                      ? `${state.lots.filter((l) => l.siteId === site.id && l.status === 'AVAILABLE').length} lots`
                      : formatFcfa(revenue)}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Stocks disponibles
                </div>
                <div className="space-y-2">
                  {state.products.map((prod) => {
                    const bal = balances.find((b) => b.productId === prod.id);
                    const thr = state.thresholds.find((t) => t.siteId === site.id && t.productId === prod.id)?.minQty ?? 0;
                    const qty = bal?.availableQty ?? 0;
                    const low = qty <= thr;
                    return (
                      <div key={prod.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-700 dark:text-slate-300 truncate">{prod.name}</span>
                        <span className={`font-mono-num font-semibold shrink-0 ${low ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}`}>
                          {formatQty(qty, prod.stockUnit)}
                          {bal && bal.inTransitQty > 0 ? ` (+${formatQty(bal.inTransitQty, prod.stockUnit)} transit)` : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-auto pt-3 border-t border-[var(--border-subtle)] text-xs text-slate-500 dark:text-slate-400">
                Équipe : {sellers.map((u) => u.name).join(', ') || 'Direction'} · Tarifs ({state.products[0]?.name ?? 'Catalogue'} : pièce {formatFcfa(getActivePrices(state.products[0]?.id ?? '').PIECE)} · kg {formatFcfa(getActivePrices(state.products[0]?.id ?? '').KG)})
              </div>
            </MotionCard>
          );
        })}
      </MotionGrid>
    </div>
  );
}

export function OwnerStocksAndAnomaliesView() {
  const { state, getSiteName, getProductName, getUserName, resolveAnomaly, updateThreshold } = useErp();
  const [tab, setTab] = useState<'balances' | 'anomalies' | 'movements'>('balances');
  const [movSiteFilter, setMovSiteFilter] = useState<string>('ALL');
  const [movTypeFilter, setMovTypeFilter] = useState<string>('ALL');
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [thresholdModal, setThresholdModal] = useState<{ siteId: string; productId: string; unit: 'PIECE' | 'KG'; current: number } | null>(null);
  const [newThresholdDisplay, setNewThresholdDisplay] = useState('');

  const filteredMovements = state.movements.filter((m) => {
    const matchesSite =
      movSiteFilter === 'ALL' ||
      m.sourceSiteId === movSiteFilter ||
      m.destinationSiteId === movSiteFilter;
    const matchesType = movTypeFilter === 'ALL' || m.type === movTypeFilter;
    return matchesSite && matchesType;
  });

  const selectedAnomaly = state.anomalies.find((a) => a.id === selectedAnomalyId) ?? null;

  const handleResolve = async (decision: 'APPROVE_ADJUSTMENT' | 'REJECT') => {
    if (!selectedAnomaly) return;
    if (await resolveAnomaly({ anomalyId: selectedAnomaly.id, decision, note: resolutionNote })) {
      setSelectedAnomalyId(null);
      setResolutionNote('');
    }
  };

  const handleSaveThreshold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thresholdModal) return;
    const val = Number(newThresholdDisplay.replace(',', '.'));
    if (!Number.isFinite(val) || val < 0) return;
    const stored = thresholdModal.unit === 'KG' ? Math.round(val * 1000) : Math.round(val);
    if (await updateThreshold({ siteId: thresholdModal.siteId, productId: thresholdModal.productId, minQty: stored })) {
      setThresholdModal(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stocks, seuils & anomalies"
        description="Supervision des soldes multi-établissements, validation des écarts (jamais corrigés sans accord propriétaire) et journal immuable des mouvements."
        actions={
          <button
            onClick={() =>
              downloadCsv(
                `poissonneriepro-mouvements-${new Date().toISOString().slice(0, 10)}.csv`,
                ['Date', 'Type', 'Reference', 'Produit', 'Source', 'Destination', 'Quantite', 'Unite', 'Auteur', 'Note'],
                filteredMovements.map((m) => [
                  formatDateTime(m.createdAt),
                  formatMovementType(m.type),
                  m.businessRef,
                  getProductName(m.productId),
                  m.sourceSiteId ? getSiteName(m.sourceSiteId) : 'Port / Externe',
                  m.destinationSiteId ? getSiteName(m.destinationSiteId) : 'Client final',
                  m.unit === 'KG' ? (m.qty / 1000).toFixed(2) : m.qty,
                  m.unit,
                  getUserName(m.createdBy),
                  m.note,
                ])
              )
            }
            className="erp-btn-secondary"
          >
            <Download className="w-4 h-4" />
            Export CSV mouvements ({filteredMovements.length})
          </button>
        }
      />

      {/* Segmented tabs */}
      <div className="erp-segment w-full sm:w-auto overflow-x-auto">
        {[
          { key: 'balances', label: 'Soldes & seuils' },
          { key: 'anomalies', label: `Anomalies (${state.anomalies.filter((a) => a.status === 'PENDING_OWNER').length})` },
          { key: 'movements', label: 'Journal' },
        ].map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key as typeof tab)}
              className={`relative flex-1 sm:flex-initial px-3.5 min-h-[38px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="stocks-tab-pill"
                  transition={SPRING_SNAPPY}
                  className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-700 to-sky-600 shadow-md"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'balances' && (
        <>
          {/* Mobile balances cards */}
          <MotionGrid className="md:hidden grid grid-cols-1 gap-3">
            {state.balances.map((b) => {
              const prod = state.products.find((p) => p.id === b.productId);
              if (!prod) return null;
              const thr = state.thresholds.find((t) => t.siteId === b.siteId && t.productId === b.productId)?.minQty ?? 0;
              const low = b.availableQty <= thr;
              return (
                <MotionCard key={`${b.siteId}_${b.productId}`} className="p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-10 h-10 rounded-xl shrink-0" />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{prod.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{getSiteName(b.siteId)}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-slate-500">Disponible</div>
                      <div className={`font-mono-num text-sm font-bold ${low ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}`}>
                        {formatQty(b.availableQty, prod.stockUnit)}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                    <div>
                      <div className="text-[10px] font-sans text-slate-500">Transit</div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(b.inTransitQty, prod.stockUnit)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-sans text-slate-500">Réservé</div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(b.reservedQty, prod.stockUnit)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-sans text-slate-500">Seuil</div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{formatQty(thr, prod.stockUnit)}</div>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setThresholdModal({ siteId: b.siteId, productId: b.productId, unit: prod.stockUnit, current: thr });
                      setNewThresholdDisplay(prod.stockUnit === 'KG' ? String(thr / 1000) : String(thr));
                    }}
                    className="erp-btn-secondary w-full"
                  >
                    Modifier le seuil d’alerte
                  </button>
                </MotionCard>
              );
            })}
          </MotionGrid>
          {/* Desktop table */}
          <div className="hidden md:block erp-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Produit</th>
                    <th className="py-3 px-4 font-semibold">Établissement</th>
                    <th className="py-3 px-4 font-semibold text-right">Disponible</th>
                    <th className="py-3 px-4 font-semibold text-right">En transit</th>
                    <th className="py-3 px-4 font-semibold text-right">Réservé</th>
                    <th className="py-3 px-4 font-semibold text-right">Seuil d'alerte</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {state.balances.map((b) => {
                    const prod = state.products.find((p) => p.id === b.productId);
                    if (!prod) return null;
                    const thr = state.thresholds.find((t) => t.siteId === b.siteId && t.productId === b.productId)?.minQty ?? 0;
                    const low = b.availableQty <= thr;
                    return (
                      <tr key={`${b.siteId}_${b.productId}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-8 h-8 rounded-lg" />
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{prod.name}</div>
                              <div className="text-[11px] text-slate-500">{prod.sku} · {prod.stockUnit === 'KG' ? 'Au kg' : 'À la pièce'}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{getSiteName(b.siteId)}</td>
                        <td className={`py-3 px-4 text-right font-mono-num font-semibold ${low ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}`}>
                          {formatQty(b.availableQty, prod.stockUnit)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-600 dark:text-slate-400">
                          {formatQty(b.inTransitQty, prod.stockUnit)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-600 dark:text-slate-400">
                          {formatQty(b.reservedQty, prod.stockUnit)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-700 dark:text-slate-300">
                          {formatQty(thr, prod.stockUnit)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={() => {
                              setThresholdModal({ siteId: b.siteId, productId: b.productId, unit: prod.stockUnit, current: thr });
                              setNewThresholdDisplay(prod.stockUnit === 'KG' ? String(thr / 1000) : String(thr));
                            }}
                            className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                          >
                            Modifier seuil
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'anomalies' && (
        <>
          {/* Mobile anomalies cards */}
          <MotionGrid className="md:hidden grid grid-cols-1 gap-3.5">
            {state.anomalies.map((a) => (
              <MotionCard key={a.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{a.sourceRef}</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">{getProductName(a.productId)}</div>
                    <div className="text-[11px] text-slate-500">{getSiteName(a.siteId)} · {formatDateTime(a.createdAt)}</div>
                  </div>
                  <div className="shrink-0">
                    {a.status === 'PENDING_OWNER' && <StatusText tone="warning">À statuer</StatusText>}
                    {a.status === 'APPROVED_ADJUSTMENT' && <StatusText tone="success">Approuvée</StatusText>}
                    {a.status === 'REJECTED' && <StatusText tone="danger">Rejetée</StatusText>}
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">{a.explanation}</p>
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Attendu</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">{formatQty(a.theoreticalQty, a.unit)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Constaté</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">{formatQty(a.observedQty, a.unit)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Écart</div>
                    <div className="font-bold text-rose-700 dark:text-rose-400">{formatQty(a.discrepancyQty, a.unit)}</div>
                  </div>
                </div>
                {a.status === 'PENDING_OWNER' && (
                  <button onClick={() => setSelectedAnomalyId(a.id)} className="erp-btn-primary w-full">
                    <ShieldAlert className="w-4 h-4" />
                    Statuer sur l’anomalie
                  </button>
                )}
              </MotionCard>
            ))}
          </MotionGrid>
          {/* Desktop table */}
          <div className="hidden md:block erp-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Référence</th>
                    <th className="py-3 px-4 font-semibold">Produit & site</th>
                    <th className="py-3 px-4 font-semibold text-right">Attendu</th>
                    <th className="py-3 px-4 font-semibold text-right">Constaté</th>
                    <th className="py-3 px-4 font-semibold text-right">Écart</th>
                    <th className="py-3 px-4 font-semibold">Statut</th>
                    <th className="py-3 px-4 font-semibold text-right">Décision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {state.anomalies.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                        {a.sourceRef}
                        <div className="text-[11px] font-sans font-normal text-slate-500">{formatDateTime(a.createdAt)}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(a.productId)}</div>
                        <div className="text-[11px] text-slate-500">{getSiteName(a.siteId)} · {a.explanation}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num">{formatQty(a.theoreticalQty, a.unit)}</td>
                      <td className="py-3 px-4 text-right font-mono-num">{formatQty(a.observedQty, a.unit)}</td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold text-rose-700 dark:text-rose-400">
                        {formatQty(a.discrepancyQty, a.unit)}
                      </td>
                      <td className="py-3 px-4">
                        {a.status === 'PENDING_OWNER' && <StatusText tone="warning">Attente propriétaire</StatusText>}
                        {a.status === 'APPROVED_ADJUSTMENT' && <StatusText tone="success">Ajustement approuvé</StatusText>}
                        {a.status === 'REJECTED' && <StatusText tone="danger">Rejetée</StatusText>}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {a.status === 'PENDING_OWNER' ? (
                          <button
                            onClick={() => setSelectedAnomalyId(a.id)}
                            className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                          >
                            Statuer
                          </button>
                        ) : (
                          <span className="text-slate-400">Clôturée</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'movements' && (
        <div className="erp-card overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
              <select
                value={movSiteFilter}
                onChange={(e) => setMovSiteFilter(e.target.value)}
                aria-label="Filtrer par établissement"
                className="erp-input w-full sm:!w-auto !py-2 sm:!py-1.5 !text-xs"
              >
                <option value="ALL">Tous les établissements</option>
                {state.sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <select
                value={movTypeFilter}
                onChange={(e) => setMovTypeFilter(e.target.value)}
                aria-label="Filtrer par type de mouvement"
                className="erp-input w-full sm:!w-auto !py-2 sm:!py-1.5 !text-xs"
              >
                <option value="ALL">Tous les types</option>
                <option value="PORT_RECEIPT">Arrivage port</option>
                <option value="TRANSFER_DISPATCH">Expédition transfert</option>
                <option value="TRANSFER_RECEIPT">Réception transfert</option>
                <option value="SALE">Vente boutique</option>
                <option value="RETURN_ACCEPTED">Retour accepté</option>
                <option value="INVENTORY_ADJUSTMENT_APPROVED">Ajustement approuvé</option>
              </select>
            </div>
            <span className="text-xs text-slate-500 font-mono-num shrink-0">
              {filteredMovements.length} mouvement(s)
            </span>
          </div>
          {/* Mobile movement list */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)]">
            {filteredMovements.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                Aucun mouvement ne correspond à ces filtres.
              </div>
            ) : (
              filteredMovements.slice(0, 80).map((m) => (
                <div key={m.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{getProductName(m.productId)}</div>
                      <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">{formatMovementType(m.type)}</div>
                    </div>
                    <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100 shrink-0">
                      {formatQty(m.qty, m.unit)}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {m.sourceSiteId ? getSiteName(m.sourceSiteId) : 'Port / Externe'} →{' '}
                    {m.destinationSiteId ? getSiteName(m.destinationSiteId) : 'Client final'}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                    <span className="font-mono-num">{m.businessRef} · {getUserName(m.createdBy)}</span>
                    <span>{formatDateTime(m.createdAt)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Type</th>
                  <th className="py-3 px-4 font-semibold">Produit & réf.</th>
                  <th className="py-3 px-4 font-semibold">Flux</th>
                  <th className="py-3 px-4 font-semibold text-right">Quantité</th>
                  <th className="py-3 px-4 font-semibold">Auteur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredMovements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Aucun mouvement ne correspond à ces filtres.
                    </td>
                  </tr>
                ) : (
                  filteredMovements.slice(0, 80).map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                      <td className="py-3 px-4 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatMovementType(m.type)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(m.productId)}</div>
                        <div className="text-[11px] text-slate-500 font-mono-num">{m.businessRef} · {m.note}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {m.sourceSiteId ? getSiteName(m.sourceSiteId) : 'Port / Externe'} →{' '}
                        {m.destinationSiteId ? getSiteName(m.destinationSiteId) : 'Client final'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                        {formatQty(m.qty, m.unit)}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{getUserName(m.createdBy)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Resolve Anomaly Modal */}
      <Modal
        open={Boolean(selectedAnomaly)}
        onClose={() => setSelectedAnomalyId(null)}
        title="Statuer sur l’anomalie de stock"
        description={selectedAnomaly ? `${selectedAnomaly.sourceRef} · ${getProductName(selectedAnomaly.productId)}` : ''}
      >
        {selectedAnomaly && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 text-xs space-y-1">
              <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" />
                Écart constaté : {formatQty(selectedAnomaly.discrepancyQty, selectedAnomaly.unit)}
              </div>
              <p className="text-amber-800 dark:text-amber-300">{selectedAnomaly.explanation}</p>
            </div>
            <Field label="Note de décision (obligatoire pour la traçabilité)">
              <textarea
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Ex : Écart validé après vérification physique et bon de livraison signé."
                className="erp-input"
              />
            </Field>
            <div className="grid grid-cols-1 sm:flex sm:items-center sm:justify-end gap-2.5 pt-2">
              <button onClick={() => handleResolve('REJECT')} className="erp-btn-danger">
                <X className="w-4 h-4" />
                Rejeter l’ajustement
              </button>
              <button onClick={() => handleResolve('APPROVE_ADJUSTMENT')} className="erp-btn-success">
                <Check className="w-4 h-4" />
                Approuver
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Threshold Modal */}
      <Modal
        open={Boolean(thresholdModal)}
        onClose={() => setThresholdModal(null)}
        title="Configurer le seuil d’alerte"
        description={thresholdModal ? `${getProductName(thresholdModal.productId)} · ${getSiteName(thresholdModal.siteId)}` : ''}
      >
        {thresholdModal && (
          <form onSubmit={handleSaveThreshold} className="space-y-4">
            <Field label={`Seuil minimum (${thresholdModal.unit === 'KG' ? 'en kilogrammes' : 'en pièces'})`}>
              <input
                type="number"
                step={thresholdModal.unit === 'KG' ? '0.1' : '1'}
                min="0"
                required
                value={newThresholdDisplay}
                onChange={(e) => setNewThresholdDisplay(e.target.value)}
                className="erp-input font-mono-num"
              />
            </Field>
            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
              <button type="button" onClick={() => setThresholdModal(null)} className="erp-btn-secondary">
                Annuler
              </button>
              <button type="submit" className="erp-btn-primary">
                Enregistrer
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
