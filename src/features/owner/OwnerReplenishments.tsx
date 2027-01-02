import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Printer, X } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import {
  formatDateTime,
  formatQty,
  formatReplenishmentStatus,
  formatTransferStatus,
  SPRING_SNAPPY,
} from '../../lib/erp/format';
import { Field, Modal, MotionCard, MotionGrid, PageHeader, StatusText } from '../../components/ui/Primitives';
import type { ReplenishmentRequest, StockTransfer } from '../../lib/erp/types';

export function OwnerReplenishmentsView() {
  const { state, getSiteName, getProductName, getUserName, decideReplenishment, cancelReplenishment, pending } = useErp();
  const [reqFilter, setReqFilter] = useState<'PENDING' | 'ALL'>('ALL');
  const [decisionReq, setDecisionReq] = useState<ReplenishmentRequest | null>(null);
  const [cancelReq, setCancelReq] = useState<ReplenishmentRequest | null>(null);
  const [cancelNote, setCancelNote] = useState('');
  const [slipTransfer, setSlipTransfer] = useState<StockTransfer | null>(null);
  const [selectedCartonIds, setSelectedCartonIds] = useState<string[]>([]);
  const [ownerNote, setOwnerNote] = useState('');

  const variantShortLabel = (variantId: string | null) => {
    if (!variantId) return null;
    const v = state.packagingVariants.find((item) => item.id === variantId);
    return v ? `${v.label} (${v.sku})` : null;
  };
  const pendingCount = state.replenishmentRequests.filter((r) => r.status === 'PENDING_OWNER_APPROVAL').length;
  const visibleRequests =
    reqFilter === 'PENDING'
      ? state.replenishmentRequests.filter((r) => r.status === 'PENDING_OWNER_APPROVAL')
      : state.replenishmentRequests;

  const openDecision = (req: ReplenishmentRequest) => {
    setDecisionReq(req);
    setSelectedCartonIds([]);
    setOwnerNote('');
  };

  const handleDecision = async (decision: 'APPROVE' | 'REJECT') => {
    if (!decisionReq) return;
    if (pending) return;
    if (
      await decideReplenishment(decision === 'APPROVE' ? {
        requestId:decisionReq.id, decision, cartonIds:selectedCartonIds, approvedQty:selectedCartonIds.length, ownerNote,
      } : { requestId:decisionReq.id, decision, ownerNote })
    ) {
      setDecisionReq(null);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReq) return;
    if (await cancelReplenishment({ requestId: cancelReq.id, ownerNote: cancelNote })) {
      setCancelReq(null);
      setCancelNote('');
    }
  };

  const toneForStatus = (status: string) => {
    if (status === 'PENDING_OWNER_APPROVAL' || status === 'DISCREPANCY') return 'warning' as const;
    if (status === 'APPROVED' || status === 'COMPLETED' || status === 'DISPATCHED') return 'success' as const;
    if (status === 'REJECTED' || status === 'CANCELLED') return 'danger' as const;
    return 'info' as const;
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Approbation des réapprovisionnements"
        description="Aucun transfert ne peut quitter l’entrepôt central sans votre approbation explicite."
      />

      {/* Animated segmented filter tabs */}
      <div className="erp-segment">
        {[
          { key: 'ALL', label: `Toutes (${state.replenishmentRequests.length})` },
          { key: 'PENDING', label: `À valider (${pendingCount})` },
        ].map((t) => {
          const active = reqFilter === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setReqFilter(t.key as 'PENDING' | 'ALL')}
              className={`relative px-4 min-h-[38px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="rep-filter-pill"
                  transition={SPRING_SNAPPY}
                  className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-700 to-sky-600 shadow-md"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          );
        })}
      </div>

      <MotionGrid className="space-y-4">
        {visibleRequests.map((req) => {
          const centralBal =
            state.balances.find(
              (b) => b.siteId === req.sourceSiteId && b.productId === req.productId && b.packagingVariantId === req.packagingVariantId
            )?.availableQty ?? 0;
          const shopBal =
            state.balances.find(
              (b) =>
                b.siteId === req.targetSiteId && b.productId === req.productId && b.packagingVariantId === req.packagingVariantId
            )?.availableQty ?? 0;

          return (
            <MotionCard key={req.id} className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-slate-500">
                    <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">{req.reference}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDateTime(req.proposedAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>Par {getUserName(req.proposedBy)}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-50 mt-1">
                    {getProductName(req.productId)}
                    {req.packagingVariantId ? ` — ${variantShortLabel(req.packagingVariantId) ?? 'Format'}` : ''} →{' '}
                    {getSiteName(req.targetSiteId)}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    {req.reason} {req.centralNote ? `· Note central : ${req.centralNote}` : ''}
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <StatusText tone={toneForStatus(req.status)}>
                    {formatReplenishmentStatus(req.status)}
                  </StatusText>
                  {req.status === 'PENDING_OWNER_APPROVAL' && (
                    <button onClick={() => openDecision(req)} className="erp-btn-primary">
                      Examiner
                    </button>
                  )}
                  {req.status === 'APPROVED' &&
                    (!req.transferId || state.transfers.find((t) => t.id === req.transferId)?.status === 'PREPARING') && (
                      <button
                        onClick={() => {
                          setCancelReq(req);
                          setCancelNote('');
                        }}
                        className="erp-btn-danger !py-2 !px-3 !text-xs"
                      >
                        <X className="w-3.5 h-3.5" />
                        Annuler
                      </button>
                    )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 border-y border-[var(--border-subtle)] text-xs">
                <div>
                  <div className="text-slate-500">Proposée</div>
                  <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatQty(req.proposedQty, req.unit)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Approuvée</div>
                  <div className="font-mono-num font-bold text-teal-700 dark:text-teal-300 mt-0.5">
                    {req.approvedQty !== null ? formatQty(req.approvedQty, req.unit) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Stock boutique</div>
                  <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {formatQty(shopBal, req.unit)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Dispo. central</div>
                  <div className="font-mono-num font-bold text-sky-700 dark:text-sky-300 mt-0.5">
                    {formatQty(centralBal, req.unit)}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                {req.events.map((ev) => (
                  <div key={ev.id} className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                    <span className="font-mono-num text-[11px] text-slate-400">{formatDateTime(ev.timestamp)}</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{ev.actorName}</span>
                    <span>— {ev.action}</span>
                    {ev.note && <span className="text-slate-500">({ev.note})</span>}
                  </div>
                ))}
              </div>
            </MotionCard>
          );
        })}
      </MotionGrid>

      {/* Transfers Summary */}
      <div className="erp-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
            Suivi des transferts physiques
          </h2>
        </div>

        {/* Mobile cards */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {state.transfers.map((tr) => (
            <div key={tr.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{tr.reference}</div>
                  <div className="font-semibold text-slate-700 dark:text-slate-200">
                    {getProductName(tr.productId)} · {getSiteName(tr.destinationSiteId)}
                  </div>
                </div>
                <StatusText tone={tr.status === 'DISCREPANCY' ? 'warning' : tr.status === 'CANCELLED' ? 'danger' : tr.status === 'COMPLETED' ? 'success' : 'info'}>
                  {formatTransferStatus(tr.status)}
                </StatusText>
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono-num">
                <div>
                  <div className="font-sans text-[10px] text-slate-500">Approuvé</div>
                  <div className="font-semibold">{formatQty(tr.approvedQty, tr.unit)}</div>
                </div>
                <div>
                  <div className="font-sans text-[10px] text-slate-500">Expédié</div>
                  <div className="font-semibold">{formatQty(tr.dispatchedQty, tr.unit)}</div>
                </div>
                <div className="text-right">
                  <div className="font-sans text-[10px] text-slate-500">Reçu</div>
                  <div className="font-bold">{formatQty(tr.receivedQty, tr.unit)}</div>
                </div>
              </div>
              <button onClick={() => setSlipTransfer(tr)} className="erp-btn-secondary w-full">
                <Printer className="w-4 h-4" />
                Bon & lots
              </button>
            </div>
          ))}
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-slate-500">
                <th className="py-3 px-4 font-semibold">Référence</th>
                <th className="py-3 px-4 font-semibold">Produit & destination</th>
                <th className="py-3 px-4 font-semibold text-right">Approuvé</th>
                <th className="py-3 px-4 font-semibold text-right">Expédié</th>
                <th className="py-3 px-4 font-semibold text-right">Reçu</th>
                <th className="py-3 px-4 font-semibold">Statut</th>
                <th className="py-3 px-4 font-semibold text-right">Bon</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {state.transfers.map((tr) => (
                <tr key={tr.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors">
                  <td className="py-3 px-4 font-mono-num font-bold text-slate-900 dark:text-slate-100">{tr.reference}</td>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{getProductName(tr.productId)}</div>
                    <div className="text-[11px] text-slate-500">{getSiteName(tr.destinationSiteId)}</div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(tr.approvedQty, tr.unit)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(tr.dispatchedQty, tr.unit)}</td>
                  <td className="py-3 px-4 text-right font-mono-num">{formatQty(tr.receivedQty, tr.unit)}</td>
                  <td className="py-3 px-4">
                    <StatusText tone={tr.status === 'DISCREPANCY' ? 'warning' : tr.status === 'CANCELLED' ? 'danger' : tr.status === 'COMPLETED' ? 'success' : 'info'}>
                      {formatTransferStatus(tr.status)}
                    </StatusText>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={() => setSlipTransfer(tr)}
                      className="text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                    >
                      Bon & lots
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <section className="erp-card p-5 space-y-2"><h2 className="font-bold">Réservations physiques</h2><p>Expédition et réception temporairement suspendues pendant le raccordement du lot 4b. Une réservation peut être annulée avant expédition.</p>
        {state.transfers.map(t=><details key={t.id}><summary>{t.reference} · {getSiteName(t.sourceSiteId)} → {getSiteName(t.destinationSiteId)}</summary>
          {t.reservedCartons.map(c=><p key={c.cartonId}>{c.reference} · {c.weightGrams} g · {c.status==='RESERVED' ? 'Réservé' : c.status==='RELEASED' ? 'Libéré' : 'Historique à réconcilier'}</p>)}
        </details>)}
      </section>
      {/* Decision Modal */}
      <Modal
        open={Boolean(decisionReq)}
        onClose={() => setDecisionReq(null)}
        title="Décision du propriétaire"
        description={decisionReq ? `${decisionReq.reference} · ${getProductName(decisionReq.productId)} → ${getSiteName(decisionReq.targetSiteId)}` : ''}
      >
        {decisionReq && (
          <div className="space-y-4">
            <p className="text-sm">Sélectionnez les cartons à réserver : {selectedCartonIds.length} / {decisionReq.proposedQty} proposés. Le poids de chaque carton est figé avec la réservation.</p>
            {!decisionReq.sourceSiteId && <p role="alert">Ancienne demande sans entrepôt source explicite : approbation bloquée. Une nouvelle proposition est requise.</p>}
            <div className="max-h-64 overflow-y-auto space-y-2">
              {state.inventoryCartons.filter(c=>c.currentSiteId===decisionReq.sourceSiteId && c.productId===decisionReq.productId && c.packagingVariantId===decisionReq.packagingVariantId && c.status==='IN_STOCK' && c.weightSource==='MEASURED' && c.weightVerifiedAt && c.weightVerifiedBy).map(c=><label key={c.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={selectedCartonIds.includes(c.id)} disabled={pending || (!selectedCartonIds.includes(c.id) && selectedCartonIds.length>=decisionReq.proposedQty)} onChange={e=>setSelectedCartonIds(ids=>e.target.checked ? [...ids,c.id] : ids.filter(id=>id!==c.id))} />
                {c.cartonReference} · {c.netWeightGrams.toLocaleString('fr-CI')} g
              </label>)}
            </div>
            <p className="text-sm">Source : {getSiteName(decisionReq.sourceSiteId)} · Poids sélectionné : {state.inventoryCartons.filter(c=>selectedCartonIds.includes(c.id)).reduce((n,c)=>n+c.netWeightGrams,0).toLocaleString('fr-CI')} g.</p>
            <p className="text-xs">Les cartons estimés, réservés ou indisponibles ne sont pas proposés. Le serveur revérifie lots, poids, remises et destination.</p>
            <Field label="Note de validation / motif de refus">
              <textarea
                rows={3}
                value={ownerNote}
                onChange={(e) => setOwnerNote(e.target.value)}
                placeholder="Consigne transmise au responsable central..."
                className="erp-input"
              />
            </Field>
            <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 pt-2">
              <button disabled={pending} onClick={() => handleDecision('REJECT')} className="erp-btn-danger">
                <X className="w-4 h-4" />
                Refuser
              </button>
              <button disabled={pending || selectedCartonIds.length===0 || !decisionReq.sourceSiteId} onClick={() => handleDecision('APPROVE')} className="erp-btn-success">
                <Check className="w-4 h-4" />
                Approuver
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Cancel Unshipped Approved Request Modal */}
      <Modal
        open={Boolean(cancelReq)}
        onClose={() => setCancelReq(null)}
        title="Annuler la demande non expédiée"
        description={cancelReq ? `${cancelReq.reference} · ${getProductName(cancelReq.productId)} → ${getSiteName(cancelReq.targetSiteId)}` : ''}
      >
        {cancelReq && (
          <form onSubmit={handleConfirmCancel} className="space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Le transfert en préparation sera marqué annulé et le stock réservé au central (
              <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                {formatQty(cancelReq.approvedQty ?? cancelReq.proposedQty, cancelReq.unit)}
              </span>
              ) sera immédiatement libéré.
            </p>
            <Field label="Motif d’annulation">
              <textarea
                rows={2}
                value={cancelNote}
                onChange={(e) => setCancelNote(e.target.value)}
                placeholder="Ex : Changement de priorité ou commande différée."
                className="erp-input"
              />
            </Field>
            <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
              <button type="button" onClick={() => setCancelReq(null)} className="erp-btn-secondary">
                Conserver
              </button>
              <button type="submit" className="erp-btn-danger">
                Confirmer l’annulation
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Printable Delivery Slip Modal */}
      <Modal
        open={Boolean(slipTransfer)}
        onClose={() => setSlipTransfer(null)}
        title="Bon de livraison & traçabilité lots"
        description={slipTransfer ? `${slipTransfer.reference} · ${formatTransferStatus(slipTransfer.status)}` : ''}
      >
        {slipTransfer && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-2xl border-[1.5px] border-dashed border-slate-300 dark:border-slate-600 bg-slate-50/70 dark:bg-slate-900/40 space-y-2.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Produit</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">{getProductName(slipTransfer.productId)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Flux</span>
                <span className="font-semibold text-right">{getSiteName(slipTransfer.sourceSiteId)} → {getSiteName(slipTransfer.destinationSiteId)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Approuvé / Exp. / Reçu</span>
                <span className="font-mono-num font-bold">
                  {formatQty(slipTransfer.approvedQty, slipTransfer.unit)} / {formatQty(slipTransfer.dispatchedQty, slipTransfer.unit)} / {formatQty(slipTransfer.receivedQty, slipTransfer.unit)}
                </span>
              </div>
              {slipTransfer.discrepancyQty > 0 && (
                <div className="flex justify-between text-rose-700 dark:text-rose-400 font-semibold">
                  <span>Manquant constaté</span>
                  <span className="font-mono-num">{formatQty(slipTransfer.discrepancyQty, slipTransfer.unit)}</span>
                </div>
              )}
              <div className="pt-2 border-t border-dashed border-slate-300 dark:border-slate-700 space-y-1.5">
                <div className="font-semibold text-slate-700 dark:text-slate-300">Lots sources alloués (FEFO/FIFO)</div>
                {slipTransfer.lotAllocations.length === 0 ? (
                  <div className="text-slate-500">En attente d’expédition physique.</div>
                ) : (
                  slipTransfer.lotAllocations.map((la) => (
                    <div key={la.lotId} className="flex justify-between font-mono-num">
                      <span>{la.lotCode}</span>
                      <span className="font-semibold">{formatQty(la.qty, slipTransfer.unit)}</span>
                    </div>
                  ))
                )}
              </div>
              {slipTransfer.receiptNote && (
                <div className="pt-2 border-t border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400">
                  Observation réception : {slipTransfer.receiptNote}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button onClick={() => window.print()} className="erp-btn-secondary">
                <Printer className="w-4 h-4" />
                Imprimer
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
