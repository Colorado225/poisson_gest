'use client';

import React, { useMemo, useState } from 'react';
import { Banknote, Check, FileText, Plus, Scale, Truck, X } from 'lucide-react';
import { useErp } from '../../lib/erp/store';
import { formatDateShort, formatDateTime, formatFcfa } from '../../lib/erp/format';
import { EmptyState, Field, Modal, PageHeader } from '../../components/ui/Primitives';
import { ReceiptDocuments } from '../../components/SupplierDocumentControls';
import type { SupplierInvoiceStatus, SupplierPaymentMethod } from '../../lib/erp/types';

/**
 * Comptabilité fournisseurs (Phase 6) — propriétaire uniquement :
 * factures fournisseurs (brouillon → validation → dette au journal),
 * paiements ventilés et journal de compte append-only. Le central ne
 * voit rien de cet écran (ni snapshot, ni permissions) ; le vendeur non
 * plus. Les montants viennent toujours du serveur figé.
 */

const INVOICE_STATUS_LABELS: Record<SupplierInvoiceStatus, string> = {
  DRAFT: 'Brouillon',
  VALIDATED: 'Validée',
  PAID: 'Réglée',
  CANCELLED: 'Annulée',
};

const METHOD_LABELS: Record<SupplierPaymentMethod, string> = {
  CASH: 'Espèces',
  BANK_TRANSFER: 'Virement',
  MOBILE_MONEY: 'Mobile Money',
  CHEQUE: 'Chèque',
  OTHER: 'Autre',
};

function supplierName(state: ReturnType<typeof useErp>['state'], supplierId: string): string {
  return state.suppliers.find((s) => s.id === supplierId)?.name ?? 'Fournisseur';
}

/* ───────────────────────────── Factures ───────────────────────────── */

