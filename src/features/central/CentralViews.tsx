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
  formatFcfa,
  formatDateTime,
  formatQty,
  formatReplenishmentStatus,
  formatTransferStatus,
} from '../../lib/erp/format';
import { EmptyState, Field, KpiCard, Modal, MotionCard, MotionGrid, PageHeader, ProductThumb, StatusText } from '../../components/ui/Primitives';
import { ReceiptDocuments } from '../../components/SupplierDocumentControls';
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
        description="Supervision opérationnelle des arrivages fournisseur, des lots disponibles, des alertes boutiques et des livraisons autorisées par le propriétaire."
        actions={
          <button onClick={() => onNavigate('central-receipts')} className="erp-btn-primary w-full sm:w-auto">
            <PackagePlus className="w-4 h-4" />
            Nouvel arrivage fournisseur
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
  const { state, getProductName, recordSupplierReceipt, recordSupplierArrival } = useErp();
  const [open, setOpen] = useState(false);
  const centralSiteId = state.sites.find((site) => site.type === 'CENTRAL_WAREHOUSE')?.id ?? '';
  const activeVariants = state.packagingVariants.filter((v) => v.isActive);

  const [supplierId, setSupplierId] = useState('');
  const [arrivalOpen, setArrivalOpen] = useState(false);
  const [arrivalForm, setArrivalForm] = useState({
    supplierName: '',
    origin: '',
    variantId: '',
    cartonsReceived: '10',
    cartonsCounted: '10',
    unitCostFcfa: '20000',
    expiryDate: '',
  });

  const handleArrivalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!arrivalForm.variantId) return;
    if (
      await recordSupplierArrival({
        supplierName: arrivalForm.supplierName,
        origin: arrivalForm.origin,
        packagingVariantId: arrivalForm.variantId,
        cartonsReceived: Math.round(Number(arrivalForm.cartonsReceived) || 0),
        cartonsCounted: Math.round(Number(arrivalForm.cartonsCounted) || 0),
        unitCostFcfa: Math.round(Number(arrivalForm.unitCostFcfa) || 0),
        expiryDate: arrivalForm.expiryDate || null,
      })
    ) {
      setArrivalOpen(false);
      setArrivalForm({
        supplierName: '',
        origin: '',
        variantId: '',
        cartonsReceived: '10',
        cartonsCounted: '10',
        unitCostFcfa: '20000',
        expiryDate: '',
      });
    }
  };
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([{ variantId: '', qtyCartons: '10', unitCostFcfa: '20000', expiryDate: '' }]);

  const variantLabel = (variantId: string) => {
    const variant = state.packagingVariants.find((v) => v.id === variantId);
    if (!variant) return 'Format';
    const product = state.products.find((prod) => prod.id === variant.productId);
    return `${product?.name ?? 'Produit'} — ${variant.label} (${variant.sku})`;
  };

  const updateLine = (index: number, patch: Partial<(typeof lines)[number]>) =>
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = lines
      .filter((line) => line.variantId && Number(line.qtyCartons) > 0)
      .map((line) => ({
        packagingVariantId: line.variantId,
        qtyCartons: Math.round(Number(line.qtyCartons)),
        unitCostFcfa: Math.round(Number(line.unitCostFcfa) || 0),
        ...(line.expiryDate ? { expiryDate: new Date(line.expiryDate).toISOString() } : {}),
      }));
    if (!supplierId || payload.length === 0) return;
    if (
      await recordSupplierReceipt({
        supplierId,
        siteId: centralSiteId,
        notes,
        idempotencyKey: `rec-ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        lines: payload,
      })
    ) {
      setOpen(false);
      setLines([{ variantId: '', qtyCartons: '10', unitCostFcfa: '20000', expiryDate: '' }]);
      setNotes('');
    }
  };

  const statusLabel = (status: string) =>
    status === 'VALIDATED' ? 'Validée — stock créé' : status === 'REJECTED' ? 'Refusée par le propriétaire' : 'En attente de validation';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Réceptions fournisseurs"
        description="Enregistrez les livraisons en cartons entiers par format. Aucun stock n’est créé tant que le propriétaire n’a pas validé la réception."
        actions={
          <button onClick={() => setOpen(true)} className="erp-btn-primary w-full sm:w-auto">
            <PackagePlus className="w-4 h-4" />
            Nouvelle réception
          </button>
        }
      />

      <div className="space-y-4">
        {state.supplierReceipts.length === 0 ? (
          <EmptyState title="Aucune réception fournisseur" description="Les réceptions enregistrées par l’entrepôt apparaîtront ici avec leur statut de validation." />
        ) : (
          state.supplierReceipts.map((receipt) => (
            <div key={receipt.id} className="erp-card space-y-3 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                    <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{receipt.reference}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDateTime(receipt.receivedAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{statusLabel(receipt.status)}</span>
                  </div>
                  <h3 className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">{receipt.supplierNameSnapshot}</h3>
                  {receipt.validationNote && <p className="mt-1 text-xs text-slate-500">{receipt.validationNote}</p>}
                </div>
                <span className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                  {formatFcfa(receipt.lines.reduce((sum, l) => sum + l.qtyCartons * l.unitCostFcfa, 0))}
                </span>
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                {receipt.lines.map((line) => (
                  <div key={line.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">{variantLabel(line.packagingVariantId)}</span>
                    <span className="font-mono-num text-slate-600 dark:text-slate-300">
                      {line.qtyCartons} carton(s) × {formatFcfa(line.unitCostFcfa)}
                      {line.lotId ? ' · lot créé' : ''}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={`/api/supplier-receipts/${receipt.id}/pdf`} target="_blank" rel="noopener" className="erp-btn-secondary">
                  Bon de réception (PDF)
                </a>
              </div>
              <ReceiptDocuments linkKind="receipt" linkId={receipt.id} documents={state.supplierDocuments} canUpload canVoid={false} />
            </div>
          ))
        )}
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Arrivages fournisseur</h3>
          <button onClick={() => setArrivalOpen(true)} className="erp-btn-secondary">
            <PackagePlus className="w-4 h-4" />
            Nouvel arrivage fournisseur
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Arrivages directs du fournisseur, en cartons entiers par format : le stock compté est créé immédiatement, tout
          écart avec la quantité déclarée est soumis au propriétaire. Les anciens arrivages en lots physiques
          restent affichés ci-dessous.
        </p>
        {state.supplierArrivals.length === 0 ? (
          <p className="text-xs text-slate-500">Aucun arrivage enregistré.</p>
        ) : (
          <div className="space-y-4">
            {state.supplierArrivals.map((rcpt) => (
              <div key={rcpt.id} className="erp-card p-4 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{rcpt.reference}</span>
                {' · '}
                {formatDateTime(rcpt.receivedAt)}
                {' · '}
                {rcpt.supplierName}
                {' · '}
                {rcpt.lines
                  .map((line) =>
                    line.packagingVariantId
                      ? `${variantLabel(line.packagingVariantId)} : ${line.cartonsReceived} carton(s) déclarés, ${line.actualQty} comptés`
                      : `${getProductName(line.productId)} : ${line.cartonsReceived} cartons (ancien circuit)`
                  )
                  .join(', ')}
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Nouvelle réception fournisseur" description="Quantités en cartons entiers par format. Le stock n’entrera qu’après validation du propriétaire.">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Fournisseur">
            <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="erp-input">
              <option value="">Sélectionnez un fournisseur…</option>
              {state.suppliers
                .filter((supplier) => supplier.isActive)
                .map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                    {supplier.code ? ` (${supplier.code})` : ''}
                  </option>
                ))}
            </select>
          </Field>

          {lines.map((line, index) => (
            <div key={index} className="space-y-3 rounded-2xl border border-[var(--border-subtle)] p-3">
              <Field label={`Format — ligne ${index + 1}`}>
                <select required value={line.variantId} onChange={(e) => updateLine(index, { variantId: e.target.value })} className="erp-input">
                  <option value="">Sélectionnez un format…</option>
                  {activeVariants.map((variant) => (
                    <option key={variant.id} value={variant.id}>
                      {variantLabel(variant.id)}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label="Cartons reçus">
                  <input type="number" min="1" required value={line.qtyCartons} onChange={(e) => updateLine(index, { qtyCartons: e.target.value })} className="erp-input font-mono-num" />
                </Field>
                <Field label="Coût d’achat / carton (FCFA)">
                  <input type="number" min="0" required value={line.unitCostFcfa} onChange={(e) => updateLine(index, { unitCostFcfa: e.target.value })} className="erp-input font-mono-num" />
                </Field>
                <Field label="Conservation (FEFO)">
                  <input type="date" value={line.expiryDate} onChange={(e) => updateLine(index, { expiryDate: e.target.value })} className="erp-input" />
                </Field>
              </div>
              {lines.length > 1 && (
                <button type="button" onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))} className="erp-btn-secondary">
                  Retirer cette ligne
                </button>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={() => setLines((prev) => [...prev, { variantId: '', qtyCartons: '10', unitCostFcfa: '20000', expiryDate: '' }])}
            className="erp-btn-secondary"
          >
            + Ajouter une ligne
          </button>

          <Field label="Observations">
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="erp-input" />
          </Field>
          <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:justify-end">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Enregistrer (validation requise)</button>
          </div>
        </form>
      </Modal>

      <Modal
        open={arrivalOpen}
        onClose={() => setArrivalOpen(false)}
        title="Nouvel arrivage fournisseur"
        description="Cartons entiers par format : seuls les cartons comptés entrent en stock, immédiatement. Un écart avec la quantité déclarée crée une anomalie soumise au propriétaire."
      >
        <form onSubmit={handleArrivalSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Fournisseur">
              <input
                required
                value={arrivalForm.supplierName}
                onChange={(e) => setArrivalForm({ ...arrivalForm, supplierName: e.target.value })}
                className="erp-input"
                placeholder="Ex : Pêche Atlantique SARL"
              />
            </Field>
            <Field label="Provenance">
              <input
                required
                value={arrivalForm.origin}
                onChange={(e) => setArrivalForm({ ...arrivalForm, origin: e.target.value })}
                className="erp-input"
                placeholder="Ex : Pêcherie de Locodjro, Abidjan"
              />
            </Field>
          </div>
          <Field label="Format de carton réceptionné">
            <select
              required
              value={arrivalForm.variantId}
              onChange={(e) => setArrivalForm({ ...arrivalForm, variantId: e.target.value })}
              className="erp-input"
            >
              <option value="">Sélectionnez un format…</option>
              {activeVariants.map((variant) => (
                <option key={variant.id} value={variant.id}>
                  {variantLabel(variant.id)}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Cartons déclarés">
              <input
                type="number"
                min="1"
                required
                value={arrivalForm.cartonsReceived}
                onChange={(e) => setArrivalForm({ ...arrivalForm, cartonsReceived: e.target.value })}
                className="erp-input font-mono-num"
              />
            </Field>
            <Field label="Cartons comptés">
              <input
                type="number"
                min="1"
                required
                value={arrivalForm.cartonsCounted}
                onChange={(e) => setArrivalForm({ ...arrivalForm, cartonsCounted: e.target.value })}
                className="erp-input font-mono-num"
              />
            </Field>
            <Field label="Coût d’achat / carton (FCFA)">
              <input
                type="number"
                min="0"
                required
                value={arrivalForm.unitCostFcfa}
                onChange={(e) => setArrivalForm({ ...arrivalForm, unitCostFcfa: e.target.value })}
                className="erp-input font-mono-num"
              />
            </Field>
          </div>
          <Field label="Conservation (FEFO)">
            <input
              type="date"
              value={arrivalForm.expiryDate}
              onChange={(e) => setArrivalForm({ ...arrivalForm, expiryDate: e.target.value })}
              className="erp-input"
            />
          </Field>
          <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:justify-end">
            <button type="button" onClick={() => setArrivalOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Enregistrer l’arrivage</button>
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
        description="Traçabilité complète des lots reçus du fournisseur jusqu'à la vente finale. La sortie suit FEFO dès qu'une date limite est renseignée, sinon FIFO."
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
  const [packagingVariantId, setPackagingVariantId] = useState('');
  const [physicalDisplay, setPhysicalDisplay] = useState('');
  const [comment, setComment] = useState('');

  const prod = state.products.find((p) => p.id === productId);
  const productVariants = state.packagingVariants.filter((v) => v.productId === productId && v.isActive);
  const selectedVariant = productVariants.find((v) => v.id === packagingVariantId) ?? null;
  const theoretical =
    state.balances.find(
      (b) =>
        b.siteId === central?.id &&
        b.productId === productId &&
        (b.packagingVariantId ?? null) === (selectedVariant?.id ?? null)
    )?.availableQty ?? 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!central || !prod) return;
    const raw = Number(physicalDisplay.replace(',', '.'));
    const stored = !selectedVariant && prod.stockUnit === 'KG' ? Math.round(raw * 1000) : Math.round(raw);
    if (
      await recordDailyCount({
        siteId: central.id,
        productId: prod.id,
        packagingVariantId: selectedVariant?.id ?? null,
        physicalQty: stored,
        comment,
      })
    ) {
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
          {productVariants.length > 0 && (
            <Field label="Format compté">
              <select value={packagingVariantId} onChange={(e) => setPackagingVariantId(e.target.value)} className="erp-input">
                <option value="">Produit entier ({prod?.stockUnit === 'KG' ? 'kg' : 'pièces'})</option>
                {productVariants.map((v) => (
                  <option key={v.id} value={v.id}>{v.label} ({v.sku}) — cartons</option>
                ))}
              </select>
            </Field>
          )}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 text-xs flex justify-between">
            <span className="text-slate-500">Stock théorique actuel</span>
            <span className="font-mono-num font-bold">{prod ? formatQty(theoretical, selectedVariant ? 'CARTON' : prod.stockUnit) : '—'}</span>
          </div>
          <Field
            label={
              selectedVariant
                ? `Cartons physiquement comptés — ${selectedVariant.label}`
                : `Quantité physiquement comptée (${prod?.stockUnit === 'KG' ? 'kg' : 'pièces'})`
            }
          >
            <input type="number" step={selectedVariant || prod?.stockUnit !== 'KG' ? '1' : '0.1'} min="0" required value={physicalDisplay} onChange={(e) => setPhysicalDisplay(e.target.value)} className="erp-input font-mono-num" />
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
                  const u = l.packagingVariantId ? 'CARTON' : (p?.stockUnit ?? 'PIECE');
                  const v = l.packagingVariantId
                    ? state.packagingVariants.find((x) => x.id === l.packagingVariantId)
                    : null;
                  return (
                    <div key={l.id} className="text-xs flex justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{getProductName(l.productId)}{v ? ` — ${v.label}` : ''}</span>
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
    packagingVariantId: '',
    proposedQtyDisplay: '20',
    reason: '',
    centralNote: '',
  });

  const prod = state.products.find((p) => p.id === form.productId);
  const targetSite = state.sites.find((s) => s.id === form.targetSiteId);
  const cartonMode = Boolean(targetSite?.cartonSalesActivatedAt);
  const productVariants = state.packagingVariants.filter((v) => v.productId === form.productId && v.isActive);
  const variantShortLabel = (variantId: string | null) => {
    if (!variantId) return null;
    const v = state.packagingVariants.find((item) => item.id === variantId);
    return v ? `${v.label} (${v.sku})` : null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prod) return;
    const raw = Number(form.proposedQtyDisplay.replace(',', '.'));
    const stored = !cartonMode && prod.stockUnit === 'KG' ? Math.round(raw * 1000) : Math.round(raw);
    if (
      await proposeReplenishment({
        targetSiteId: form.targetSiteId,
        productId: prod.id,
        packagingVariantId: cartonMode ? form.packagingVariantId || null : null,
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
              setForm({ alertId: null, targetSiteId: shops[0]?.id ?? '', productId: state.products[0]?.id ?? '', packagingVariantId: '', proposedQtyDisplay: '20', reason: '', centralNote: '' });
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
                      {a.packagingVariantId ? ` · ${variantShortLabel(a.packagingVariantId) ?? 'Format'}` : ''}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">{a.note}</div>
                  </div>
                  <button
                    onClick={() => {
                      setForm({
                        alertId: a.id,
                        targetSiteId: a.siteId,
                        productId: a.productId,
                        packagingVariantId: a.packagingVariantId ?? '',
                        proposedQtyDisplay: a.packagingVariantId
                          ? String(a.indicatedQty ?? 10)
                          : p && a.indicatedQty
                            ? String(p.stockUnit === 'KG' ? a.indicatedQty / 1000 : a.indicatedQty)
                            : '20',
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
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">{getProductName(r.productId)}{r.packagingVariantId ? ` — ${variantShortLabel(r.packagingVariantId) ?? 'Format'}` : ''}</div>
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
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(r.productId)}{r.packagingVariantId ? ` — ${variantShortLabel(r.packagingVariantId) ?? 'Format'}` : ''}</div>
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
              <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value, packagingVariantId: '' })} className="erp-input">
                {state.products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
          </div>
          {cartonMode && (
            <Field label="Format de carton" hint="Boutique activée aux ventes cartons : la proposition porte sur ce format précis.">
              <select required value={form.packagingVariantId} onChange={(e) => setForm({ ...form, packagingVariantId: e.target.value })} className="erp-input">
                <option value="">Sélectionnez un format…</option>
                {productVariants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} ({v.sku}) · {(v.netWeightGrams / 1000).toString().replace('.', ',')} kg
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label={`Quantité proposée (${cartonMode ? 'cartons' : prod?.stockUnit === 'KG' ? 'kg' : 'pièces'})`}>
            <input type="number" step={!cartonMode && prod?.stockUnit === 'KG' ? '0.5' : '1'} min="1" required value={form.proposedQtyDisplay} onChange={(e) => setForm({ ...form, proposedQtyDisplay: e.target.value })} className="erp-input font-mono-num" />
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
  const variantShortLabel = (variantId: string | null) => {
    if (!variantId) return null;
    const v = state.packagingVariants.find((item) => item.id === variantId);
    return v ? `${v.label} (${v.sku})` : null;
  };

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
                    <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">{getProductName(tr.productId)}{tr.packagingVariantId ? ` — ${variantShortLabel(tr.packagingVariantId) ?? 'Format'}` : ''}</div>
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
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(tr.productId)}{tr.packagingVariantId ? ` — ${variantShortLabel(tr.packagingVariantId) ?? 'Format'}` : ''}</div>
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

      <Modal open={Boolean(dispatching)} onClose={() => setDispatching(null)} title="Confirmer l’expédition" description={dispatching ? `${dispatching.reference} · ${getProductName(dispatching.productId)}${dispatching.packagingVariantId ? ` — ${variantShortLabel(dispatching.packagingVariantId) ?? 'Format'}` : ''} · plafond approuvé : ${formatQty(dispatching.approvedQty, dispatching.unit)}` : ''}>
        {dispatching && (
          <form onSubmit={handleDispatch} className="space-y-4">
            <Field label={`Quantité à expédier (${dispatching.unit === 'KG' ? 'kg' : dispatching.unit === 'CARTON' ? 'cartons' : 'pièces'})`}>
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
              {slipTransfer.packagingVariantId && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Format</span>
                  <span className="font-semibold">{variantShortLabel(slipTransfer.packagingVariantId) ?? '—'}</span>
                </div>
              )}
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
