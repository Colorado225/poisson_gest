import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ClipboardCheck,
  PackagePlus,
  Printer,
  Send,
  Truck,
  Warehouse,
} from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import {
  formatDateShort,
  formatDateTime,
  formatQty,
  formatReplenishmentStatus,
  formatTransferStatus,
} from '../../lib/erp/format';
import { EmptyState, Field, KpiCard, Modal, MotionCard, MotionGrid, PageHeader, ProductThumb, StatusText } from '../../components/ui/Primitives';
import type { NavKey } from '../../components/layout/AppShell';
import type { StockTransfer } from '../../lib/erp/types';

export function CentralDashboard({ onNavigate }: { onNavigate: (nav: NavKey) => void }) {
  const { state, getProductName, getSiteName } = useErp();
  const central = state.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');

  const activeAlerts = state.alerts.filter((a) => a.status === 'ACTIVE');
  const preparingTransfers = state.transfers.filter((t) => t.status === 'PREPARING');
  const inTransitTransfers = state.transfers.filter((t) => t.status === 'DISPATCHED');
  const centralLots = state.lots.filter((l) => l.siteId === central?.id && l.status === 'AVAILABLE');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tableau de bord — Entrepôt central"
        description="Supervision opérationnelle des arrivages du port, des lots disponibles, des alertes boutiques et des livraisons autorisées par le propriétaire."
        actions={
          <button onClick={() => onNavigate('central-receipts')} className="erp-btn-primary w-full sm:w-auto">
            <PackagePlus className="w-4 h-4" />
            Nouvel arrivage port
          </button>
        }
      />

      <MotionGrid className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <KpiCard
          label="Lots disponibles au central"
          value={String(centralLots.length)}
          sublabel={`${state.products.length} références catalogue`}
          icon={<Warehouse className="w-4 h-4" />}
          tone="ocean"
          onClick={() => onNavigate('central-stocks')}
        />
        <KpiCard
          label="Alertes boutiques actives"
          value={String(activeAlerts.length)}
          sublabel="À examiner et proposer"
          icon={<AlertTriangle className="w-4 h-4" />}
          tone={activeAlerts.length > 0 ? 'amber' : 'teal'}
          onClick={() => onNavigate('central-requests')}
        />
        <KpiCard
          label="Transferts approuvés à expédier"
          value={String(preparingTransfers.length)}
          sublabel="Autorisés par le propriétaire"
          icon={<Truck className="w-4 h-4" />}
          tone="teal"
          onClick={() => onNavigate('central-transfers')}
        />
        <KpiCard
          label="Livraisons en transit"
          value={String(inTransitTransfers.length)}
          sublabel="En attente de confirmation boutique"
          icon={<ArrowLeftRight className="w-4 h-4" />}
          onClick={() => onNavigate('central-transfers')}
        />
      </MotionGrid>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="erp-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Disponibilité immédiate (Central)</h2>
            <button onClick={() => onNavigate('central-count')} className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer">
              Point journalier
            </button>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {state.products.map((prod) => {
              const bal = state.balances.find((b) => b.siteId === central?.id && b.productId === prod.id);
              return (
                <div key={prod.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <ProductThumb src={prod.imageUrl} alt={prod.name} className="w-9 h-9 rounded-lg" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{prod.name}</div>
                      <div className="text-xs text-slate-500">{prod.sku} · {prod.stockUnit === 'KG' ? 'Au kg' : 'À la pièce'}</div>
                    </div>
                  </div>
                  <div className="text-right font-mono-num">
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {formatQty(bal?.availableQty ?? 0, prod.stockUnit)}
                    </div>
                    {bal && bal.reservedQty > 0 && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300">
                        {formatQty(bal.reservedQty, prod.stockUnit)} réservés
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="erp-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Dernières alertes & besoins</h2>
            <button onClick={() => onNavigate('central-requests')} className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer">
              Traiter
            </button>
          </div>
          {activeAlerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Aucune alerte active actuellement.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {activeAlerts.map((a) => {
                const prod = state.products.find((p) => p.id === a.productId);
                return (
                  <div key={a.id} className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {getProductName(a.productId)} · {getSiteName(a.siteId)}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">{a.note}</div>
                    </div>
                    <StatusText tone={a.urgency === 'URGENT' ? 'danger' : 'warning'}>
                      {prod ? formatQty(a.currentQtySnapshot, prod.stockUnit) : ''}
                    </StatusText>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function CentralReceiptsView() {
  const { state, getProductName, getActivePackaging, recordPortReceipt } = useErp();
  const [open, setOpen] = useState(false);

  const [form, setForm] = useState({
    supplierName: state.suppliers[0]?.name ?? 'Pêcherie du Golfe CI',
    origin: state.suppliers[0]?.origin ?? 'Port Autonome d’Abidjan',
    productId: state.products[0]?.id ?? '',
    cartonsReceived: '10',
    actualQtyDisplay: '80',
    unitCostFcfa: '3000',
    expiryDate: '',
    notes: '',
  });

  const selectedProduct = state.products.find((p) => p.id === form.productId);
  const activePkg = selectedProduct ? getActivePackaging(selectedProduct.id) : 1;
  const cartonsNum = Number(form.cartonsReceived) || 0;
  const theoreticalPiece = cartonsNum * activePkg;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    const rawActual = Number(form.actualQtyDisplay.replace(',', '.'));
    const actualQty =
      selectedProduct.stockUnit === 'KG'
        ? Math.round(rawActual * 1000)
        : Math.round(rawActual);

    if (
      await recordPortReceipt({
        supplierName: form.supplierName,
        origin: form.origin,
        productId: selectedProduct.id,
        cartonsReceived: cartonsNum,
        actualQty,
        unitCostFcfa: Number(form.unitCostFcfa),
        expiryDate: form.expiryDate ? new Date(form.expiryDate).toISOString() : null,
        notes: form.notes,
      })
    ) {
      setOpen(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Arrivages du port"
        description="Enregistrez uniquement les quantités physiquement constatées. Tout écart entre théorique et reçu crée automatiquement une anomalie sans inventer de stock manquant."
        actions={
          <button onClick={() => setOpen(true)} className="erp-btn-primary w-full sm:w-auto">
            <PackagePlus className="w-4 h-4" />
            Enregistrer un arrivage
          </button>
        }
      />

      <div className="space-y-4">
        {state.portReceipts.map((rcpt) => (
          <div key={rcpt.id} className="erp-card p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs text-slate-500 flex flex-wrap gap-2">
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{rcpt.reference}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDateTime(rcpt.receivedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{rcpt.origin}</span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">{rcpt.supplierName}</h3>
                {rcpt.notes && <p className="text-xs text-slate-500 mt-1">{rcpt.notes}</p>}
              </div>
            </div>
            {/* Mobile line cards */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)]">
              {rcpt.lines.map((line) => {
                const prod = state.products.find((p) => p.id === line.productId);
                const unit = prod?.stockUnit ?? 'PIECE';
                return (
                  <div key={line.id} className="py-3 first:pt-1 last:pb-0 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-slate-100">{getProductName(line.productId)}</div>
                        <div className="text-[11px] text-slate-500">{line.piecesPerCartonSnapshot} pcs/carton</div>
                      </div>
                      <span className={`font-mono-num font-bold ${line.discrepancyQty !== 0 ? 'text-rose-700 dark:text-rose-400' : 'text-teal-700 dark:text-teal-300'}`}>
                        {line.discrepancyQty === 0 ? 'Conforme' : formatQty(line.discrepancyQty, unit)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                      <div>
                        <div className="text-[10px] font-sans text-slate-500">Cartons</div>
                        <div className="font-bold text-slate-800 dark:text-slate-200">{line.cartonsReceived}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-sans text-slate-500">Théorique</div>
                        <div className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(line.theoreticalQty, unit)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-sans text-slate-500">Reçu réel</div>
                        <div className="font-bold text-slate-900 dark:text-slate-100">{formatQty(line.actualQty, unit)}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-slate-500">
                    <th className="py-2 pr-4 font-semibold">Produit</th>
                    <th className="py-2 px-3 font-semibold text-right">Cartons</th>
                    <th className="py-2 px-3 font-semibold text-right">Théorique</th>
                    <th className="py-2 px-3 font-semibold text-right">Reçu réel</th>
                    <th className="py-2 pl-3 font-semibold text-right">Écart</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {rcpt.lines.map((line) => {
                    const prod = state.products.find((p) => p.id === line.productId);
                    const unit = prod?.stockUnit ?? 'PIECE';
                    return (
                      <tr key={line.id}>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900 dark:text-slate-100">
                          {getProductName(line.productId)}
                          <span className="font-normal text-slate-500 ml-2">({line.piecesPerCartonSnapshot} pcs/carton)</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num">{line.cartonsReceived}</td>
                        <td className="py-2.5 px-3 text-right font-mono-num">{formatQty(line.theoreticalQty, unit)}</td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-slate-900 dark:text-slate-100">{formatQty(line.actualQty, unit)}</td>
                        <td className={`py-2.5 pl-3 text-right font-mono-num font-semibold ${line.discrepancyQty !== 0 ? 'text-rose-700 dark:text-rose-400' : 'text-teal-700 dark:text-teal-300'}`}>
                          {line.discrepancyQty === 0 ? 'Conforme' : formatQty(line.discrepancyQty, unit)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Nouvelle réception portuaire" description="Le conditionnement applicable est récupéré automatiquement depuis le catalogue.">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Fournisseur">
              <input required value={form.supplierName} onChange={(e) => setForm({ ...form, supplierName: e.target.value })} className="erp-input" />
            </Field>
            <Field label="Provenance">
              <input required value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value })} className="erp-input" />
            </Field>
          </div>
          <Field label="Produit reçu">
            <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className="erp-input">
              {state.products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.stockUnit === 'KG' ? 'Au kg' : 'À la pièce'})</option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Nombre de cartons" hint={`Conditionnement actif : ${activePkg} pcs/carton`}>
              <input type="number" min="1" required value={form.cartonsReceived} onChange={(e) => setForm({ ...form, cartonsReceived: e.target.value })} className="erp-input font-mono-num" />
            </Field>
            <Field
              label={selectedProduct?.stockUnit === 'KG' ? 'Poids réel pesé (kg)' : 'Pièces réellement constatées'}
              hint={selectedProduct?.stockUnit === 'PIECE' ? `Théorique attendu : ${theoreticalPiece} pcs` : 'Stocké en grammes entiers'}
            >
              <input type="number" step={selectedProduct?.stockUnit === 'KG' ? '0.1' : '1'} min="0.1" required value={form.actualQtyDisplay} onChange={(e) => setForm({ ...form, actualQtyDisplay: e.target.value })} className="erp-input font-mono-num" />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={`Coût d'achat connu (FCFA / ${selectedProduct?.stockUnit === 'KG' ? 'kg' : 'pcs'})`}>
              <input type="number" min="50" required value={form.unitCostFcfa} onChange={(e) => setForm({ ...form, unitCostFcfa: e.target.value })} className="erp-input font-mono-num" />
            </Field>
            <Field label="Date de conservation (FEFO)">
              <input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className="erp-input" />
            </Field>
          </div>
          <Field label="Observations / constat d’écart">
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="erp-input" />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Valider la réception</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function CentralStocksView() {
  const { state, getProductName } = useErp();
  const [productFilter, setProductFilter] = useState<string>('ALL');
  const central = state.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');
  const lots = state.lots.filter(
    (l) => l.siteId === central?.id && (productFilter === 'ALL' || l.productId === productFilter)
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stock central & lots FEFO/FIFO"
        description="Traçabilité complète des lots entrés au port jusqu'à la vente finale. La sortie suit FEFO dès qu'une date limite est renseignée, sinon FIFO."
        actions={
          <select
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
            aria-label="Filtrer par produit"
            className="erp-input w-full sm:!w-auto !py-2 sm:!py-1.5 !text-xs"
          >
            <option value="ALL">Tous les produits ({state.lots.filter((l) => l.siteId === central?.id).length} lots)</option>
            {state.products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        }
      />
      {/* Mobile lots cards */}
      <MotionGrid className="md:hidden grid grid-cols-1 gap-3">
        {lots.map((lot) => (
          <MotionCard key={lot.id} className="p-4 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{lot.lotCode}</div>
                <div className="font-semibold text-slate-700 dark:text-slate-300 mt-0.5 truncate">{getProductName(lot.productId)}</div>
              </div>
              <StatusText tone={lot.status === 'AVAILABLE' ? 'success' : 'neutral'}>
                {lot.status === 'AVAILABLE' ? 'Disponible' : 'Épuisé'}
              </StatusText>
            </div>
            <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-[var(--border-subtle)]">
              <div>
                <div className="text-[10px] text-slate-500">Disponible / Reçu</div>
                <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                  {formatQty(lot.availableQty, lot.unit)}{' '}
                  <span className="font-normal text-slate-500">/ {formatQty(lot.receivedQty, lot.unit)}</span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-500">Exp. (FEFO) · Reçu</div>
                <div className="font-mono-num text-slate-700 dark:text-slate-300">
                  {formatDateShort(lot.expiryDate)} · {formatDateShort(lot.receivedAt)}
                </div>
              </div>
            </div>
          </MotionCard>
        ))}
      </MotionGrid>
      {/* Desktop lots table */}
      <div className="hidden md:block erp-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Code lot</th>
                <th className="py-3 px-4 font-semibold">Produit</th>
                <th className="py-3 px-4 font-semibold">Réception</th>
                <th className="py-3 px-4 font-semibold">Expiration (FEFO)</th>
                <th className="py-3 px-4 font-semibold text-right">Reçu</th>
                <th className="py-3 px-4 font-semibold text-right">Disponible</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {lots.map((lot) => (
                <tr key={lot.id}>
                  <td className="py-3 px-4 font-mono-num font-semibold text-slate-900 dark:text-slate-100">{lot.lotCode}</td>
                  <td className="py-3 px-4 font-semibold text-slate-800 dark:text-slate-200">{getProductName(lot.productId)}</td>
                  <td className="py-3 px-4 text-slate-500">{formatDateShort(lot.receivedAt)}</td>
                  <td className="py-3 px-4 text-slate-500">{formatDateShort(lot.expiryDate)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(lot.receivedQty, lot.unit)}</td>
                  <td className="py-3 px-4 text-right font-mono-num font-bold text-slate-900 dark:text-slate-100">{formatQty(lot.availableQty, lot.unit)}</td>
                  <td className="py-3 px-4">
                    <StatusText tone={lot.status === 'AVAILABLE' ? 'success' : 'neutral'}>
                      {lot.status === 'AVAILABLE' ? 'Disponible' : 'Épuisé'}
                    </StatusText>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function CentralDailyCountView() {
  const { state, getProductName, recordDailyCount } = useErp();
  const central = state.sites.find((s) => s.type === 'CENTRAL_WAREHOUSE');
  const [productId, setProductId] = useState(state.products[0]?.id ?? '');
  const [physicalDisplay, setPhysicalDisplay] = useState('');
  const [comment, setComment] = useState('');

  const prod = state.products.find((p) => p.id === productId);
  const theoretical = state.balances.find((b) => b.siteId === central?.id && b.productId === productId)?.availableQty ?? 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!central || !prod) return;
    const raw = Number(physicalDisplay.replace(',', '.'));
    const stored = prod.stockUnit === 'KG' ? Math.round(raw * 1000) : Math.round(raw);
    if (await recordDailyCount({ siteId: central.id, productId: prod.id, physicalQty: stored, comment })) {
      setPhysicalDisplay('');
      setComment('');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Point journalier du stock central"
        description="Un écart constaté ne modifie jamais librement le stock disponible : il crée une anomalie soumise à l'approbation du propriétaire."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleSubmit} className="erp-card p-5 lg:col-span-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-sky-700 dark:text-sky-400" />
            Saisir un comptage physique
          </h2>
          <Field label="Produit">
            <select value={productId} onChange={(e) => setProductId(e.target.value)} className="erp-input">
              {state.products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </Field>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 text-xs flex justify-between">
            <span className="text-slate-500">Stock théorique actuel</span>
            <span className="font-mono-num font-bold">{prod ? formatQty(theoretical, prod.stockUnit) : '—'}</span>
          </div>
          <Field label={`Quantité physiquement comptée (${prod?.stockUnit === 'KG' ? 'kg' : 'pièces'})`}>
            <input type="number" step={prod?.stockUnit === 'KG' ? '0.1' : '1'} min="0" required value={physicalDisplay} onChange={(e) => setPhysicalDisplay(e.target.value)} className="erp-input font-mono-num" />
          </Field>
          <Field label="Observation / justification">
            <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} className="erp-input" placeholder="Précisez la cause en cas d’écart..." />
          </Field>
          <button type="submit" className="erp-btn-primary w-full">Enregistrer le point journalier</button>
        </form>

        <div className="erp-card p-5 lg:col-span-7 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Historique des points journaliers</h2>
          <div className="divide-y divide-[var(--border-subtle)]">
            {state.stockCounts.map((cnt) => (
              <div key={cnt.id} className="py-3 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">{formatDateTime(cnt.countedAt)}</span>
                  <StatusText tone={cnt.status === 'MATCHED' ? 'success' : 'warning'}>
                    {cnt.status === 'MATCHED' ? 'Conforme' : 'Anomalie soumise'}
                  </StatusText>
                </div>
                {cnt.lines.map((l) => {
                  const p = state.products.find((x) => x.id === l.productId);
                  const u = p?.stockUnit ?? 'PIECE';
                  return (
                    <div key={l.id} className="text-xs flex justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{getProductName(l.productId)}</span>
                      <span className="font-mono-num text-slate-600 dark:text-slate-400">
                        Théo. {formatQty(l.theoreticalQty, u)} / Phys. {formatQty(l.physicalQty, u)} ({l.discrepancyQty === 0 ? '0' : formatQty(l.discrepancyQty, u)})
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CentralRequestsView() {
  const { state, getProductName, getSiteName, proposeReplenishment } = useErp();
  const shops = state.sites.filter((s) => s.type === 'SHOP');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    alertId: null as string | null,
    targetSiteId: shops[0]?.id ?? '',
    productId: state.products[0]?.id ?? '',
    proposedQtyDisplay: '20',
    reason: '',
    centralNote: '',
  });

  const prod = state.products.find((p) => p.id === form.productId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prod) return;
    const raw = Number(form.proposedQtyDisplay.replace(',', '.'));
    const stored = prod.stockUnit === 'KG' ? Math.round(raw * 1000) : Math.round(raw);
    if (
      await proposeReplenishment({
        targetSiteId: form.targetSiteId,
        productId: prod.id,
        proposedQty: stored,
        alertId: form.alertId,
        reason: form.reason,
        centralNote: form.centralNote,
      })
    ) {
      setOpen(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alertes & propositions de réapprovisionnement"
        description="Vous préparez et proposez les quantités. Seul le propriétaire peut autoriser l'expédition vers une boutique."
        actions={
          <button
            onClick={() => {
              setForm({ alertId: null, targetSiteId: shops[0]?.id ?? '', productId: state.products[0]?.id ?? '', proposedQtyDisplay: '20', reason: '', centralNote: '' });
              setOpen(true);
            }}
            className="erp-btn-primary w-full sm:w-auto"
          >
            <Send className="w-4 h-4" />
            Nouvelle proposition
          </button>
        }
      />

      {/* Active Alerts */}
      <div className="erp-card p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Alertes & signalements vendeurs</h2>
        {state.alerts.filter((a) => a.status === 'ACTIVE').length === 0 ? (
          <p className="text-xs text-slate-500">Aucune alerte active à convertir.</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {state.alerts.filter((a) => a.status === 'ACTIVE').map((a) => {
              const p = state.products.find((x) => x.id === a.productId);
              return (
                <div key={a.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {getProductName(a.productId)} · {getSiteName(a.siteId)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">{a.note}</div>
                  </div>
                  <button
                    onClick={() => {
                      setForm({
                        alertId: a.id,
                        targetSiteId: a.siteId,
                        productId: a.productId,
                        proposedQtyDisplay: p && a.indicatedQty ? String(p.stockUnit === 'KG' ? a.indicatedQty / 1000 : a.indicatedQty) : '20',
                        reason: a.note,
                        centralNote: '',
                      });
                      setOpen(true);
                    }}
                    className="erp-btn-secondary w-full sm:w-auto"
                  >
                    Proposer réappro.
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Existing Requests */}
      <div className="erp-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Suivi des demandes soumises</h2>
        </div>
        {/* Mobile request cards */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.replenishmentRequests.map((r) => (
            <div key={r.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{r.reference}</div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">{getProductName(r.productId)}</div>
                  <div className="text-[11px] text-slate-500">{getSiteName(r.targetSiteId)}</div>
                </div>
                <StatusText tone={r.status === 'PENDING_OWNER_APPROVAL' ? 'warning' : r.status === 'REJECTED' ? 'danger' : 'success'}>
                  {formatReplenishmentStatus(r.status)}
                </StatusText>
              </div>
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 font-mono-num">
                <div>
                  <div className="text-[10px] font-sans text-slate-500">Proposé</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">{formatQty(r.proposedQty, r.unit)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-sans text-slate-500">Approuvé</div>
                  <div className="font-bold text-teal-700 dark:text-teal-300">{r.approvedQty !== null ? formatQty(r.approvedQty, r.unit) : '—'}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                <th className="py-3 px-4 font-semibold">Réf.</th>
                <th className="py-3 px-4 font-semibold">Produit & destination</th>
                <th className="py-3 px-4 font-semibold text-right">Proposé</th>
                <th className="py-3 px-4 font-semibold text-right">Approuvé</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.replenishmentRequests.map((r) => (
                <tr key={r.id}>
                  <td className="py-3 px-4 font-mono-num font-semibold">{r.reference}</td>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(r.productId)}</div>
                    <div className="text-[11px] text-slate-500">{getSiteName(r.targetSiteId)}</div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(r.proposedQty, r.unit)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{r.approvedQty !== null ? formatQty(r.approvedQty, r.unit) : '—'}</td>
                  <td className="py-3 px-4">
                    <StatusText tone={r.status === 'PENDING_OWNER_APPROVAL' ? 'warning' : r.status === 'REJECTED' ? 'danger' : 'success'}>
                      {formatReplenishmentStatus(r.status)}
                    </StatusText>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Proposer un réapprovisionnement" description="La demande sera soumise au propriétaire pour validation avant toute expédition.">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Boutique destination">
              <select value={form.targetSiteId} onChange={(e) => setForm({ ...form, targetSiteId: e.target.value })} className="erp-input">
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Produit">
              <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className="erp-input">
                {state.products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label={`Quantité proposée (${prod?.stockUnit === 'KG' ? 'kg' : 'pièces'})`}>
            <input type="number" step={prod?.stockUnit === 'KG' ? '0.5' : '1'} min="1" required value={form.proposedQtyDisplay} onChange={(e) => setForm({ ...form, proposedQtyDisplay: e.target.value })} className="erp-input font-mono-num" />
          </Field>
          <Field label="Motif">
            <input required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="erp-input" placeholder="Ex : Stock boutique sous le seuil" />
          </Field>
          <Field label="Observation du central">
            <textarea rows={2} value={form.centralNote} onChange={(e) => setForm({ ...form, centralNote: e.target.value })} className="erp-input" />
          </Field>
          <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Soumettre</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function CentralTransfersView() {
  const { state, getProductName, getSiteName, dispatchTransfer } = useErp();
  const [dispatching, setDispatching] = useState<StockTransfer | null>(null);
  const [slipTransfer, setSlipTransfer] = useState<StockTransfer | null>(null);
  const [qtyDisplay, setQtyDisplay] = useState('');

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatching) return;
    const raw = Number(qtyDisplay.replace(',', '.'));
    const stored = dispatching.unit === 'KG' ? Math.round(raw * 1000) : Math.round(raw);
    if (await dispatchTransfer({ transferId: dispatching.id, dispatchQty: stored })) {
      setDispatching(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Préparation & expédition des transferts"
        description="Expédiez uniquement les transferts approuvés par le propriétaire. Il est impossible d’expédier une quantité supérieure à celle autorisée."
      />

      {state.transfers.length === 0 ? (
        <EmptyState title="Aucun transfert" description="Les transferts approuvés par le propriétaire apparaîtront ici." />
      ) : (
        <>
          {/* Mobile transfer cards */}
          <MotionGrid className="md:hidden grid grid-cols-1 gap-3.5">
            {state.transfers.map((tr) => (
              <MotionCard key={tr.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{tr.reference}</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">{getProductName(tr.productId)}</div>
                    <div className="text-[11px] text-slate-500">{getSiteName(tr.destinationSiteId)}</div>
                  </div>
                  <StatusText tone={tr.status === 'PREPARING' ? 'warning' : tr.status === 'DISCREPANCY' ? 'danger' : 'success'}>
                    {formatTransferStatus(tr.status)}
                  </StatusText>
                </div>
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-[var(--border-subtle)] p-2.5 text-center font-mono-num">
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Approuvé</div>
                    <div className="font-bold text-slate-800 dark:text-slate-200">{formatQty(tr.approvedQty, tr.unit)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Expédié</div>
                    <div className="font-bold text-sky-700 dark:text-sky-300">{formatQty(tr.dispatchedQty, tr.unit)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Reçu</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">{formatQty(tr.receivedQty, tr.unit)}</div>
                  </div>
                </div>
                {tr.discrepancyQty > 0 && (
                  <div className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold">
                    Écart constaté : -{formatQty(tr.discrepancyQty, tr.unit)}
                  </div>
                )}
                <div className={tr.status === 'PREPARING' ? 'grid grid-cols-2 gap-2' : 'flex'}>
                  <button onClick={() => setSlipTransfer(tr)} className="erp-btn-secondary w-full">
                    <Printer className="w-4 h-4" />
                    Bon
                  </button>
                  {tr.status === 'PREPARING' && (
                    <button
                      onClick={() => {
                        setDispatching(tr);
                        setQtyDisplay(tr.unit === 'KG' ? String(tr.approvedQty / 1000) : String(tr.approvedQty));
                      }}
                      className="erp-btn-primary w-full"
                    >
                      <Truck className="w-4 h-4" />
                      Expédier
                    </button>
                  )}
                </div>
              </MotionCard>
            ))}
          </MotionGrid>
          {/* Desktop table */}
          <div className="hidden md:block erp-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-slate-50 dark:bg-slate-900/40 text-slate-500">
                    <th className="py-3 px-4 font-semibold">Réf.</th>
                    <th className="py-3 px-4 font-semibold">Produit & destination</th>
                    <th className="py-3 px-4 font-semibold text-right">Approuvé</th>
                    <th className="py-3 px-4 font-semibold text-right">Expédié</th>
                    <th className="py-3 px-4 font-semibold text-right">Reçu</th>
                    <th className="py-3 px-4 font-semibold">Statut</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {state.transfers.map((tr) => (
                    <tr key={tr.id}>
                      <td className="py-3 px-4 font-mono-num font-semibold">{tr.reference}</td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(tr.productId)}</div>
                        <div className="text-[11px] text-slate-500">{getSiteName(tr.destinationSiteId)}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num">{formatQty(tr.approvedQty, tr.unit)}</td>
                      <td className="py-3 px-4 text-right font-mono-num">{formatQty(tr.dispatchedQty, tr.unit)}</td>
                      <td className="py-3 px-4 text-right font-mono-num">
                        {formatQty(tr.receivedQty, tr.unit)}
                        {tr.discrepancyQty > 0 && (
                          <div className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold">
                            Écart -{formatQty(tr.discrepancyQty, tr.unit)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText tone={tr.status === 'PREPARING' ? 'warning' : tr.status === 'DISCREPANCY' ? 'danger' : 'success'}>
                          {formatTransferStatus(tr.status)}
                        </StatusText>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => setSlipTransfer(tr)}
                            className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                          >
                            Bon
                          </button>
                          {tr.status === 'PREPARING' ? (
                            <button
                              onClick={() => {
                                setDispatching(tr);
                                setQtyDisplay(tr.unit === 'KG' ? String(tr.approvedQty / 1000) : String(tr.approvedQty));
                              }}
                              className="erp-btn-primary !py-1.5 !px-3 !text-xs"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              Expédier
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <Modal open={Boolean(dispatching)} onClose={() => setDispatching(null)} title="Confirmer l’expédition" description={dispatching ? `Plafond approuvé par le propriétaire : ${formatQty(dispatching.approvedQty, dispatching.unit)}` : ''}>
        {dispatching && (
          <form onSubmit={handleDispatch} className="space-y-4">
            <Field label={`Quantité à expédier (${dispatching.unit === 'KG' ? 'kg' : 'pièces'})`}>
              <input type="number" step={dispatching.unit === 'KG' ? '0.5' : '1'} min="0.5" required value={qtyDisplay} onChange={(e) => setQtyDisplay(e.target.value)} className="erp-input font-mono-num" />
            </Field>
            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
              <button type="button" onClick={() => setDispatching(null)} className="erp-btn-secondary">Annuler</button>
              <button type="submit" className="erp-btn-primary">Valider l’expédition</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(slipTransfer)}
        onClose={() => setSlipTransfer(null)}
        title="Bon de livraison & lots alloués"
        description={slipTransfer ? `${slipTransfer.reference} · ${formatTransferStatus(slipTransfer.status)}` : ''}
      >
        {slipTransfer && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-2xl border-[1.5px] border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/50 space-y-2.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Produit</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(slipTransfer.productId)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Destination</span>
                <span className="font-semibold">{getSiteName(slipTransfer.destinationSiteId)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Approuvé / Expédié / Reçu</span>
                <span className="font-mono-num font-bold">
                  {formatQty(slipTransfer.approvedQty, slipTransfer.unit)} / {formatQty(slipTransfer.dispatchedQty, slipTransfer.unit)} / {formatQty(slipTransfer.receivedQty, slipTransfer.unit)}
                </span>
              </div>
              <div className="pt-2 border-t border-dashed border-slate-300 dark:border-slate-700 space-y-1.5">
                <div className="font-semibold text-slate-700 dark:text-slate-300">Lots sources (FEFO/FIFO)</div>
                {slipTransfer.lotAllocations.length === 0 ? (
                  <div className="text-slate-500">En attente d’expédition.</div>
                ) : (
                  slipTransfer.lotAllocations.map((la) => (
                    <div key={la.lotId} className="flex justify-between font-mono-num">
                      <span>{la.lotCode}</span>
                      <span className="font-semibold">{formatQty(la.qty, slipTransfer.unit)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => window.print()} className="erp-btn-secondary">
                <Printer className="w-4 h-4" />
                Imprimer bon
              </button>
              <button onClick={() => setSlipTransfer(null)} className="erp-btn-primary">
                Fermer
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
