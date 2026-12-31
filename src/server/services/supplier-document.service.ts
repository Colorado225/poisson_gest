import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { supplierDocuments, supplierReceipts } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { recordAudit } from './audit.service';
import {
  SUPPLIER_DOCUMENTS_BUCKET,
  StorageNotConfiguredError,
  getDocumentStorage,
} from './document-storage';
import { fail, ok, type Result } from './result';

/**
 * Documents fournisseurs numérisés (Phase 5) : bordereaux de livraison et
 * pièces jointes rattachés à une réception fournisseur. Le fichier est
 * envoyé directement dans le bucket privé `supplier-documents` via une
 * URL signée (ou par relais pour les petits fichiers), puis le serveur
 * vérifie l'objet reçu : taille et SHA-256 recalculé doivent correspondre
 * à la déclaration du client avant toute écriture de métadonnées. Chaque
 * remplacement crée une nouvelle version chaînée — jamais d'écrasement.
 * L'annulation (OWNER seul, motif requis) conserve la preuve consultable.
 * Le vendeur n'a ni ces permissions ni ces documents dans son snapshot.
 */

export const MAX_SUPPLIER_DOCUMENT_BYTES = 15_000_000;

const ALLOWED_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;

const documentMetaSchema = z.object({
  receiptId: z.uuid('Réception invalide.'),
  documentType: z.enum(['DELIVERY_NOTE', 'INVOICE', 'PAYMENT_PROOF', 'OTHER']),
  fileName: z.string().trim().min(1, 'Nom de fichier requis.').max(200),
  mimeType: z.enum(ALLOWED_MIME_TYPES, { message: 'Format non accepté : PDF, JPEG ou PNG uniquement.' }),
  sizeBytes: z
    .number()
    .int()
    .min(1, 'Fichier vide.')
    .max(MAX_SUPPLIER_DOCUMENT_BYTES, 'Fichier trop volumineux (15 Mo maximum).'),
  sha256: z
    .string()
    .trim()
    .transform((value) => value.toLowerCase())
    .refine((value) => /^[0-9a-f]{64}$/.test(value), 'Empreinte SHA-256 invalide.'),
  notes: z.string().trim().max(500).default(''),
});

type DocumentMeta = z.infer<typeof documentMetaSchema>;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function magicMatches(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'application/pdf') {
    return bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-';
  }
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  return false;
}

function sanitizeFileNameForKey(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'document';
  return base.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'document';
}

function storageErrorMessage(error: unknown): string {
  if (error instanceof StorageNotConfiguredError) return error.message;
  return error instanceof Error ? error.message : 'Stockage documentaire indisponible.';
}

type ReceiptContext = {
  receiptId: string;
  supplierId: string;
  siteId: string;
  reference: string;
};

async function resolveReceiptContext(
  db: Database,
  actor: Actor,
  receiptId: string
): Promise<ReceiptContext> {
  const [receipt] = await db
    .select({
      id: supplierReceipts.id,
      supplierId: supplierReceipts.supplierId,
      siteId: supplierReceipts.siteId,
      reference: supplierReceipts.reference,
    })
    .from(supplierReceipts)
    .where(and(eq(supplierReceipts.id, receiptId), eq(supplierReceipts.organizationId, actor.organizationId)))
    .limit(1);
  if (!receipt) throw new BusinessRuleError('Réception introuvable dans votre organisation.');
  if (actor.role === 'CENTRAL_MANAGER' && receipt.siteId !== actor.siteId) {
    throw new BusinessRuleError('Cette réception ne concerne pas votre établissement.');
  }
  return { receiptId: receipt.id, supplierId: receipt.supplierId, siteId: receipt.siteId, reference: receipt.reference };
}