export function OwnerSupplierInvoicesView() {
  const { state, createSupplierInvoice, validateSupplierInvoice, cancelSupplierInvoice } = useErp();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [reference, setReference] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [taxFcfa, setTaxFcfa] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([{ description: '', qty: '1', unitPriceFcfa: '' }]);
  const [allocations, setAllocations] = useState<{ receiptId: string; amountFcfa: string }[]>([]);
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});

  const validatedReceipts = useMemo(
    () =>
      state.supplierReceipts.filter(
        (receipt) => receipt.status === 'VALIDATED' && (!supplierId || receipt.supplierId === supplierId)
      ),
    [state.supplierReceipts, supplierId]
  );

  const receiptRemaining = (receiptId: string) => {
    const receipt = state.supplierReceipts.find((r) => r.id === receiptId);
    if (!receipt) return 0;
    const receiptTotal = receipt.lines.reduce((sum, l) => sum + l.qtyCartons * l.unitCostFcfa, 0);
    const already = state.supplierInvoices
      .filter((invoice) => invoice.status !== 'CANCELLED')
      .flatMap((invoice) => invoice.allocations)
      .filter((allocation) => allocation.receiptId === receiptId)
      .reduce((sum, allocation) => sum + allocation.amountFcfa, 0);
    return receiptTotal - already;
  };

  const netTotal = lines.reduce((sum, line) => sum + (Number(line.qty) || 0) * (Number(line.unitPriceFcfa) || 0), 0);
  const grandTotal = netTotal + (Number(taxFcfa) || 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const created = await createSupplierInvoice({
      supplierId,
      reference,
      invoiceDate: new Date(invoiceDate).toISOString(),
      ...(dueDate ? { dueDate: new Date(dueDate).toISOString() } : {}),
      taxFcfa: Math.round(Number(taxFcfa) || 0),
      notes,
      lines: lines
        .filter((line) => line.description.trim() !== '')
        .map((line) => ({
          description: line.description.trim(),
          qty: Math.max(1, Math.round(Number(line.qty) || 1)),
          unitPriceFcfa: Math.round(Number(line.unitPriceFcfa) || 0),
        })),
      allocations: allocations
        .filter((allocation) => allocation.receiptId && Number(allocation.amountFcfa) > 0)
        .map((allocation) => ({ receiptId: allocation.receiptId, amountFcfa: Math.round(Number(allocation.amountFcfa)) })),
    });
    if (created) {
      setOpen(false);
      setReference('');
      setTaxFcfa('0');
      setNotes('');
      setLines([{ description: '', qty: '1', unitPriceFcfa: '' }]);
      setAllocations([]);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Factures fournisseurs"
        description="Saisissez les factures reçues, ventilez-les sur les réceptions validées, puis validez : la dette entre au compte du fournisseur."
        actions={
          <button onClick={() => setOpen(true)} className="erp-btn-primary w-full sm:w-auto">
            <Plus className="h-4 w-4" /> Nouvelle facture
          </button>
        }
      />

      {state.supplierInvoices.length === 0 ? (
        <EmptyState title="Aucune facture fournisseur" description="Les factures saisies apparaîtront ici, d'abord en brouillon, puis validées par vous." />
      ) : (
        <div className="space-y-4">
          {state.supplierInvoices.map((invoice) => (
            <div key={invoice.id} className="erp-card space-y-3 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                    <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{invoice.reference}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDateShort(invoice.invoiceDate)}</span>
                    {invoice.dueDate && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>échéance {formatDateShort(invoice.dueDate)}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-bold">{INVOICE_STATUS_LABELS[invoice.status]}</span>
                  </div>
                  <h3 className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">{supplierName(state, invoice.supplierId)}</h3>
                  {invoice.notes && <p className="mt-1 text-xs text-slate-500">{invoice.notes}</p>}
                  {invoice.cancelReason && <p className="mt-1 text-xs text-rose-600">Annulation : {invoice.cancelReason}</p>}
                </div>
                <div className="text-right">
                  <div className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">{formatFcfa(invoice.totalFcfa)}</div>
                  <div className="font-mono-num text-[11px] text-slate-500">
                    réglé {formatFcfa(invoice.paidFcfa)} · reste {formatFcfa(invoice.outstandingFcfa)}
                  </div>
                </div>
              </div>

              <div className="divide-y divide-[var(--border-subtle)] text-xs">
                {invoice.lines.map((line) => (
                  <div key={line.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="text-slate-700 dark:text-slate-200">
                      {line.description} <span className="text-slate-400">· {line.qty} × {formatFcfa(line.unitPriceFcfa)}</span>
                    </span>
                    <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">{formatFcfa(line.lineTotalFcfa)}</span>
                  </div>
                ))}
                {invoice.taxFcfa > 0 && (
                  <div className="flex items-center justify-between gap-2 py-1.5">
                    <span className="text-slate-700 dark:text-slate-200">Taxe</span>
                    <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">{formatFcfa(invoice.taxFcfa)}</span>
                  </div>
                )}
                {invoice.allocations.map((allocation) => {
                  const receipt = state.supplierReceipts.find((r) => r.id === allocation.receiptId);
                  return (
                    <div key={allocation.receiptId} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="text-slate-500">Ventilée sur {receipt?.reference ?? 'réception'}</span>
                      <span className="font-mono-num text-slate-600 dark:text-slate-300">{formatFcfa(allocation.amountFcfa)}</span>
                    </div>
                  );
                })}
              </div>

              <ReceiptDocuments linkKind="invoice" linkId={invoice.id} documents={state.supplierDocuments} canUpload canVoid />

              {invoice.status === 'DRAFT' && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button onClick={() => validateSupplierInvoice({ invoiceId: invoice.id })} className="erp-btn-primary">
                    <Check className="h-4 w-4" /> Valider — enregistrer la dette
                  </button>
                </div>
              )}
              {(invoice.status === 'DRAFT' || invoice.status === 'VALIDATED') && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={cancelReasons[invoice.id] ?? ''}
                    onChange={(e) => setCancelReasons((prev) => ({ ...prev, [invoice.id]: e.target.value }))}
                    placeholder="Motif d’annulation (requis)"
                    className="erp-input min-w-[220px] flex-1"
                  />
                  <button
                    onClick={() => cancelSupplierInvoice({ invoiceId: invoice.id, reason: cancelReasons[invoice.id] ?? '' })}
                    className="erp-btn-secondary"
                  >
                    <X className="h-4 w-4" /> Annuler la facture
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Nouvelle facture fournisseur" description="Le total est recalculé par le serveur : lignes + taxe.">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Fournisseur">
              <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="erp-input">
                <option value="">Sélectionnez…</option>
                {state.suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Référence de la facture">
              <input required value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Ex. FAC-2026-014" className="erp-input" />
            </Field>
            <Field label="Date de la facture">
              <input required type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className="erp-input" />
            </Field>
            <Field label="Échéance (optionnel)">
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="erp-input" />
            </Field>
          </div>

          {lines.map((line, index) => (
            <div key={index} className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border-subtle)] p-3 sm:grid-cols-[1fr_90px_160px]">
              <Field label={`Ligne ${index + 1} — désignation`}>
                <input required value={line.description} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === index ? { ...l, description: e.target.value } : l)))} className="erp-input" />
              </Field>
              <Field label="Qté">
                <input type="number" min="1" required value={line.qty} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === index ? { ...l, qty: e.target.value } : l)))} className="erp-input font-mono-num" />
              </Field>
              <Field label="Prix unitaire (FCFA)">
                <input type="number" min="0" required value={line.unitPriceFcfa} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === index ? { ...l, unitPriceFcfa: e.target.value } : l)))} className="erp-input font-mono-num" />
              </Field>
            </div>
          ))}
          <button type="button" onClick={() => setLines((prev) => [...prev, { description: '', qty: '1', unitPriceFcfa: '' }])} className="erp-btn-secondary">
            + Ajouter une ligne
          </button>

          {supplierId && (
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Ventilation sur réceptions validées (optionnel)</p>
              {allocations.map((allocation, index) => (
                <div key={index} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_170px_auto]">
                  <select value={allocation.receiptId} onChange={(e) => setAllocations((prev) => prev.map((a, i) => (i === index ? { ...a, receiptId: e.target.value } : a)))} className="erp-input">
                    <option value="">Sélectionnez une réception…</option>
                    {validatedReceipts.map((receipt) => (
                      <option key={receipt.id} value={receipt.id}>
                        {receipt.reference} — reste {formatFcfa(receiptRemaining(receipt.id))}
                      </option>
                    ))}
                  </select>
                  <input type="number" min="1" placeholder="Montant (FCFA)" value={allocation.amountFcfa} onChange={(e) => setAllocations((prev) => prev.map((a, i) => (i === index ? { ...a, amountFcfa: e.target.value } : a)))} className="erp-input font-mono-num" />
                  <button type="button" onClick={() => setAllocations((prev) => prev.filter((_, i) => i !== index))} className="erp-btn-secondary" aria-label="Retirer">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => setAllocations((prev) => [...prev, { receiptId: '', amountFcfa: '' }])} className="erp-btn-secondary">
                + Ventiler sur une réception
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Taxe (FCFA)">
              <input type="number" min="0" value={taxFcfa} onChange={(e) => setTaxFcfa(e.target.value)} className="erp-input font-mono-num" />
            </Field>
            <Field label="Observations">
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className="erp-input" />
            </Field>
          </div>
          <p className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
            Total calculé : {formatFcfa(grandTotal)}
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:justify-end">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Créer le brouillon</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/* ───────────────────────────── Paiements ───────────────────────────── */

export function OwnerSupplierPaymentsView() {
  const { state, recordSupplierPayment, cancelSupplierPayment } = useErp();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [amountFcfa, setAmountFcfa] = useState('100000');
  const [method, setMethod] = useState<SupplierPaymentMethod>('BANK_TRANSFER');
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [allocations, setAllocations] = useState<{ invoiceId: string; amountFcfa: string }[]>([]);
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});

  const openInvoices = useMemo(
    () =>
      state.supplierInvoices.filter(
        (invoice) => invoice.status === 'VALIDATED' && (!supplierId || invoice.supplierId === supplierId)
      ),
    [state.supplierInvoices, supplierId]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const created = await recordSupplierPayment({
      supplierId,
      amountFcfa: Math.round(Number(amountFcfa) || 0),
      method,
      paidAt: new Date(paidAt).toISOString(),
      reference,
      notes,
      allocations: allocations
        .filter((allocation) => allocation.invoiceId && Number(allocation.amountFcfa) > 0)
        .map((allocation) => ({ invoiceId: allocation.invoiceId, amountFcfa: Math.round(Number(allocation.amountFcfa)) })),
    });
    if (created) {
      setOpen(false);
      setReference('');
      setNotes('');
      setAllocations([]);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Paiements fournisseurs"
        description="Enregistrez les règlements effectués et ventilez-les sur les factures validées. Une facture entièrement couverte passe « réglée »."
        actions={
          <button onClick={() => setOpen(true)} className="erp-btn-primary w-full sm:w-auto">
            <Banknote className="h-4 w-4" /> Nouveau paiement
          </button>
        }
      />

      {state.supplierPayments.length === 0 ? (
        <EmptyState title="Aucun paiement fournisseur" description="Les règlements enregistrés apparaîtront ici avec leurs ventilations." />
      ) : (
        <div className="space-y-4">
          {state.supplierPayments.map((payment) => {
            const supplier = state.suppliers.find((s) => s.id === payment.supplierId);
            return (
              <div key={payment.id} className="erp-card space-y-3 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                      <span>{formatDateShort(payment.paidAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{METHOD_LABELS[payment.method]}</span>
                      {payment.reference && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num">{payment.reference}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-bold">{payment.status === 'RECORDED' ? 'Enregistré' : 'Annulé'}</span>
                    </div>
                    <h3 className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">{supplier?.name ?? 'Fournisseur'}</h3>
                    {payment.notes && <p className="mt-1 text-xs text-slate-500">{payment.notes}</p>}
                    {payment.cancelReason && <p className="mt-1 text-xs text-rose-600">Annulation : {payment.cancelReason}</p>}
                  </div>
                  <span className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">{formatFcfa(payment.amountFcfa)}</span>
                </div>
                {payment.allocations.length > 0 && (
                  <div className="divide-y divide-[var(--border-subtle)] text-xs">
                    {payment.allocations.map((allocation) => {
                      const invoice = state.supplierInvoices.find((inv) => inv.id === allocation.invoiceId);
                      return (
                        <div key={allocation.invoiceId} className="flex items-center justify-between gap-2 py-1.5">
                          <span className="text-slate-600 dark:text-slate-300">Facture {invoice?.reference ?? '…'}</span>
                          <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">{formatFcfa(allocation.amountFcfa)}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
                <ReceiptDocuments linkKind="payment" linkId={payment.id} documents={state.supplierDocuments} canUpload canVoid />
                {payment.status === 'RECORDED' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      value={cancelReasons[payment.id] ?? ''}
                      onChange={(e) => setCancelReasons((prev) => ({ ...prev, [payment.id]: e.target.value }))}
                      placeholder="Motif d’annulation (requis)"
                      className="erp-input min-w-[220px] flex-1"
                    />
                    <button onClick={() => cancelSupplierPayment({ paymentId: payment.id, reason: cancelReasons[payment.id] ?? '' })} className="erp-btn-secondary">
                      <X className="h-4 w-4" /> Annuler le paiement
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Nouveau paiement fournisseur" description="Le montant non ventilé est compté comme avance au journal.">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Fournisseur">
              <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="erp-input">
                <option value="">Sélectionnez…</option>
                {state.suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Montant (FCFA)">
              <input required type="number" min="1" value={amountFcfa} onChange={(e) => setAmountFcfa(e.target.value)} className="erp-input font-mono-num" />
            </Field>
            <Field label="Moyen de paiement">
              <select value={method} onChange={(e) => setMethod(e.target.value as SupplierPaymentMethod)} className="erp-input">
                {(Object.keys(METHOD_LABELS) as SupplierPaymentMethod[]).map((key) => (
                  <option key={key} value={key}>{METHOD_LABELS[key]}</option>
                ))}
              </select>
            </Field>
            <Field label="Date du paiement">
              <input required type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} className="erp-input" />
            </Field>
            <Field label="Référence (virement, chèque…)">
              <input value={reference} onChange={(e) => setReference(e.target.value)} className="erp-input" />
            </Field>
            <Field label="Notes">
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className="erp-input" />
            </Field>
          </div>

          {supplierId && (
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Ventilation sur factures validées (optionnel)</p>
              {allocations.map((allocation, index) => (
                <div key={index} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_170px_auto]">
                  <select value={allocation.invoiceId} onChange={(e) => setAllocations((prev) => prev.map((a, i) => (i === index ? { ...a, invoiceId: e.target.value } : a)))} className="erp-input">
                    <option value="">Sélectionnez une facture…</option>
                    {openInvoices.map((invoice) => (
                      <option key={invoice.id} value={invoice.id}>
                        {invoice.reference} — reste dû {formatFcfa(invoice.outstandingFcfa)}
                      </option>
                    ))}
                  </select>
                  <input type="number" min="1" placeholder="Montant (FCFA)" value={allocation.amountFcfa} onChange={(e) => setAllocations((prev) => prev.map((a, i) => (i === index ? { ...a, amountFcfa: e.target.value } : a)))} className="erp-input font-mono-num" />
                  <button type="button" onClick={() => setAllocations((prev) => prev.filter((_, i) => i !== index))} className="erp-btn-secondary" aria-label="Retirer">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => setAllocations((prev) => [...prev, { invoiceId: '', amountFcfa: '' }])} className="erp-btn-secondary">
                + Ventiler sur une facture
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:justify-end">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">Annuler</button>
            <button type="submit" className="erp-btn-primary">Enregistrer le paiement</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/* ───────────────────────────── Comptes & journal ───────────────────────────── */

const ENTRY_TYPE_LABELS: Record<string, string> = {
  INVOICE: 'Facture validée',
  PAYMENT: 'Paiement',
  ADJUSTMENT: 'Ajustement',
};

export function OwnerSupplierAccountsView() {
  const { state, recordSupplierAdjustment } = useErp();
  const [supplierId, setSupplierId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');

  const balanceOf = (id: string) => state.supplierBalances.find((b) => b.supplierId === id)?.balanceFcfa ?? 0;
  const totalDue = state.supplierBalances.reduce((sum, b) => sum + b.balanceFcfa, 0);

  const handleAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = Math.round(Number(amount.replace(',', '.')) || 0);
    if (!supplierId || value === 0) return;
    if (await recordSupplierAdjustment({ supplierId, amountFcfa: value, reason })) {
      setAmount('');
      setReason('');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Comptes fournisseurs"
        description="Solde dû par fournisseur et journal immuable des écritures : factures validées (+), paiements (−), ajustements tracés (±)."
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {state.suppliers.map((supplier) => {
          const balance = balanceOf(supplier.id);
          return (
            <div key={supplier.id} className="erp-card p-5">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                <Scale className="h-4 w-4 text-sky-600" />
                {supplier.name}
              </div>
              <div className={`mt-2 font-mono-num text-xl font-bold ${balance > 0 ? 'text-rose-600 dark:text-rose-400' : balance < 0 ? 'text-teal-600 dark:text-teal-400' : 'text-slate-500'}`}>
                {formatFcfa(balance)}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {balance > 0 ? 'Reste à payer à ce fournisseur' : balance < 0 ? 'Avance en notre faveur' : 'Compte soldé'}
              </p>
            </div>
          );
        })}
        <div className="erp-card p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <FileText className="h-4 w-4 text-sky-600" />
            Total dû aux fournisseurs
          </div>
          <div className="mt-2 font-mono-num text-xl font-bold text-slate-900 dark:text-slate-100">{formatFcfa(totalDue)}</div>
          <p className="mt-1 text-xs text-slate-500">Somme des soldes fournisseurs (journal complet).</p>
        </div>
      </div>

      <form onSubmit={handleAdjustment} className="erp-card grid grid-cols-1 gap-3 p-5 sm:grid-cols-4">
        <Field label="Ajustement manuel — fournisseur">
          <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="erp-input">
            <option value="">Sélectionnez…</option>
            {state.suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Montant signé (FCFA)" hint="Positif = dette en plus ; négatif = réduction.">
          <input required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Ex. -50000" className="erp-input font-mono-num" />
        </Field>
        <Field label="Motif (requis)">
          <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Régularisation, avoir…" className="erp-input" />
        </Field>
        <div className="flex items-end">
          <button type="submit" className="erp-btn-primary w-full">
            <Plus className="h-4 w-4" /> Écrire au journal
          </button>
        </div>
      </form>

      <div className="erp-card p-5">
        <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-slate-100">Journal des écritures</h3>
        {state.supplierAccountEntries.length === 0 ? (
          <p className="text-xs text-slate-500">Aucune écriture pour le moment. Les validations de factures et les paiements s'y inscriront automatiquement.</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {state.supplierAccountEntries.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center gap-2 py-2 text-xs">
                <span className="text-slate-500">{formatDateTime(entry.createdAt)}</span>
                <span className="font-semibold text-slate-700 dark:text-slate-200">{ENTRY_TYPE_LABELS[entry.entryType] ?? entry.entryType}</span>
                <span className="text-slate-500">{supplierName(state, entry.supplierId)}</span>
                <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-300">{entry.label}</span>
                <span className={`font-mono-num font-bold ${entry.amountFcfa > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-teal-600 dark:text-teal-400'}`}>
                  {entry.amountFcfa > 0 ? '+' : ''}
                  {formatFcfa(entry.amountFcfa)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ───────────────────── Analyses achats & costing (Phase 7) ───────────────────── */

const COST_KIND_LABELS: Record<string, string> = {
  TRANSPORT: 'Transport',
  CUSTOMS: 'Douane',
  HANDLING: 'Manutention',
  COLD_STORAGE: 'Froid / entrepôt',
  OTHER: 'Autres frais',
};

const ALLOCATION_METHOD_LABELS: Record<string, string> = {
  BY_VALUE: 'Au prorata de la valeur',
  BY_CARTON: 'Au prorata des cartons',
  EQUAL_LINES: 'À parts égales par ligne',
};

type ComponentDraft = { label: string; kind: string; treatment: string; amount: string };
const emptyDraft = (): ComponentDraft => ({ label: '', kind: 'TRANSPORT', treatment: 'CAPITALIZE', amount: '' });

export function OwnerPurchasesAnalyticsView() {
  const { state, addReceiptCostComponent, removeReceiptCostComponent, allocateReceiptCosts } = useErp();
  const [drafts, setDrafts] = useState<Record<string, ComponentDraft>>({});

  const draftOf = (receiptId: string) => drafts[receiptId] ?? emptyDraft();
  const setDraft = (receiptId: string, patch: Partial<ComponentDraft>) =>
    setDrafts((prev) => ({ ...prev, [receiptId]: { ...draftOf(receiptId), ...patch } }));

  const variantLabel = (variantId: string | null) => {
    if (!variantId) return 'Sans format (historique)';
    const variant = state.packagingVariants.find((v) => v.id === variantId);
    if (!variant) return 'Format';
    const product = state.products.find((p) => p.id === variant.productId);
    return `${product?.name ?? 'Produit'} — ${variant.label}`;
  };

  const supplierSummary = state.suppliers.map((supplier) => {
    const invoiced = state.supplierInvoices
      .filter((inv) => inv.supplierId === supplier.id && (inv.status === 'VALIDATED' || inv.status === 'PAID'))
      .reduce((sum, inv) => sum + inv.totalFcfa, 0);
    const paid = state.supplierPayments
      .filter((payment) => payment.supplierId === supplier.id && payment.status === 'RECORDED')
      .reduce((sum, payment) => sum + payment.amountFcfa, 0);
    const balance = state.supplierBalances.find((b) => b.supplierId === supplier.id)?.balanceFcfa ?? 0;
    return { supplier, invoiced, paid, balance };
  });

  const totalStockValue = state.stockValuation.reduce((sum, row) => sum + row.valueFcfa, 0);
  const validatedReceipts = state.supplierReceipts.filter((receipt) => receipt.status === 'VALIDATED');

  const handleAddComponent = async (receiptId: string) => {
    const draft = draftOf(receiptId);
    const created = await addReceiptCostComponent({
      receiptId,
      label: draft.label,
      kind: draft.kind,
      treatment: draft.treatment,
      amountFcfa: Math.round(Number(draft.amount) || 0),
    });
    if (created) setDrafts((prev) => ({ ...prev, [receiptId]: emptyDraft() }));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analyses achats & coûts"
        description="Coût complet des réceptions (achat + frais capitalisés), valorisation du stock au coût des lots et marge des ventes cartons par format — propriétaire uniquement."
      />

      <div className="erp-card p-5">
        <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-slate-100">Synthèse fournisseurs</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-slate-500">
                <th className="py-2 pr-3 font-semibold">Fournisseur</th>
                <th className="py-2 pr-3 text-right font-semibold">Facturé</th>
                <th className="py-2 pr-3 text-right font-semibold">Payé</th>
                <th className="py-2 text-right font-semibold">Solde dû</th>
              </tr>
            </thead>
            <tbody>
              {supplierSummary.map(({ supplier, invoiced, paid, balance }) => (
                <tr key={supplier.id} className="border-b border-[var(--border-subtle)] last:border-0">
                  <td className="py-2 pr-3 font-semibold text-slate-800 dark:text-slate-100">{supplier.name}</td>
                  <td className="py-2 pr-3 text-right font-mono-num">{formatFcfa(invoiced)}</td>
                  <td className="py-2 pr-3 text-right font-mono-num">{formatFcfa(paid)}</td>
                  <td className={`py-2 text-right font-mono-num font-bold ${balance > 0 ? 'text-rose-600 dark:text-rose-400' : balance < 0 ? 'text-teal-600 dark:text-teal-400' : 'text-slate-500'}`}>
                    {formatFcfa(balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">Facturé/payé sur les factures et paiements affichés ; le solde vient du journal complet.</p>
      </div>

      <div className="space-y-4">
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Frais annexes & coût complet par réception validée</h3>
        {validatedReceipts.length === 0 ? (
          <EmptyState title="Aucune réception validée" description="Validez d'abord une réception fournisseur : ses frais pourront ensuite être capitalisés dans les lots." />
        ) : (
          validatedReceipts.map((receipt) => {
            const landed = state.receiptLandedCosts.find((row) => row.receiptId === receipt.id);
            const components = state.receiptCostComponents.filter((component) => component.receiptId === receipt.id);
            const unallocatedCapitalized = components.some(
              (component) => component.treatment === 'CAPITALIZE' && !component.allocatedAt
            );
            const draft = draftOf(receipt.id);
            return (
              <div key={receipt.id} className="erp-card space-y-3 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                      <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{receipt.reference}</span>
                      <span aria-hidden="true">·</span>
                      <span>{supplierName(state, receipt.supplierId)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDateShort(receipt.receivedAt)}</span>
                    </div>
                    <h4 className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">{receipt.supplierNameSnapshot}</h4>
                  </div>
                  <div className="text-right font-mono-num text-xs text-slate-600 dark:text-slate-300">
                    <div>Achat : <span className="font-bold text-slate-900 dark:text-slate-100">{formatFcfa(landed?.purchaseFcfa ?? 0)}</span></div>
                    <div>Frais capitalisés : {formatFcfa(landed?.capitalizedFcfa ?? 0)}</div>
                    <div>Frais en charge : {formatFcfa(landed?.expensedFcfa ?? 0)}</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">Coût complet : {formatFcfa(landed?.landedFcfa ?? 0)}</div>
                  </div>
                </div>

                {components.length > 0 && (
                  <div className="divide-y divide-[var(--border-subtle)] text-xs">
                    {components.map((component) => (
                      <div key={component.id} className="flex flex-wrap items-center gap-2 py-1.5">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">{component.label}</span>
                        <span className="text-slate-500">{COST_KIND_LABELS[component.kind] ?? component.kind}</span>
                        <span className="text-slate-500">
                          {component.treatment === 'CAPITALIZE' ? 'Capitalisé' : 'En charge'}
                          {component.allocatedAt
                            ? ` · ventilé (${ALLOCATION_METHOD_LABELS[component.allocationMethod ?? ''] ?? ''})`
                            : component.treatment === 'CAPITALIZE'
                              ? ' · en attente de ventilation'
                              : ''}
                        </span>
                        <span className="ml-auto font-mono-num font-semibold text-slate-800 dark:text-slate-100">{formatFcfa(component.amountFcfa)}</span>
                        {!component.allocatedAt && (
                          <button onClick={() => removeReceiptCostComponent({ componentId: component.id })} className="erp-btn-secondary !px-2 !py-1" title="Retirer avant ventilation">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 items-end gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-900/50 sm:grid-cols-[1fr_150px_150px_140px_auto]">
                  <Field label="Nouveau frais — libellé">
                    <input value={draft.label} onChange={(e) => setDraft(receipt.id, { label: e.target.value })} placeholder="Ex. Transport Abidjan–Boutique A" className="erp-input" />
                  </Field>
                  <Field label="Nature">
                    <select value={draft.kind} onChange={(e) => setDraft(receipt.id, { kind: e.target.value })} className="erp-input">
                      {Object.entries(COST_KIND_LABELS).map(([key, label]) => (
                        <option key={key} value={key}>{label}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Traitement">
                    <select value={draft.treatment} onChange={(e) => setDraft(receipt.id, { treatment: e.target.value })} className="erp-input">
                      <option value="CAPITALIZE">Capitaliser (dans les lots)</option>
                      <option value="EXPENSE">Charge de période</option>
                    </select>
                  </Field>
                  <Field label="Montant (FCFA)">
                    <input type="number" min="1" value={draft.amount} onChange={(e) => setDraft(receipt.id, { amount: e.target.value })} className="erp-input font-mono-num" />
                  </Field>
                  <button onClick={() => handleAddComponent(receipt.id)} className="erp-btn-primary">
                    <Plus className="h-4 w-4" /> Ajouter
                  </button>
                </div>

                {unallocatedCapitalized && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Ventiler les frais capitalisés :</span>
                    {Object.entries(ALLOCATION_METHOD_LABELS).map(([method, label]) => (
                      <button key={method} onClick={() => allocateReceiptCosts({ receiptId: receipt.id, method })} className="erp-btn-secondary">
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="erp-card p-5">
          <h3 className="mb-1 text-sm font-bold text-slate-900 dark:text-slate-100">Valorisation du stock (au coût des lots)</h3>
          <p className="mb-3 font-mono-num text-lg font-bold text-slate-900 dark:text-slate-100">{formatFcfa(totalStockValue)}</p>
          {state.stockValuation.length === 0 ? (
            <p className="text-xs text-slate-500">Aucun lot valorisable.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {state.stockValuation.map((row, index) => (
                <div key={`${row.packagingVariantId ?? 'none'}-${row.productId}-${index}`} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate font-semibold text-slate-700 dark:text-slate-200">{variantLabel(row.packagingVariantId)}</span>
                  <span className="font-mono-num text-slate-500">{row.availableQty} dispo</span>
                  <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{formatFcfa(row.valueFcfa)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="erp-card p-5">
          <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-slate-100">Marge des ventes cartons par format</h3>
          {state.cartonMargins.length === 0 ? (
            <p className="text-xs text-slate-500">Aucune vente carton enregistrée pour le moment.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {state.cartonMargins.map((row) => {
                const marginRate = row.revenueFcfa > 0 ? Math.round((row.marginFcfa / row.revenueFcfa) * 100) : 0;
                return (
                  <div key={row.packagingVariantId} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate font-semibold text-slate-700 dark:text-slate-200">{variantLabel(row.packagingVariantId)}</span>
                    <span className="font-mono-num text-slate-500">{row.qty} cartons</span>
                    <span className="font-mono-num text-slate-600 dark:text-slate-300">CA {formatFcfa(row.revenueFcfa)}</span>
                    <span className="font-mono-num text-slate-600 dark:text-slate-300">COGS {formatFcfa(row.cogsFcfa)}</span>
                    <span className={`font-mono-num font-bold ${row.marginFcfa >= 0 ? 'text-teal-600 dark:text-teal-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {formatFcfa(row.marginFcfa)} ({marginRate} %)
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          <p className="mt-2 text-[11px] text-slate-500">Depuis l'origine, ventes cartons terminées ; COGS au coût figé des lots consommés (FEFO/FIFO).</p>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Annuaire fournisseurs ───────────────────────────── */

/**
 * Annuaire fournisseurs (propriétaire uniquement) : coordonnées légales,
 * conditions de paiement, soldes de compte et volume de réceptions.
 * La création réutilise la même commande que l'écran Stocks (Phase 4) ;
 * les factures/paiements se saisissent dans leurs onglets dédiés.
 */
export function OwnerSuppliersView() {
  const { state, createSupplier } = useErp();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    code: '',
    origin: '',
    contact: '',
    phone: '',
    email: '',
    address: '',
    taxId: '',
    tradeRegister: '',
    paymentTerms: '',
    notes: '',
  });

  const set =
    (key: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm({ ...form, [key]: e.target.value });

  const balanceOf = (id: string) =>
    state.supplierBalances.find((b) => b.supplierId === id)?.balanceFcfa ?? 0;
  const receiptsCountOf = (id: string) =>
    state.supplierReceipts.filter((r) => r.supplierId === id).length;
  const suppliers = [...state.suppliers].sort((a, b) => a.name.localeCompare(b.name));
  const totalBalance = state.supplierBalances.reduce((sum, b) => sum + b.balanceFcfa, 0);
  const activeCount = suppliers.filter((s) => s.isActive).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = form.code.trim();
    const created = await createSupplier({
      name: form.name,
      code: trimmed ? trimmed : undefined,
      origin: form.origin,
      contact: form.contact,
      phone: form.phone,
      email: form.email,
      address: form.address,
      taxId: form.taxId,
      tradeRegister: form.tradeRegister,
      paymentTerms: form.paymentTerms,
      notes: form.notes,
    });
    if (created) {
      setOpen(false);
      setForm({
        name: '',
        code: '',
        origin: '',
        contact: '',
        phone: '',
        email: '',
        address: '',
        taxId: '',
        tradeRegister: '',
        paymentTerms: '',
        notes: '',
      });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fournisseurs"
        description="Annuaire des fournisseurs : coordonnées légales, conditions de paiement, soldes de compte et réceptions. Factures et paiements se saisissent dans leurs onglets dédiés."
        actions={
          <button onClick={() => setOpen(true)} className="erp-btn-primary w-full sm:w-auto">
            <Plus className="h-4 w-4" /> Nouveau fournisseur
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="erp-card p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Truck className="h-4 w-4 text-sky-600" />
            Fournisseurs
          </div>
          <div className="mt-2 font-mono-num text-xl font-bold text-slate-900 dark:text-slate-100">
            {activeCount}
            {suppliers.length !== activeCount ? <span className="text-sm text-slate-400"> / {suppliers.length}</span> : null}
          </div>
          <p className="mt-1 text-xs text-slate-500">actifs sur {suppliers.length} référencés</p>
        </div>
        <div className="erp-card p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Scale className="h-4 w-4 text-sky-600" />
            Solde net total
          </div>
          <div
            className={`mt-2 font-mono-num text-xl font-bold ${
              totalBalance > 0
                ? 'text-rose-600 dark:text-rose-400'
                : totalBalance < 0
                  ? 'text-teal-600 dark:text-teal-400'
                  : 'text-slate-500'
            }`}
          >
            {formatFcfa(totalBalance)}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {totalBalance > 0 ? 'Reste à payer aux fournisseurs' : totalBalance < 0 ? 'Avance en notre faveur' : 'Tous les comptes sont soldés'}
          </p>
        </div>
        <div className="erp-card p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <FileText className="h-4 w-4 text-sky-600" />
            Réceptions fournisseurs
          </div>
          <div className="mt-2 font-mono-num text-xl font-bold text-slate-900 dark:text-slate-100">
            {state.supplierReceipts.length}
          </div>
          <p className="mt-1 text-xs text-slate-500">bordereaux enregistrés, validés ou en attente</p>
        </div>
      </div>

      {suppliers.length === 0 ? (
        <EmptyState
          title="Aucun fournisseur référencé"
          description="Créez votre premier fournisseur pour enregistrer des réceptions, des factures et des paiements."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {suppliers.map((supplier) => {
            const balance = balanceOf(supplier.id);
            return (
              <div key={supplier.id} className="erp-card space-y-3 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                    <Truck className="h-4 w-4 text-sky-600" />
                    {supplier.name}
                  </span>
                  {supplier.code && (
                    <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:text-slate-300">
                      {supplier.code}
                    </span>
                  )}
                  {!supplier.isActive && (
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-red-500">Inactif</span>
                  )}
                </div>
                <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  {supplier.origin && <p>Origine : {supplier.origin}</p>}
                  {supplier.contact && <p>Contact : {supplier.contact}</p>}
                  {supplier.phone && <p>Téléphone : {supplier.phone}</p>}
                  {supplier.email && <p>E-mail : {supplier.email}</p>}
                  {supplier.address && <p>Adresse : {supplier.address}</p>}
                  {supplier.taxId && <p>NCC : {supplier.taxId}</p>}
                  {supplier.tradeRegister && <p>RCCM : {supplier.tradeRegister}</p>}
                  {supplier.paymentTerms && <p>Conditions : {supplier.paymentTerms}</p>}
                  {supplier.notes && <p className="text-slate-400">{supplier.notes}</p>}
                </div>
                <div className="border-t border-[var(--border-subtle)] pt-3">
                  <div
                    className={`font-mono-num text-lg font-bold ${
                      balance > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : balance < 0
                          ? 'text-teal-600 dark:text-teal-400'
                          : 'text-slate-500'
                    }`}
                  >
                    {formatFcfa(balance)}
                  </div>
                  <p className="text-xs text-slate-500">
                    {balance > 0
                      ? 'Reste à payer à ce fournisseur'
                      : balance < 0
                        ? 'Avance en notre faveur'
                        : 'Compte soldé'}
                    {' · '}
                    {receiptsCountOf(supplier.id)} réception{receiptsCountOf(supplier.id) > 1 ? 's' : ''}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Nouveau fournisseur"
        description="Coordonnées légales et conditions de paiement — modifiables plus tard via les réglages fournisseurs."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Nom du fournisseur *">
              <input required value={form.name} onChange={set('name')} className="erp-input" />
            </Field>
            <Field label="Code (optionnel)">
              <input value={form.code} onChange={set('code')} className="erp-input font-mono-num" placeholder="Ex. FOURN-A" />
            </Field>
            <Field label="Origine">
              <input value={form.origin} onChange={set('origin')} className="erp-input" />
            </Field>
            <Field label="Contact">
              <input value={form.contact} onChange={set('contact')} className="erp-input" />
            </Field>
            <Field label="Téléphone">
              <input value={form.phone} onChange={set('phone')} className="erp-input font-mono-num" />
            </Field>
            <Field label="E-mail">
              <input type="email" value={form.email} onChange={set('email')} className="erp-input" />
            </Field>
            <Field label="Adresse">
              <input value={form.address} onChange={set('address')} className="erp-input" />
            </Field>
            <Field label="NCC (taxe)">
              <input value={form.taxId} onChange={set('taxId')} className="erp-input font-mono-num" />
            </Field>
            <Field label="RCCM">
              <input value={form.tradeRegister} onChange={set('tradeRegister')} className="erp-input font-mono-num" />
            </Field>
            <Field label="Conditions de paiement">
              <input value={form.paymentTerms} onChange={set('paymentTerms')} className="erp-input" placeholder="Ex. 30 jours fin de mois" />
            </Field>
          </div>
          <Field label="Notes">
            <textarea rows={2} value={form.notes} onChange={set('notes')} className="erp-input" />
          </Field>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={() => setOpen(false)} className="erp-btn-secondary">
              <X className="h-4 w-4" /> Annuler
            </button>
            <button type="submit" className="erp-btn-primary">
              <Check className="h-4 w-4" /> Créer le fournisseur
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
