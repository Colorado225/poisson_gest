// Fixtures : 12 001 g pesés par carton synthétique ; jamais déduits du format nominal.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import {
  cancelSupplierInvoice,
  createSupplierInvoice,
  validateSupplierInvoice,
} from '@/server/services/supplier-invoice.service';
import { getSupplierBalance } from '@/server/services/supplier-account.service';
import { createSupplier, recordSupplierReceipt, validateSupplierReceipt } from '@/server/services/supplier-receipt.service';
import {
  getSupplierDocumentDownloadUrl,
  sha256Hex,
  uploadSupplierDocumentBytes,
} from '@/server/services/supplier-document.service';
import { MemoryDocumentStorage, setDocumentStorageOverrideForTests } from '@/server/services/document-storage';
import { buildSnapshot } from '@/server/dal/snapshot';
import { supplierAccountEntries, supplierDocuments, supplierInvoiceLines, supplierInvoices } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let memoryStorage: MemoryDocumentStorage;
let supplierA = '';
let supplierB = '';
let validatedReceiptId = '';
let pendingReceiptId = '';
let otherSupplierReceiptId = '';
let draftInvoiceId = '';
let validatedInvoiceId = '';

function invoiceEntries() {
  return ctx.db.select().from(supplierAccountEntries).where(eq(supplierAccountEntries.entryType, 'INVOICE'));
}

async function makeReceipt(supplierId: string, validate: boolean, cartons = 5, unitCost = 18_000) {
  const variantId = (globalThis as { __vId?: string }).__vId as string;
  const created = await recordSupplierReceipt(ctx.central, {
    supplierId,
    siteId: ctx.sites.central,
    idempotencyKey: uniqKey('rec-w'),
    lines: [{ packagingVariantId: variantId, qtyCartons: cartons, cartonWeightsGrams: Array(cartons).fill(12001), unitCostFcfa: unitCost }],
  });
  if (!created.ok) throw new Error(created.error);
  if (validate) {
    const validated = await validateSupplierReceipt(ctx.owner, { receiptId: created.data.receiptId, decision: 'VALIDATE', confirmMeasuredWeights: true });
    if (!validated.ok) throw new Error(validated.error);
  }
  return created.data.receiptId;
}

beforeAll(async () => {
  ctx = await bootstrap();
  memoryStorage = new MemoryDocumentStorage();
  setDocumentStorageOverrideForTests(memoryStorage);

  const variant = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-W',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!variant.ok) throw new Error(variant.error);
  (globalThis as { __vId?: string }).__vId = variant.data.variantId;

  const supA = await createSupplier(ctx.owner, { name: `Fournisseur W-A ${uniqKey()}` });
  if (!supA.ok) throw new Error(supA.error);
  supplierA = supA.data.supplierId;
  const supB = await createSupplier(ctx.owner, { name: `Fournisseur W-B ${uniqKey()}` });
  if (!supB.ok) throw new Error(supB.error);
  supplierB = supB.data.supplierId;

  validatedReceiptId = await makeReceipt(supplierA, true);
  pendingReceiptId = await makeReceipt(supplierA, false);
  otherSupplierReceiptId = await makeReceipt(supplierB, true);
});

afterAll(async () => {
  setDocumentStorageOverrideForTests(null);
  await ctx.close();
});

