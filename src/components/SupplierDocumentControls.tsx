'use client';

import React, { useRef, useState } from 'react';
import { Download, FileText, Paperclip, ShieldAlert, Upload, X } from 'lucide-react';
import { useErp } from '../lib/erp/store';
import { formatDateTime } from '../lib/erp/format';
import type { SupplierDocument, SupplierDocumentType } from '../lib/erp/types';
import {
  getDocumentDownloadUrlAction,
  requestDocumentUploadAction,
  uploadDocumentRelayAction,
} from '../server/actions/document.actions';

const TYPE_LABELS: Record<SupplierDocumentType, string> = {
  DELIVERY_NOTE: 'Bordereau de livraison',
  INVOICE: 'Facture fournisseur',
  PAYMENT_PROOF: 'Justificatif de paiement',
  OTHER: 'Autre document',
};

const MAX_BYTES = 15_000_000;
const ACCEPTED_MIME = ['application/pdf', 'image/jpeg', 'image/png'];

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

async function sha256HexOf(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export type DocumentLinkKind = 'receipt' | 'invoice' | 'payment';

type Props = {
  linkKind: DocumentLinkKind;
  linkId: string;
  documents: SupplierDocument[];
  canUpload: boolean;
  canVoid: boolean;
};

const LINK_FIELD: Record<DocumentLinkKind, 'receiptId' | 'invoiceId' | 'paymentId'> = {
  receipt: 'receiptId',
  invoice: 'invoiceId',
  payment: 'paymentId',
};

/**
 * Documents numérisés d'une réception fournisseur (Phase 5) : liste des
 * versions, upload (signé direct vers le stockage privé, repli relais),
 * téléchargement via URL signée courte et annulation propriétaire.
 * L'empreinte SHA-256 est calculée dans le navigateur et revérifiée par
 * le serveur sur les octets réellement stockés avant enregistrement.
 */
export function ReceiptDocuments({ linkKind, linkId, documents, canUpload, canVoid }: Props) {
  const { confirmSupplierDocument, voidSupplierDocument, refresh } = useErp();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [documentType, setDocumentType] = useState<SupplierDocumentType>('DELIVERY_NOTE');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const linkField = LINK_FIELD[linkKind];
  const receiptDocuments = documents
    .filter(
      (doc) =>
        (linkKind === 'receipt' ? doc.supplierReceiptId : linkKind === 'invoice' ? doc.invoiceId : doc.paymentId) ===
        linkId
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    if (!ACCEPTED_MIME.includes(file.type)) {
      setMessage('Format non accepté : PDF, JPEG ou PNG uniquement.');
      return;
    }
    if (file.size === 0 || file.size > MAX_BYTES) {
      setMessage('Fichier invalide : taille maximale 15 Mo.');
      return;
    }
    setBusy(true);
    try {
      const sha256 = await sha256HexOf(file);
      const meta = {
        [linkField]: linkId,
        documentType,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        sha256,
      };
      const prepared = await requestDocumentUploadAction(meta);
      if (!prepared.ok) {
        setMessage(prepared.error);
        return;
      }
      if (prepared.data.duplicateDocumentId) {
        setMessage('Ce fichier est déjà enregistré pour ce document (même empreinte).');
        await refresh();
        return;
      }
      if (prepared.data.signedUploadUrl) {
        const uploadResponse = await fetch(prepared.data.signedUploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type },
          body: file,
        });
        if (!uploadResponse.ok) {
          setMessage('L’envoi direct vers le stockage a échoué. Réessayez ou réduisez la taille du fichier.');
          return;
        }
        const confirmed = await confirmSupplierDocument({ ...meta, storageKey: prepared.data.storageKey });
        if (!confirmed) setMessage('La confirmation du document a échoué.');
      } else {
        const formData = new FormData();
        formData.set('file', file);
        formData.set(linkField, linkId);
        formData.set('documentType', documentType);
        const relayed = await uploadDocumentRelayAction(formData);
        if (!relayed.ok) {
          setMessage(relayed.error);
          return;
        }
        if (relayed.data.duplicate) {
          setMessage('Ce fichier est déjà enregistré pour ce document (même empreinte).');
        }
        await refresh();
      }
    } catch {
      setMessage('L’envoi du document a échoué. Vérifiez votre connexion puis réessayez.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownload = async (doc: SupplierDocument) => {
    const result = await getDocumentDownloadUrlAction(doc.id);
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    window.open(result.data.url, '_blank', 'noopener');
  };

  const handleVoid = async (doc: SupplierDocument) => {
    if (voidReason.trim().length < 3) {
      setMessage('Un motif d’annulation (3 caractères minimum) est requis.');
      return;
    }
    if (await voidSupplierDocument({ documentId: doc.id, reason: voidReason.trim() })) {
      setVoidingId(null);
      setVoidReason('');
    }
  };

  return (
    <div className="space-y-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-900/50">
      <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
        <Paperclip className="h-3.5 w-3.5" />
        Documents rattachés ({receiptDocuments.length})
      </div>

      {receiptDocuments.length === 0 ? (
        <p className="text-xs text-slate-500">Aucun document numérisé rattaché.</p>
      ) : (
        <ul className="divide-y divide-[var(--border-subtle)]">
          {receiptDocuments.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center gap-2 py-2 text-xs">
              <FileText className={`h-4 w-4 shrink-0 ${doc.voidedAt ? 'text-rose-500' : 'text-sky-600'}`} />
              <div className="min-w-0 flex-1">
                <div className={`truncate font-semibold ${doc.voidedAt ? 'text-slate-400 line-through' : 'text-slate-800 dark:text-slate-100'}`}>
                  {doc.fileName}
                </div>
                <div className="text-[11px] text-slate-500">
                  {TYPE_LABELS[doc.documentType]} · v{doc.version} · {formatSize(doc.sizeBytes)} · {formatDateTime(doc.createdAt)} · {doc.uploadedByName}
                  {doc.voidedAt ? ` · annulé : ${doc.voidReason}` : ''}
                </div>
              </div>
              <button onClick={() => handleDownload(doc)} className="erp-btn-secondary !px-2.5 !py-1.5" title="Télécharger">
                <Download className="h-3.5 w-3.5" />
              </button>
              {canVoid && !doc.voidedAt && (
                <button
                  onClick={() => setVoidingId(voidingId === doc.id ? null : doc.id)}
                  className="erp-btn-secondary !px-2.5 !py-1.5"
                  title="Annuler ce document"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {voidingId && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2 dark:border-rose-900 dark:bg-rose-950/30">
          <input
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            placeholder="Motif d’annulation (requis)"
            className="erp-input min-w-[200px] flex-1"
          />
          <button onClick={() => handleVoid(receiptDocuments.find((d) => d.id === voidingId)!)} className="erp-btn-primary">
            Confirmer l’annulation
          </button>
          <button onClick={() => setVoidingId(null)} className="erp-btn-secondary" aria-label="Fermer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {canUpload && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <select value={documentType} onChange={(e) => setDocumentType(e.target.value as SupplierDocumentType)} className="erp-input !w-auto" disabled={busy}>
            {(Object.keys(TYPE_LABELS) as SupplierDocumentType[]).map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type]}
              </option>
            ))}
          </select>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          <button onClick={() => fileInputRef.current?.click()} disabled={busy} className="erp-btn-secondary">
            <Upload className="h-4 w-4" />
            {busy ? 'Envoi…' : 'Numériser un document'}
          </button>
          <span className="text-[11px] text-slate-500">PDF, JPEG ou PNG — 15 Mo max, empreinte vérifiée par le serveur.</span>
        </div>
      )}

      {message && <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">{message}</p>}
    </div>
  );
}
