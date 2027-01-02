import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  Truck,
  Warehouse,
} from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateTime, formatQty, formatTransferStatus } from '../../lib/erp/format';
import { Modal, ProductThumb } from '../../components/ui/Primitives';
import type { StockTransfer, TransferStatus } from '../../lib/erp/types';
import {
  ShopEmpty,
  ShopField,
  ShopFilterChip,
  ShopHeader,
  ShopNotice,
  ShopPill,
  ShopScope,
  type ShopPillTone,
} from './boutique-ui';

type TransferFilter = 'ALL' | 'PENDING' | 'DONE';

function statusTone(status: TransferStatus): ShopPillTone {
  if (status === 'DISPATCHED') return 'gold';
  if (status === 'DISCREPANCY') return 'coral';
  if (status === 'CANCELLED') return 'neutral';
  return 'lagoon';
}

/** Étapes visuelles : Expédiée → En transit → Réceptionnée. */
function stepIndex(status: TransferStatus): number {
  if (status === 'DISPATCHED' || status === 'PREPARING') return 1;
  return 2;
}

function TransferStepper({ status }: { status: TransferStatus }) {
  const current = stepIndex(status);
  const steps = [
    { label: 'Expédiée', icon: <Warehouse className="h-3.5 w-3.5" /> },
    { label: 'En transit', icon: <Truck className="h-3.5 w-3.5" /> },
    { label: 'Réceptionnée', icon: <PackageCheck className="h-3.5 w-3.5" /> },
  ];
  return (
    <ol className="flex items-center gap-1.5" aria-label={`Étape : ${formatTransferStatus(status)}`}>
      {steps.map((step, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <React.Fragment key={step.label}>
            <li className="flex flex-col items-center gap-1">
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full border text-[10px] ${
                  done
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : active
                      ? 'border-amber-500 bg-amber-500 text-white shadow-md shadow-amber-500/40'
                      : 'border-[var(--shop-line)] bg-[var(--shop-surface-2)] text-[var(--shop-muted)]'
                }`}
              >
                {step.icon}
              </span>
              <span
                className={`text-[10px] leading-none font-bold whitespace-nowrap ${
                  active ? 'text-[var(--shop-ink)]' : 'text-[var(--shop-muted)]'
                }`}
              >
                {step.label}
              </span>
            </li>
            {i < steps.length - 1 && (
              <span
                aria-hidden
                className={`mx-0.5 mb-4 h-0.5 flex-1 rounded-full ${i < current ? 'bg-teal-600' : 'bg-[var(--shop-line)]'}`}
              />
            )}
          </React.Fragment>
        );
      })}
    </ol>
  );
}

export function SellerTransfersView() {
  const { state, currentUser, getProductName, receiveTransfer } = useErp();
  const siteId = currentUser?.assignedSiteId ?? '';
  const transfers = useMemo(
    () => state.transfers.filter((t) => t.destinationSiteId === siteId),
    [state.transfers, siteId]
  );

  const [selected, setSelected] = useState<StockTransfer | null>(null);
  const [receivedDisplay, setReceivedDisplay] = useState('');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState<TransferFilter>('ALL');

  const pending = transfers.filter((t) => t.status === 'DISPATCHED');
  const discrepancies = transfers.filter((t) => t.status === 'DISCREPANCY');
  const visible = transfers.filter((t) =>
    filter === 'ALL' ? true : filter === 'PENDING' ? t.status === 'DISPATCHED' : t.status !== 'DISPATCHED'
  );

  const openReceive = (tr: StockTransfer) => {
    setSelected(tr);
    setReceivedDisplay(tr.unit === 'KG' ? String(tr.dispatchedQty / 1000) : String(tr.dispatchedQty));
    setNote('');
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const raw = Number(receivedDisplay.replace(',', '.'));
    const stored = selected.unit === 'KG' ? Math.round(raw * 1000) : Math.round(raw);
    if (await receiveTransfer({ transferId: selected.id, receivedQty: stored, note })) {
      setSelected(null);
      setNote('');
    }
  };

  const receivedRaw = Number(receivedDisplay.replace(',', '.'));
  const receivedStored =
    selected && Number.isFinite(receivedRaw)
      ? selected.unit === 'KG'
        ? Math.round(receivedRaw * 1000)
        : Math.round(receivedRaw)
      : null;
  const liveDelta = selected && receivedStored !== null ? receivedStored - selected.dispatchedQty : null;

  return (
    <ShopScope>
      <ShopHeader
        eyebrow="Boutique · Réceptions"
        title="Réceptions de livraisons"
        description="Lecture seule : la réception est suspendue pendant le raccordement aux identifiants physiques réservés et expédiés."
        icon={<ArrowLeftRight className="h-5 w-5" />}
        actions={
          pending.length > 0 ? (
            <ShopPill tone="gold" icon={<Truck className="h-3.5 w-3.5" />}>
              {pending.length} à réceptionner
            </ShopPill>
          ) : undefined
        }
      />

      {pending.length > 0 && (
        <ShopNotice tone="gold" icon={<Truck className="mt-0.5 h-4 w-4 shrink-0" />}>
          {pending.length} livraison{pending.length > 1 ? 's sont' : ' est'} en transit vers votre boutique :
          leur rapprochement physique doit être préparé, mais aucune réception ne peut être validée dans ce lot.
        </ShopNotice>
      )}

      {transfers.length > 0 && (
        <div className="shop-no-scrollbar flex gap-2 overflow-x-auto pb-1">
          <ShopFilterChip active={filter === 'ALL'} onClick={() => setFilter('ALL')}>
            Toutes ({transfers.length})
          </ShopFilterChip>
          <ShopFilterChip active={filter === 'PENDING'} onClick={() => setFilter('PENDING')}>
            À réceptionner ({pending.length})
          </ShopFilterChip>
          <ShopFilterChip active={filter === 'DONE'} onClick={() => setFilter('DONE')}>
            Traitées ({transfers.length - pending.length})
          </ShopFilterChip>
        </div>
      )}

      {transfers.length === 0 ? (
        <ShopEmpty
          title="Aucune livraison enregistrée"
          description="Les expéditions de l’entrepôt central destinées à votre boutique apparaîtront ici dès leur départ."
          icon={<Truck className="h-6 w-6" />}
        />
      ) : visible.length === 0 ? (
        <ShopEmpty
          title="Rien dans ce filtre"
          description="Aucune livraison ne correspond au filtre choisi pour le moment."
          icon={<ClipboardCheck className="h-6 w-6" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visible.map((tr) => {
            const product = state.products.find((p) => p.id === tr.productId);
            const delta = tr.receivedQty - tr.dispatchedQty;
            const isPending = tr.status === 'DISPATCHED';
            return (
              <motion.article
                key={tr.id}
                layout
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                className={`shop-card ${isPending ? 'shop-card-lift ring-1 ring-amber-500/30' : ''} flex flex-col gap-3.5 p-4 sm:p-5`}
              >
                <div className="flex items-start gap-3">
                  <ProductThumb src={product?.imageUrl} alt={getProductName(tr.productId)} className="h-12 w-12 rounded-2xl" />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono-num text-[11px] font-semibold text-[var(--shop-muted)]">{tr.reference}</div>
                    <h3 className="truncate text-sm font-extrabold text-[var(--shop-ink)]">
                      {getProductName(tr.productId)}
                    </h3>
                    <p className="text-[11px] text-[var(--shop-muted)]">
                      {tr.dispatchedAt ? `Expédiée le ${formatDateTime(tr.dispatchedAt)}` : 'En préparation au central'}
                      {tr.receivedAt ? ` · Reçue le ${formatDateTime(tr.receivedAt)}` : ''}
                    </p>
                  </div>
                  <ShopPill tone={statusTone(tr.status)}>{formatTransferStatus(tr.status)}</ShopPill>
                </div>

                <TransferStepper status={tr.status} />

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-[var(--shop-surface-2)] px-2 py-2.5">
                    <div className="text-[10px] font-bold tracking-wide text-[var(--shop-muted)] uppercase">Expédié</div>
                    <div className="font-mono-num mt-0.5 text-sm font-extrabold text-[var(--shop-ink)]">
                      {formatQty(tr.dispatchedQty, tr.unit)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[var(--shop-surface-2)] px-2 py-2.5">
                    <div className="text-[10px] font-bold tracking-wide text-[var(--shop-muted)] uppercase">Reçu</div>
                    <div className="font-mono-num mt-0.5 text-sm font-extrabold text-teal-700 dark:text-teal-300">
                      {formatQty(tr.receivedQty, tr.unit)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[var(--shop-surface-2)] px-2 py-2.5">
                    <div className="text-[10px] font-bold tracking-wide text-[var(--shop-muted)] uppercase">Écart</div>
                    <div
                      className={`font-mono-num mt-0.5 text-sm font-extrabold ${
                        delta < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : delta > 0
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-[var(--shop-muted)]'
                      }`}
                    >
                      {tr.receivedQty === 0 && isPending ? '—' : delta === 0 ? '0' : formatQty(delta, tr.unit)}
                    </div>
                  </div>
                </div>

                {tr.receiptNote && (
                  <p className="rounded-xl border border-dashed border-[var(--shop-line)] px-3 py-2 text-[11px] text-[var(--shop-muted)] italic">
                    « {tr.receiptNote} »
                  </p>
                )}

                {isPending ? (
                  <button disabled title="Réception suspendue pendant le raccordement physique" type="button" onClick={() => openReceive(tr)} className="shop-btn-primary mt-auto w-full">
                    <PackageCheck className="h-4 w-4" />
                    Réception suspendue
                  </button>
                ) : (
                  <p className="mt-auto flex items-center justify-center gap-1.5 text-[11px] font-bold text-[var(--shop-muted)]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                    Livraison traitée
                  </p>
                )}
              </motion.article>
            );
          })}
        </div>
      )}

      {discrepancies.length > 0 && (
        <ShopNotice tone="coral" icon={<ClipboardCheck className="mt-0.5 h-4 w-4 shrink-0" />}>
          {discrepancies.length} réception{discrepancies.length > 1 ? 's présentent' : ' présente'} un écart avec la
          quantité expédiée — le propriétaire en est automatiquement informé.
        </ShopNotice>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title="Confirmer la réception physique"
        description={
          selected
            ? `${selected.reference} · Expédié : ${formatQty(selected.dispatchedQty, selected.unit)}`
            : ''
        }
      >
        {selected && (
          <form onSubmit={handleConfirm} className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl bg-[var(--shop-surface-2)] px-3.5 py-3 text-center">
                <div className="text-[10px] font-bold tracking-wide text-[var(--shop-muted)] uppercase">Expédié par le central</div>
                <div className="font-mono-num mt-1 text-lg font-extrabold text-[var(--shop-ink)]">
                  {formatQty(selected.dispatchedQty, selected.unit)}
                </div>
              </div>
              <div
                className={`rounded-2xl px-3.5 py-3 text-center ${
                  liveDelta !== null && liveDelta < 0
                    ? 'bg-rose-50 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
                    : 'bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200'
                }`}
                aria-live="polite"
              >
                <div className="text-[10px] font-bold tracking-wide uppercase opacity-80">Écart en direct</div>
                <div className="font-mono-num mt-1 text-lg font-extrabold">
                  {liveDelta === null
                    ? '—'
                    : liveDelta === 0
                      ? 'Conforme'
                      : `${liveDelta > 0 ? '+' : '−'}${formatQty(Math.abs(liveDelta), selected.unit)}`}
                </div>
              </div>
            </div>

            <ShopField
              label={`Quantité physiquement reçue (${selected.unit === 'KG' ? 'kg' : selected.unit === 'CARTON' ? 'cartons' : 'ancienne unité'})`}
              hint={
                liveDelta !== null && liveDelta < 0
                  ? 'Manquant détecté : l’observation ci-dessous devient indispensable pour tracer l’écart.'
                  : 'Ne dépassez jamais la quantité approuvée.'
              }
            >
              <input
                type="number"
                step={selected.unit === 'KG' ? '0.1' : '1'}
                min="0"
                required
                value={receivedDisplay}
                onChange={(e) => setReceivedDisplay(e.target.value)}
                className="shop-input font-mono-num text-center text-lg font-extrabold"
              />
            </ShopField>
            <ShopField label="Observations (obligatoire en cas de manquant)">
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="shop-input"
                placeholder="Ex : 2 cartons endommagés, poids vérifié sur la balance."
              />
            </ShopField>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <button type="button" onClick={() => setSelected(null)} className="shop-btn-ghost">
                Annuler
              </button>
              <button disabled type="submit" className="shop-btn-primary">
                <PackageCheck className="h-4 w-4" />
                Valider la réception
              </button>
            </div>
          </form>
        )}
      </Modal>
    </ShopScope>
  );
}
