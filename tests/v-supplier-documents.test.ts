// Fixtures : 12 001 g pesés par carton synthétique ; jamais déduits du format nominal.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { and, count, eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import {
  confirmSupplierDocument,
  getSupplierDocumentDownloadUrl,
  requestSupplierDocumentUpload,
  sha256Hex,
  uploadSupplierDocumentBytes,
  voidSupplierDocument,
} from '@/server/services/supplier-document.service';
import {
  MemoryDocumentStorage,
  setDocumentStorageOverrideForTests,
} from '@/server/services/document-storage';
import { generateSupplierReceiptPdf } from '@/server/services/supplier-receipt-pdf.service';
import { createSupplier, recordSupplierReceipt, validateSupplierReceipt } from '@/server/services/supplier-receipt.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { supplierDocuments } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';
import type { Actor } from '@/server/policies/permissions';

let ctx: TestContext;
let memoryStorage: MemoryDocumentStorage;
let supplierId = '';
let pendingReceiptId = '';
let validatedReceiptId = '';
let validatedReference = '';

function pdfBytes(marker: string): Uint8Array {
  return new Uint8Array(Buffer.from(`%PDF-1.7\n% bordereau ${marker}\n%%EOF`, 'latin1'));
}

function jpegBytes(marker: string): Uint8Array {
  return new Uint8Array(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from(marker, 'latin1'), 0xff, 0xd9]));
}

function otherOrgOwner(): Actor {
  return { ...ctx.owner, id: randomUUID(), organizationId: randomUUID() };
}

function docsForReceipt(receiptId: string) {
  return ctx.db.select().from(supplierDocuments).where(eq(supplierDocuments.supplierReceiptId, receiptId));
}

let firstDocumentId = '';

beforeAll(async () => {
  ctx = await bootstrap();
  memoryStorage = new MemoryDocumentStorage();
  setDocumentStorageOverrideForTests(memoryStorage);

  const variant = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-V',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!variant.ok) throw new Error(variant.error);

  const supplier = await createSupplier(ctx.owner, { name: `Fournisseur V ${uniqKey()}`, origin: 'Abidjan' });
  if (!supplier.ok) throw new Error(supplier.error);
  supplierId = supplier.data.supplierId;

  const pending = await recordSupplierReceipt(ctx.central, {
    supplierId,
    siteId: ctx.sites.central,
    idempotencyKey: uniqKey('rec-v-pending'),
    lines: [{ packagingVariantId: variant.data.variantId, qtyCartons: 5, cartonWeightsGrams: Array(5).fill(12001), unitCostFcfa: 18_000 }],
  });
  if (!pending.ok) throw new Error(pending.error);
  pendingReceiptId = pending.data.receiptId;

  const validated = await recordSupplierReceipt(ctx.central, {
    supplierId,
    siteId: ctx.sites.central,
    idempotencyKey: uniqKey('rec-v-validated'),
    lines: [{ packagingVariantId: variant.data.variantId, qtyCartons: 3, cartonWeightsGrams: Array(3).fill(12001), unitCostFcfa: 19_000 }],
  });
  if (!validated.ok) throw new Error(validated.error);
  validatedReceiptId = validated.data.receiptId;
  validatedReference = validated.data.reference;
  const validation = await validateSupplierReceipt(ctx.owner, { receiptId: validatedReceiptId, decision: 'VALIDATE', confirmMeasuredWeights: true });
  if (!validation.ok) throw new Error(validation.error);
});

afterAll(async () => {
  setDocumentStorageOverrideForTests(null);
  await ctx.close();
});