async function findActiveDuplicate(
  db: Database,
  actor: Actor,
  meta: DocumentMeta
): Promise<{ id: string; version: number } | null> {
  const [existing] = await db
    .select({ id: supplierDocuments.id, version: supplierDocuments.version })
    .from(supplierDocuments)
    .where(
      and(
        eq(supplierDocuments.organizationId, actor.organizationId),
        eq(supplierDocuments.supplierReceiptId, meta.receiptId),
        eq(supplierDocuments.sha256, meta.sha256),
        isNull(supplierDocuments.voidedAt)
      )
    )
    .limit(1);
  return existing ?? null;
}

function buildStorageKey(actor: Actor, meta: DocumentMeta): string {
  return `${actor.organizationId}/${meta.receiptId}/${randomUUID()}-${sanitizeFileNameForKey(meta.fileName)}`;
}

/**
 * Écrit la ligne de métadonnées (version chaînée) après vérification des
 * octets. La transaction recalcule `max(version)+1` sur le groupe
 * (réception, type) ; l'index unique partiel garantit l'absence de trou
 * en cas de concurrence (nouvelle tentative sur violation 23505).
 */
async function persistVerifiedDocument(
  actor: Actor,
  receipt: ReceiptContext,
  meta: DocumentMeta,
  storageKey: string
): Promise<string> {
  const db = await getDb();
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        const txDb = tx as unknown as Database;
        const [latest] = await txDb
          .select({ version: supplierDocuments.version })
          .from(supplierDocuments)
          .where(
            and(
              eq(supplierDocuments.organizationId, actor.organizationId),
              eq(supplierDocuments.supplierReceiptId, meta.receiptId),
              eq(supplierDocuments.documentType, meta.documentType)
            )
          )
          .orderBy(desc(supplierDocuments.version))
          .limit(1);
        const version = (latest?.version ?? 0) + 1;
        const [inserted] = await txDb
          .insert(supplierDocuments)
          .values({
            organizationId: actor.organizationId,
            supplierId: receipt.supplierId,
            supplierReceiptId: meta.receiptId,
            documentType: meta.documentType,
            fileName: meta.fileName,
            mimeType: meta.mimeType,
            storageBucket: SUPPLIER_DOCUMENTS_BUCKET,
            storageKey,
            sizeBytes: meta.sizeBytes,
            sha256: meta.sha256,
            version,
            notes: meta.notes,
            uploadedBy: actor.id,
            uploadedByName: actor.name,
          })
          .returning({ id: supplierDocuments.id });
        if (!inserted) throw new BusinessRuleError('Enregistrement du document impossible.');
        await recordAudit(
          {
            actor,
            action: 'SUPPLIER_DOCUMENT_REGISTERED',
            entityType: 'supplier_document',
            entityId: inserted.id,
            summary: `Document « ${meta.fileName} » (v${version}) rattaché à la réception ${receipt.reference}`,
            siteId: receipt.siteId,
            metadata: { receiptId: meta.receiptId, documentType: meta.documentType, sha256: meta.sha256, version },
          },
          txDb
        );
        return inserted.id;
      });
    } catch (error) {
      lastError = error;
      const pgCode = (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
      const message = error instanceof Error ? error.message : '';
      if (pgCode !== '23505' && !/unique/i.test(message)) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Enregistrement du document impossible.');
}

export type DocumentUploadRequest = {
  storageKey: string;
  bucket: string;
  signedUploadUrl: string | null;
  duplicateDocumentId: string | null;
};

/**
 * Prépare un envoi : vérifie les permissions et la déclaration, détecte un
 * doublon déjà enregistré (même empreinte sur la même réception), puis
 * génère la clé d'objet et — en production — l'URL signée d'upload direct.
 */
export async function requestSupplierDocumentUpload(
  actor: Actor,
  input: unknown
): Promise<Result<DocumentUploadRequest>> {
  try {
    assertPermission(actor, 'SUPPLIER_DOCUMENT_UPLOAD');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = documentMetaSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Document invalide.');
  const meta = parsed.data;

  try {
    const db = await getDb();
    await resolveReceiptContext(db, actor, meta.receiptId);
    const duplicate = await findActiveDuplicate(db, actor, meta);
    const storageKey = buildStorageKey(actor, meta);
    if (duplicate) {
      return ok({ storageKey, bucket: SUPPLIER_DOCUMENTS_BUCKET, signedUploadUrl: null, duplicateDocumentId: duplicate.id });
    }
    let signedUploadUrl: string | null = null;
    try {
      signedUploadUrl = await getDocumentStorage().createSignedUploadUrl(storageKey);
    } catch (error) {
      return fail(storageErrorMessage(error));
    }
    return ok({ storageKey, bucket: SUPPLIER_DOCUMENTS_BUCKET, signedUploadUrl, duplicateDocumentId: null });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail(storageErrorMessage(error));
  }
}

const confirmSchema = documentMetaSchema.extend({
  storageKey: z.string().trim().min(8).max(400),
});

/**
 * Confirme un envoi direct : le serveur relit l'objet dans le stockage,
 * vérifie taille, signature de format et SHA-256 recalculé ; seul un
 * objet strictement conforme devient un document enregistré. Toute
 * divergence supprime l'objet déposé et ne crée aucune ligne.
 */
export async function confirmSupplierDocument(
  actor: Actor,
  input: unknown
): Promise<Result<{ documentId: string; duplicate: boolean }>> {
  try {
    assertPermission(actor, 'SUPPLIER_DOCUMENT_UPLOAD');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Confirmation invalide.');
  const { storageKey, ...meta } = parsed.data;
  if (!storageKey.startsWith(`${actor.organizationId}/`)) {
    return fail('Clé de stockage étrangère à votre organisation.');
  }

  try {
    const storage = getDocumentStorage();
    const db = await getDb();
    const receipt = await resolveReceiptContext(db, actor, meta.receiptId);
    const duplicate = await findActiveDuplicate(db, actor, meta);
    if (duplicate) return ok({ documentId: duplicate.id, duplicate: true });

    const bytes = await storage.get(storageKey);
    if (!bytes) return fail('Le fichier n’a pas été reçu par le stockage. Réessayez l’envoi.');
    if (bytes.length !== meta.sizeBytes) {
      await storage.remove(storageKey).catch(() => undefined);
      return fail('La taille du fichier reçu ne correspond pas à la taille déclarée. Envoi rejeté.');
    }
    if (!magicMatches(bytes, meta.mimeType)) {
      await storage.remove(storageKey).catch(() => undefined);
      return fail('Le contenu du fichier ne correspond pas au format annoncé (PDF, JPEG ou PNG).');
    }
    if (sha256Hex(bytes) !== meta.sha256) {
      await storage.remove(storageKey).catch(() => undefined);
      return fail('L’empreinte du fichier reçu ne correspond pas à l’empreinte déclarée. Envoi rejeté.');
    }
    const documentId = await persistVerifiedDocument(actor, receipt, meta, storageKey);
    return ok({ documentId, duplicate: false });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail(storageErrorMessage(error));
  }
}

/**
 * Envoi par relais serveur (petits fichiers, environnements sans URL
 * signée) : les octets transitent par le serveur, sont vérifiés puis
 * stockés avant l'enregistrement des métadonnées.
 */
export async function uploadSupplierDocumentBytes(
  actor: Actor,
  input: unknown,
  bytes: Uint8Array
): Promise<Result<{ documentId: string; duplicate: boolean }>> {
  try {
    assertPermission(actor, 'SUPPLIER_DOCUMENT_UPLOAD');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = documentMetaSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Document invalide.');
  const meta = parsed.data;
  if (bytes.length !== meta.sizeBytes) return fail('La taille du fichier ne correspond pas à la taille déclarée.');
  if (!magicMatches(bytes, meta.mimeType)) {
    return fail('Le contenu du fichier ne correspond pas au format annoncé (PDF, JPEG ou PNG).');
  }
  if (sha256Hex(bytes) !== meta.sha256) {
    return fail('L’empreinte du fichier ne correspond pas à l’empreinte déclarée. Envoi rejeté.');
  }

  try {
    const db = await getDb();
    const receipt = await resolveReceiptContext(db, actor, meta.receiptId);
    const duplicate = await findActiveDuplicate(db, actor, meta);
    if (duplicate) return ok({ documentId: duplicate.id, duplicate: true });
    const storageKey = buildStorageKey(actor, meta);
    await getDocumentStorage().put(storageKey, bytes, meta.mimeType);
    const documentId = await persistVerifiedDocument(actor, receipt, meta, storageKey);
    return ok({ documentId, duplicate: false });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail(storageErrorMessage(error));
  }
}

const voidSchema = z.object({
  documentId: z.uuid('Document invalide.'),
  reason: z.string().trim().min(3, 'Un motif d’annulation est requis.').max(400),
});

/** Annule un document (propriétaire seul, motif requis) sans le détruire. */
export async function voidSupplierDocument(
  actor: Actor,
  input: unknown
): Promise<Result<{ documentId: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_DOCUMENT_VOID');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = voidSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Annulation invalide.');

  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const txDb = tx as unknown as Database;
      const [doc] = await txDb
        .select()
        .from(supplierDocuments)
        .where(and(eq(supplierDocuments.id, parsed.data.documentId), eq(supplierDocuments.organizationId, actor.organizationId)))
        .limit(1);
      if (!doc) throw new BusinessRuleError('Document introuvable dans votre organisation.');
      if (doc.voidedAt) return ok({ documentId: doc.id });
      await txDb
        .update(supplierDocuments)
        .set({ voidedAt: sql`now()`, voidedBy: actor.id, voidReason: parsed.data.reason })
        .where(eq(supplierDocuments.id, doc.id));
      await recordAudit(
        {
          actor,
          action: 'SUPPLIER_DOCUMENT_VOIDED',
          entityType: 'supplier_document',
          entityId: doc.id,
          summary: `Document « ${doc.fileName} » annulé : ${parsed.data.reason}`,
          metadata: { receiptId: doc.supplierReceiptId, reason: parsed.data.reason },
        },
        txDb
      );
      return ok({ documentId: doc.id });
    });
  } catch (error) {
    if (error instanceof BusinessRuleError) return fail(error.message);
    return fail('Annulation impossible pour le moment.');
  }
}