describe('Phase 6 — factures fournisseurs', () => {
  it('W1 : création en brouillon, totaux recalculés serveur (lignes + taxe)', async () => {
    const created = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierA,
      reference: 'FAC-W-001',
      invoiceDate: new Date().toISOString(),
      taxFcfa: 5_000,
      lines: [
        { description: 'Tilapia carton 12 kg', qty: 5, unitPriceFcfa: 18_000 },
        { description: 'Frais de dossier', qty: 1, unitPriceFcfa: 2_000 },
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    draftInvoiceId = created.data.invoiceId;

    const [invoice] = await ctx.db.select().from(supplierInvoices).where(eq(supplierInvoices.id, draftInvoiceId));
    expect(invoice?.status).toBe('DRAFT');
    expect(invoice?.netFcfa).toBe(92_000);
    expect(invoice?.taxFcfa).toBe(5_000);
    expect(invoice?.totalFcfa).toBe(97_000);

    const lines = await ctx.db.select().from(supplierInvoiceLines).where(eq(supplierInvoiceLines.invoiceId, draftInvoiceId));
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => l.lineTotalFcfa).sort((a, b) => a - b)).toEqual([2_000, 90_000]);
    // Aucune dette tant que non validée
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(0);
  });

  it('W2 : référence en double chez le même fournisseur rejetée ; acceptée chez un autre', async () => {
    const duplicate = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierA,
      reference: 'fac-w-001',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'Doublon', qty: 1, unitPriceFcfa: 100 }],
    });
    expect(duplicate.ok).toBe(false);

    const otherSupplier = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierB,
      reference: 'FAC-W-001',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'Tilapia', qty: 1, unitPriceFcfa: 100 }],
    });
    expect(otherSupplier.ok).toBe(true);
  });

  it('W3 : seul le propriétaire gère les factures (central et vendeur refusés)', async () => {
    const input = {
      supplierId: supplierA,
      reference: 'FAC-W-INTERDITE',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'X', qty: 1, unitPriceFcfa: 1 }],
    };
    expect((await createSupplierInvoice(ctx.central, input)).ok).toBe(false);
    expect((await createSupplierInvoice(ctx.sellerA, input)).ok).toBe(false);
    expect((await validateSupplierInvoice(ctx.central, { invoiceId: draftInvoiceId })).ok).toBe(false);
    expect((await cancelSupplierInvoice(ctx.sellerA, { invoiceId: draftInvoiceId, reason: 'test refus' })).ok).toBe(false);
  });

  it('W4 : ventilation sur réception validée du même fournisseur — plafond = total déclaré', async () => {
    const ok = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierA,
      reference: 'FAC-W-002',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'Tilapia carton 12 kg', qty: 5, unitPriceFcfa: 18_000 }],
      allocations: [{ receiptId: validatedReceiptId, amountFcfa: 90_000 }],
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) validatedInvoiceId = ok.data.invoiceId;

    // Réception encore en attente → refus
    const pending = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierA,
      reference: 'FAC-W-003',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'X', qty: 1, unitPriceFcfa: 10_000 }],
      allocations: [{ receiptId: pendingReceiptId, amountFcfa: 10_000 }],
    });
    expect(pending.ok).toBe(false);

    // Réception d'un autre fournisseur → refus
    const wrongSupplier = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierA,
      reference: 'FAC-W-004',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'X', qty: 1, unitPriceFcfa: 10_000 }],
      allocations: [{ receiptId: otherSupplierReceiptId, amountFcfa: 10_000 }],
    });
    expect(wrongSupplier.ok).toBe(false);

    // Dépassement du restant non facturé de la réception (déjà 90 000 ventilés) → refus
    const overCap = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierA,
      reference: 'FAC-W-005',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'X', qty: 1, unitPriceFcfa: 100_000 }],
      allocations: [{ receiptId: validatedReceiptId, amountFcfa: 1_000 }],
    });
    expect(overCap.ok).toBe(false);

    // Ventilation supérieure au total de la facture → refus
    const overInvoice = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierB,
      reference: 'FAC-W-006',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'X', qty: 1, unitPriceFcfa: 5_000 }],
      allocations: [{ receiptId: otherSupplierReceiptId, amountFcfa: 9_000 }],
    });
    expect(overInvoice.ok).toBe(false);
  });

  it('W5 : validation → dette au journal ; revalidation idempotente', async () => {
    const validated = await validateSupplierInvoice(ctx.owner, { invoiceId: validatedInvoiceId });
    expect(validated.ok).toBe(true);
    if (validated.ok) expect(validated.data.alreadyValidated).toBe(false);

    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(90_000);
    const entries = await invoiceEntries();
    expect(entries.filter((e) => e.invoiceId === validatedInvoiceId)).toHaveLength(1);
    expect(entries.find((e) => e.invoiceId === validatedInvoiceId)?.amountFcfa).toBe(90_000);

    const again = await validateSupplierInvoice(ctx.owner, { invoiceId: validatedInvoiceId });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.data.alreadyValidated).toBe(true);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(90_000);
  });

  it('W6 : annulations — brouillon sans effet, validée avec écriture inverse, motif requis', async () => {
    expect((await cancelSupplierInvoice(ctx.owner, { invoiceId: draftInvoiceId, reason: 'x' })).ok).toBe(false);

    const draftCancelled = await cancelSupplierInvoice(ctx.owner, { invoiceId: draftInvoiceId, reason: 'Saisie en double' });
    expect(draftCancelled.ok).toBe(true);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(90_000);

    const cancelled = await cancelSupplierInvoice(ctx.owner, { invoiceId: validatedInvoiceId, reason: 'Facture erronée du fournisseur' });
    expect(cancelled.ok).toBe(true);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(0);

    // Idempotent
    expect((await cancelSupplierInvoice(ctx.owner, { invoiceId: validatedInvoiceId, reason: 'Encore une fois' })).ok).toBe(true);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(0);

    // Une facture annulée ne peut plus être validée
    expect((await validateSupplierInvoice(ctx.owner, { invoiceId: validatedInvoiceId })).ok).toBe(false);
  });

  it('W7 : facture à total nul validée → PAID sans écriture de journal', async () => {
    const created = await createSupplierInvoice(ctx.owner, {
      supplierId: supplierB,
      reference: 'FAC-W-NULLE',
      invoiceDate: new Date().toISOString(),
      lines: [{ description: 'Échantillon offert', qty: 1, unitPriceFcfa: 0 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect((await validateSupplierInvoice(ctx.owner, { invoiceId: created.data.invoiceId })).ok).toBe(true);
    const [invoice] = await ctx.db.select().from(supplierInvoices).where(eq(supplierInvoices.id, created.data.invoiceId));
    expect(invoice?.status).toBe('PAID');
    const entries = await invoiceEntries();
    expect(entries.filter((e) => e.invoiceId === created.data.invoiceId)).toHaveLength(0);
  });

  it('W8 : document rattaché à une facture — propriétaire seul, versions chaînées sur le lien facture', async () => {
    const bytes = new Uint8Array(Buffer.from('%PDF-1.7\nfacture scan\n%%EOF', 'latin1'));
    const meta = {
      invoiceId: validatedInvoiceId,
      documentType: 'INVOICE' as const,
      fileName: 'facture-scan.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes),
    };
    expect((await uploadSupplierDocumentBytes(ctx.central, meta, bytes)).ok).toBe(false);

    const uploaded = await uploadSupplierDocumentBytes(ctx.owner, meta, bytes);
    expect(uploaded.ok).toBe(true);
    if (!uploaded.ok) return;

    const rows = await ctx.db.select().from(supplierDocuments).where(eq(supplierDocuments.invoiceId, validatedInvoiceId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.version).toBe(1);
    expect(rows[0]?.supplierId).toBe(supplierA);

    // Téléchargement : central refusé (domaine propriétaire), propriétaire OK
    expect((await getSupplierDocumentDownloadUrl(ctx.central, rows[0]!.id)).ok).toBe(false);
    expect((await getSupplierDocumentDownloadUrl(ctx.owner, rows[0]!.id)).ok).toBe(true);

    // Lien mixte invalide (réception + facture) → refusé par le schéma
    const mixed = await uploadSupplierDocumentBytes(
      ctx.owner,
      { ...meta, receiptId: validatedReceiptId },
      bytes
    );
    expect(mixed.ok).toBe(false);
  });

  it('W9 : contraintes base — total de ligne et total de facture recalculés ne peuvent pas diverger', async () => {
    await expect(
      ctx.db.insert(supplierInvoiceLines).values({
        invoiceId: validatedInvoiceId,
        description: 'Ligne incohérente',
        qty: 2,
        unitPriceFcfa: 100,
        lineTotalFcfa: 999,
      })
    ).rejects.toThrow();

    await expect(
      ctx.db.insert(supplierInvoices).values({
        organizationId: ctx.organizationId,
        supplierId: supplierA,
        reference: 'FAC-W-FORCÉE',
        invoiceDate: new Date(),
        netFcfa: 100,
        taxFcfa: 0,
        totalFcfa: 500,
      })
    ).rejects.toThrow();
  });

  it('W10 : snapshot — factures et journal réservés au propriétaire', async () => {
    const ownerSnap = await buildSnapshot(ctx.owner);
    expect(ownerSnap.supplierInvoices.length).toBeGreaterThanOrEqual(3);
    expect(ownerSnap.supplierInvoices.some((inv) => inv.id === validatedInvoiceId && inv.status === 'CANCELLED')).toBe(true);
    expect(ownerSnap.supplierAccountEntries.length).toBeGreaterThanOrEqual(2);
    expect(ownerSnap.supplierBalances.some((b) => b.supplierId === supplierA && b.balanceFcfa === 0)).toBe(true);
    // Le document de facture n'est pas exposé au central
    const centralSnap = await buildSnapshot(ctx.central);
    expect(centralSnap.supplierInvoices).toEqual([]);
    expect(centralSnap.supplierPayments).toEqual([]);
    expect(centralSnap.supplierAccountEntries).toEqual([]);
    expect(centralSnap.supplierBalances).toEqual([]);
    expect(centralSnap.supplierDocuments.some((d) => d.invoiceId !== null)).toBe(false);

    const sellerSnap = await buildSnapshot(ctx.sellerA);
    expect(sellerSnap.supplierInvoices).toEqual([]);
    expect(sellerSnap.supplierDocuments).toEqual([]);

    const strangerInvoice = ownerSnap.supplierInvoices.find((inv) => inv.id === randomUUID());
    expect(strangerInvoice).toBeUndefined();
  });
});
