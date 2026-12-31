'use server';

import { revalidatePath } from 'next/cache';
import { requireActor } from '../auth/session';
import { buildSnapshot } from '../dal/snapshot';
import {
  MAX_SUPPLIER_DOCUMENT_BYTES,
  getSupplierDocumentDownloadUrl,
  requestSupplierDocumentUpload,
  sha256Hex,
  uploadSupplierDocumentBytes,
  type DocumentUploadRequest,
} from '../services/supplier-document.service';
import { toUserMessage } from '../services/result';
import type { ErpDatabaseState } from '@/lib/erp/types';

export type DocumentActionResponse<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Actions documentaires (Phase 5) : préparation d'upload signé et repli
 * relais. La confirmation après upload direct passe par la commande
 * CONFIRM_SUPPLIER_DOCUMENT (elle rafraîchit le snapshot) ; ces actions
 * ne font que préparer le transfert ou servir un fichier déjà vérifié.
 */

export async function requestDocumentUploadAction(
  input: unknown
): Promise<DocumentActionResponse<DocumentUploadRequest>> {
  let actor;
  try {
    actor = await requireActor();
  } catch {
    return { ok: false, error: 'Votre session a expiré. Reconnectez-vous.' };
  }
  try {
    const result = await requestSupplierDocumentUpload(actor, input);
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, data: result.data };
  } catch (error) {
    return { ok: false, error: toUserMessage(error) };
  }
}

/**
 * Repli relais : le fichier transite par le serveur (limites de corps de
 * requête de la plateforme applicables — réservé aux petits fichiers
 * quand l'upload signé n'est pas disponible).
 */
export async function uploadDocumentRelayAction(
  formData: FormData
): Promise<DocumentActionResponse<{ documentId: string; duplicate: boolean; state: ErpDatabaseState }>> {
  let actor;
  try {
    actor = await requireActor();
  } catch {
    return { ok: false, error: 'Votre session a expiré. Reconnectez-vous.' };
  }
  try {
    const file = formData.get('file');
    if (!(file instanceof File)) return { ok: false, error: 'Aucun fichier reçu.' };
    if (file.size === 0) return { ok: false, error: 'Le fichier est vide.' };
    if (file.size > MAX_SUPPLIER_DOCUMENT_BYTES) {
      return { ok: false, error: 'Fichier trop volumineux (15 Mo maximum).' };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const receiptId = String(formData.get('receiptId') ?? '');
    const invoiceId = String(formData.get('invoiceId') ?? '');
    const paymentId = String(formData.get('paymentId') ?? '');
    const meta = {
      ...(receiptId ? { receiptId } : {}),
      ...(invoiceId ? { invoiceId } : {}),
      ...(paymentId ? { paymentId } : {}),
      documentType: String(formData.get('documentType') ?? 'OTHER'),
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      sha256: sha256Hex(bytes),
      notes: String(formData.get('notes') ?? ''),
    };
    const result = await uploadSupplierDocumentBytes(actor, meta, bytes);
    if (!result.ok) return { ok: false, error: result.error };
    const state = await buildSnapshot(actor);
    revalidatePath('/', 'layout');
    return { ok: true, data: { ...result.data, state } };
  } catch (error) {
    return { ok: false, error: toUserMessage(error) };
  }
}

export async function getDocumentDownloadUrlAction(
  documentId: string
): Promise<DocumentActionResponse<{ url: string }>> {
  let actor;
  try {
    actor = await requireActor();
  } catch {
    return { ok: false, error: 'Votre session a expiré. Reconnectez-vous.' };
  }
  try {
    const result = await getSupplierDocumentDownloadUrl(actor, documentId);
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, data: result.data };
  } catch (error) {
    return { ok: false, error: toUserMessage(error) };
  }
}