/**
 * URL signée de téléchargement (5 minutes). Un document annulé ne peut
 * être consulté que par le propriétaire (preuve conservée, barrée).
 */
export async function getSupplierDocumentDownloadUrl(
  actor: Actor,
  documentId: string
): Promise<Result<{ url: string }>> {
  try {
    assertPermission(actor, 'SUPPLIER_DOCUMENT_READ');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsedId = z.uuid().safeParse(documentId);
  if (!parsedId.success) return fail('Document invalide.');

  try {
    const db = await getDb();
    const [doc] = await db
      .select()
      .from(supplierDocuments)
      .where(and(eq(supplierDocuments.id, documentId), eq(supplierDocuments.organizationId, actor.organizationId)))
      .limit(1);
    if (!doc) return fail('Document introuvable dans votre organisation.');
    if (doc.voidedAt && actor.role !== 'OWNER') {
      return fail('Ce document a été annulé ; seul le propriétaire peut le consulter.');
    }
    if (actor.role === 'CENTRAL_MANAGER' && doc.supplierReceiptId) {
      const [receipt] = await db
        .select({ siteId: supplierReceipts.siteId })
        .from(supplierReceipts)
        .where(eq(supplierReceipts.id, doc.supplierReceiptId))
        .limit(1);
      if (receipt && receipt.siteId !== actor.siteId) {
        return fail('Ce document ne concerne pas votre établissement.');
      }
    }
    const url = await getDocumentStorage().createSignedDownloadUrl(doc.storageKey, 300);
    if (!url) return fail('Téléchargement non disponible pour le moment.');
    return ok({ url });
  } catch (error) {
    return fail(storageErrorMessage(error));
  }
}