describe('Phase 5 — documents fournisseurs numérisés', () => {
  it('V1 : le central joint un bordereau PDF à une réception en attente (relais serveur, empreinte vérifiée)', async () => {
    const bytes = pdfBytes('bordereau-1');
    const result = await uploadSupplierDocumentBytes(
      ctx.central,
      {
        receiptId: pendingReceiptId,
        documentType: 'DELIVERY_NOTE',
        fileName: 'bordereau-1.pdf',
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        sha256: sha256Hex(bytes),
      },
      bytes
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.duplicate).toBe(false);
    firstDocumentId = result.data.documentId;

    const rows = await docsForReceipt(pendingReceiptId);
    expect(rows).toHaveLength(1);
    const firstRow = rows[0];
    expect(firstRow).toBeDefined();
    if (!firstRow) return;
    expect(firstRow.version).toBe(1);
    expect(firstRow.supplierId).toBe(supplierId);
    expect(firstRow.sha256).toBe(sha256Hex(bytes));
    expect(firstRow.fileName).toBe('bordereau-1.pdf');
    expect(memoryStorage.has(firstRow.storageKey)).toBe(true);
    const stored = await memoryStorage.get(firstRow.storageKey);
    expect(stored && sha256Hex(stored)).toBe(sha256Hex(bytes));
  });

  it('V2 : un remplacement du même type crée la version 2 sans écraser la v1', async () => {
    const bytes = pdfBytes('bordereau-2-remplace');
    const result = await uploadSupplierDocumentBytes(
      ctx.owner,
      {
        receiptId: pendingReceiptId,
        documentType: 'DELIVERY_NOTE',
        fileName: 'bordereau-2.pdf',
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        sha256: sha256Hex(bytes),
      },
      bytes
    );
    expect(result.ok).toBe(true);
    const rows = await docsForReceipt(pendingReceiptId);
    const versions = rows.map((r) => r.version).sort();
    expect(versions).toEqual([1, 2]);
  });

  it('V3 : réenregistrer le même fichier (même empreinte) est idempotent', async () => {
    const bytes = pdfBytes('bordereau-1');
    const result = await uploadSupplierDocumentBytes(
      ctx.central,
      {
        receiptId: pendingReceiptId,
        documentType: 'DELIVERY_NOTE',
        fileName: 'bordereau-1-copie.pdf',
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        sha256: sha256Hex(bytes),
      },
      bytes
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.duplicate).toBe(true);
      expect(result.data.documentId).toBe(firstDocumentId);
    }
    expect(await docsForReceipt(pendingReceiptId)).toHaveLength(2);
  });

  it('V4 : empreinte déclarée différente des octets reçus → rejet, aucune ligne', async () => {
    const bytes = pdfBytes('fraude');
    const result = await uploadSupplierDocumentBytes(
      ctx.central,
      {
        receiptId: pendingReceiptId,
        documentType: 'OTHER',
        fileName: 'fraude.pdf',
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        sha256: sha256Hex(pdfBytes('autre-contenu')),
      },
      bytes
    );
    expect(result.ok).toBe(false);
    const rows = await docsForReceipt(pendingReceiptId);
    expect(rows.filter((r) => r.documentType === 'OTHER')).toHaveLength(0);
  });

  it('V5 : format refusé et contenu incohérent avec le type annoncé → rejet', async () => {
    const html = new Uint8Array(Buffer.from('<html>piege</html>', 'latin1'));
    const badMime = await uploadSupplierDocumentBytes(
      ctx.central,
      {
        receiptId: pendingReceiptId,
        documentType: 'OTHER',
        fileName: 'piege.html',
        mimeType: 'text/html',
        sizeBytes: html.length,
        sha256: sha256Hex(html),
      },
      html
    );
    expect(badMime.ok).toBe(false);

    const jpeg = jpegBytes('photo');
    const wrongMagic = await uploadSupplierDocumentBytes(
      ctx.central,
      {
        receiptId: pendingReceiptId,
        documentType: 'OTHER',
        fileName: 'photo.pdf',
        mimeType: 'application/pdf',
        sizeBytes: jpeg.length,
        sha256: sha256Hex(jpeg),
      },
      jpeg
    );
    expect(wrongMagic.ok).toBe(false);
  });

  it('V6 : taille supérieure à 15 Mo refusée à la déclaration', async () => {
    const result = await requestSupplierDocumentUpload(ctx.central, {
      receiptId: pendingReceiptId,
      documentType: 'OTHER',
      fileName: 'gros.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 15_000_001,
      sha256: 'a'.repeat(64),
    });
    expect(result.ok).toBe(false);
  });

  it('V7 : flux upload signé + confirmation — les octets déposés sont revérifiés par le serveur', async () => {
    const bytes = jpegBytes('photo-bordereau');
    const meta = {
      receiptId: validatedReceiptId,
      documentType: 'OTHER',
      fileName: 'photo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
    };
    const prepared = await requestSupplierDocumentUpload(ctx.central, meta);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.data.signedUploadUrl).toBeNull(); // stockage mémoire en test : relais
    await memoryStorage.put(prepared.data.storageKey, bytes, 'image/jpeg');

    const confirmed = await confirmSupplierDocument(ctx.central, { ...meta, storageKey: prepared.data.storageKey });
    expect(confirmed.ok).toBe(true);
    const rows = await docsForReceipt(validatedReceiptId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.documentType).toBe('OTHER');
  });

  it('V8 : confirmation avec une clé d’une autre organisation → rejet', async () => {
    const bytes = pdfBytes('etranger');
    const meta = {
      receiptId: pendingReceiptId,
      documentType: 'OTHER',
      fileName: 'etranger.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
    };
    const result = await confirmSupplierDocument(ctx.central, {
      ...meta,
      storageKey: `${randomUUID()}/${pendingReceiptId}/x.pdf`,
    });
    expect(result.ok).toBe(false);
  });

  it('V9 : le vendeur ne peut ni joindre, ni préparer, ni télécharger de document', async () => {
    const bytes = pdfBytes('vendeur');
    const meta = {
      receiptId: pendingReceiptId,
      documentType: 'OTHER',
      fileName: 'vendeur.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
    };
    expect((await uploadSupplierDocumentBytes(ctx.sellerA, meta, bytes)).ok).toBe(false);
    expect((await requestSupplierDocumentUpload(ctx.sellerA, meta)).ok).toBe(false);
    expect((await confirmSupplierDocument(ctx.sellerA, { ...meta, storageKey: `${ctx.organizationId}/x/y.pdf` })).ok).toBe(false);
    expect((await getSupplierDocumentDownloadUrl(ctx.sellerA, firstDocumentId)).ok).toBe(false);
  });

  it('V10 : une autre organisation ne voit ni ne joint rien à la réception', async () => {
    const stranger = otherOrgOwner();
    const bytes = pdfBytes('autre-org');
    const meta = {
      receiptId: pendingReceiptId,
      documentType: 'OTHER',
      fileName: 'autre.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
    };
    expect((await uploadSupplierDocumentBytes(stranger, meta, bytes)).ok).toBe(false);
    expect((await getSupplierDocumentDownloadUrl(stranger, firstDocumentId)).ok).toBe(false);
    expect((await generateSupplierReceiptPdf(stranger, pendingReceiptId)).ok).toBe(false);
  });

  it('V11 : annulation — central refusé, motif requis, propriétaire seul ; preuve conservée', async () => {
    expect((await voidSupplierDocument(ctx.central, { documentId: firstDocumentId, reason: 'erreur de scan' })).ok).toBe(false);
    expect((await voidSupplierDocument(ctx.owner, { documentId: firstDocumentId, reason: 'x' })).ok).toBe(false);

    const voided = await voidSupplierDocument(ctx.owner, { documentId: firstDocumentId, reason: 'Mauvais bordereau, remplacé par la v2' });
    expect(voided.ok).toBe(true);

    const rows = await docsForReceipt(pendingReceiptId);
    const target = rows.find((r) => r.id === firstDocumentId);
    expect(target?.voidedAt).not.toBeNull();
    expect(target?.voidReason).toContain('remplacé');

    // Le central ne télécharge plus un document annulé ; le propriétaire si.
    expect((await getSupplierDocumentDownloadUrl(ctx.central, firstDocumentId)).ok).toBe(false);
    const ownerView = await getSupplierDocumentDownloadUrl(ctx.owner, firstDocumentId);
    expect(ownerView.ok).toBe(true);
  });

  it('V12 : téléchargement central autorisé pour un document actif de son entrepôt', async () => {
    const rows = await docsForReceipt(pendingReceiptId);
    const active = rows.find((r) => !r.voidedAt);
    expect(active).toBeDefined();
    const result = await getSupplierDocumentDownloadUrl(ctx.central, active!.id);
    expect(result.ok).toBe(true);
  });

  it('V13 : le bon de réception PDF est généré, signé des métadonnées, réservé OWNER/central', async () => {
    const byCentral = await generateSupplierReceiptPdf(ctx.central, validatedReceiptId);
    expect(byCentral.ok).toBe(true);
    if (!byCentral.ok) return;
    const header = Buffer.from(byCentral.data.bytes.subarray(0, 5)).toString('latin1');
    expect(header).toBe('%PDF-');
    const loaded = await PDFDocument.load(byCentral.data.bytes);
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(loaded.getTitle()).toContain(validatedReference);

    expect((await generateSupplierReceiptPdf(ctx.sellerA, validatedReceiptId)).ok).toBe(false);
    expect((await generateSupplierReceiptPdf(ctx.central, randomUUID())).ok).toBe(false);
  });

  it('V14 : snapshot — le vendeur ne reçoit aucun document ; central et propriétaire les voient', async () => {
    const sellerSnap = await buildSnapshot(ctx.sellerA);
    expect(sellerSnap.supplierDocuments).toEqual([]);
    expect(sellerSnap.supplierReceipts).toEqual([]);

    const centralSnap = await buildSnapshot(ctx.central);
    expect(centralSnap.supplierDocuments.length).toBeGreaterThanOrEqual(3);
    expect(centralSnap.supplierDocuments.some((d) => d.id === firstDocumentId && d.voidedAt !== null)).toBe(true);
    // Aucune clé de stockage ne transite vers le client.
    for (const doc of centralSnap.supplierDocuments) {
      expect('storageKey' in doc).toBe(false);
    }

    const ownerSnap = await buildSnapshot(ctx.owner);
    expect(ownerSnap.supplierDocuments.length).toBe(centralSnap.supplierDocuments.length);

    const [total] = await ctx.db.select({ value: count() }).from(supplierDocuments);
    expect(total?.value).toBe(centralSnap.supplierDocuments.length);
  });

  it('V15 : rattachement exclusif — la base refuse un document sans réception ni facture ni paiement', async () => {
    await expect(
      ctx.db.insert(supplierDocuments).values({
        organizationId: ctx.organizationId,
        supplierId,
        documentType: 'OTHER',
        fileName: 'orphelin.pdf',
        mimeType: 'application/pdf',
        storageKey: `${ctx.organizationId}/orphelin.pdf`,
        sizeBytes: 10,
        sha256: 'b'.repeat(64),
      })
    ).rejects.toThrow();
    // et la ligne orpheline n'existe pas
    const rows = await ctx.db
      .select()
      .from(supplierDocuments)
      .where(and(eq(supplierDocuments.organizationId, ctx.organizationId), eq(supplierDocuments.fileName, 'orphelin.pdf')));
    expect(rows).toHaveLength(0);
  });
});
