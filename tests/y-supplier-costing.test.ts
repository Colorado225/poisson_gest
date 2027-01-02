// Fixtures : 12 001 g pesés par carton synthétique ; jamais déduits du format nominal.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { createSupplier, recordSupplierReceipt, validateSupplierReceipt } from '@/server/services/supplier-receipt.service';
import {
  addReceiptCostComponent,
  allocateReceiptCosts,
  computeReceiptLandedCost,
  removeReceiptCostComponent,
} from '@/server/services/supplier-costing.service';
import { sha256Hex, uploadSupplierDocumentBytes } from '@/server/services/supplier-document.service';
import { MemoryDocumentStorage, setDocumentStorageOverrideForTests } from '@/server/services/document-storage';
import {
  inventoryLots,
  lotCostComponents,
  supplierReceiptCostAllocations,
  supplierReceiptCostComponents,
  supplierReceiptLines,
} from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let supplierId = '';
let receiptId = '';
let pendingReceiptId = '';
let line1Id = '';
let line2Id = '';
let lot1Id = '';
let lot2Id = '';

async function lotUnitCost(lotId: string) {
  const [lot] = await ctx.db.select().from(inventoryLots).where(eq(inventoryLots.id, lotId));
  return lot?.unitCost ?? null;
}

beforeAll(async () => {
  ctx = await bootstrap();
  setDocumentStorageOverrideForTests(new MemoryDocumentStorage());

  const v1 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-Y',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!v1.ok) throw new Error(v1.error);
  const v2 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.maquereau.id,
    sku: 'MAQ-10KG-Y',
    label: 'Carton 10 kg',
    netWeightGrams: 10_000,
  });
  if (!v2.ok) throw new Error(v2.error);

  const supplier = await createSupplier(ctx.owner, { name: `Fournisseur Y ${uniqKey()}` });
  if (!supplier.ok) throw new Error(supplier.error);
  supplierId = supplier.data.supplierId;

  const lines = [
    { packagingVariantId: v1.data.variantId, qtyCartons: 10, cartonWeightsGrams: Array(10).fill(12001), unitCostFcfa: 10_000 },
    { packagingVariantId: v2.data.variantId, qtyCartons: 5, cartonWeightsGrams: Array(5).fill(12001), unitCostFcfa: 20_000 },
  ];
  const created = await recordSupplierReceipt(ctx.central, {
    supplierId,
    siteId: ctx.sites.central,
    idempotencyKey: uniqKey('rec-y'),
    lines,
  });
  if (!created.ok) throw new Error(created.error);
  receiptId = created.data.receiptId;

  const pending = await recordSupplierReceipt(ctx.central, {
    supplierId,
    siteId: ctx.sites.central,
    idempotencyKey: uniqKey('rec-y-pending'),
    lines: [lines[0]],
  });
  if (!pending.ok) throw new Error(pending.error);
  pendingReceiptId = pending.data.receiptId;

  const validated = await validateSupplierReceipt(ctx.owner, { receiptId, decision: 'VALIDATE', confirmMeasuredWeights: true });
  if (!validated.ok) throw new Error(validated.error);

  const receiptLines = await ctx.db.select().from(supplierReceiptLines).where(eq(supplierReceiptLines.receiptId, receiptId));
  const sorted = [...receiptLines].sort((a, b) => a.qtyCartons - b.qtyCartons);
  // Ligne 5 cartons = maquereau, 10 cartons = tilapia
  line2Id = sorted[0]!.id;
  lot2Id = sorted[0]!.lotId as string;
  line1Id = sorted[1]!.id;
  lot1Id = sorted[1]!.lotId as string;
});

afterAll(async () => {
  setDocumentStorageOverrideForTests(null);
  await ctx.close();
});

describe('Phase 7 — coût de revient des réceptions (costing)', () => {
  it('Y1 : composantes CAPITALIZE et EXPENSE — coût complet = achat + capitalisé', async () => {
    const transport = await addReceiptCostComponent(ctx.owner, {
      receiptId,
      label: 'Transport port → entrepôt',
      kind: 'TRANSPORT',
      treatment: 'CAPITALIZE',
      amountFcfa: 30_000,
    });
    expect(transport.ok).toBe(true);

    const customs = await addReceiptCostComponent(ctx.owner, {
      receiptId,
      label: 'Fraude douanière (charge)',
      kind: 'CUSTOMS',
      treatment: 'EXPENSE',
      amountFcfa: 7_000,
    });
    expect(customs.ok).toBe(true);

    const landed = await computeReceiptLandedCost(ctx.db, ctx.organizationId, receiptId);
    expect(landed.purchaseFcfa).toBe(200_000);
    expect(landed.capitalizedFcfa).toBe(30_000);
    expect(landed.expensedFcfa).toBe(7_000);
    expect(landed.landedFcfa).toBe(230_000);
  });

  it('Y2 : ventilation BY_VALUE exacte — lot_cost_components et unit_cost relevés', async () => {
    // Valeurs des lignes : 100 000 et 100 000 → 15 000 / 15 000
    const allocated = await allocateReceiptCosts(ctx.owner, { receiptId, method: 'BY_VALUE' });
    expect(allocated.ok).toBe(true);
    if (allocated.ok) {
      expect(allocated.data.allocatedComponents).toBe(1);
      expect(allocated.data.capitalizedFcfa).toBe(30_000);
    }

    const allocations = await ctx.db.select().from(supplierReceiptCostAllocations);
    const mine = allocations.filter((a) => a.lotId === lot1Id || a.lotId === lot2Id);
    expect(mine).toHaveLength(2);
    expect(mine.reduce((sum, a) => sum + a.amountFcfa, 0)).toBe(30_000);
    expect(mine.find((a) => a.lotId === lot1Id)?.amountFcfa).toBe(15_000);
    expect(mine.find((a) => a.lotId === lot2Id)?.amountFcfa).toBe(15_000);

    const components = await ctx.db.select().from(lotCostComponents);
    expect(components.filter((c) => c.lotId === lot1Id).reduce((s, c) => s + c.amount, 0)).toBe(15_000);
    expect(components.filter((c) => c.lotId === lot2Id).reduce((s, c) => s + c.amount, 0)).toBe(15_000);

    // unit_cost : tilapia 10 000 + 15 000/10 = 11 500 ; maquereau 20 000 + 15 000/5 = 23 000
    expect(await lotUnitCost(lot1Id)).toBe(11_500);
    expect(await lotUnitCost(lot2Id)).toBe(23_000);

    const [transportRow] = await ctx.db
      .select()
      .from(supplierReceiptCostComponents)
      .where(eq(supplierReceiptCostComponents.receiptId, receiptId));
    const capitalized = (await ctx.db.select().from(supplierReceiptCostComponents).where(eq(supplierReceiptCostComponents.receiptId, receiptId))).find(
      (c) => c.treatment === 'CAPITALIZE'
    );
    expect(capitalized?.allocatedAt).not.toBeNull();
    expect(capitalized?.allocationMethod).toBe('BY_VALUE');
    expect(transportRow).toBeDefined();
  });

  it('Y3 : ventilation idempotente — un second appel ne touche plus rien', async () => {
    const again = await allocateReceiptCosts(ctx.owner, { receiptId, method: 'BY_VALUE' });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.data.allocatedComponents).toBe(0);
    expect(await lotUnitCost(lot1Id)).toBe(11_500);
    expect(await lotUnitCost(lot2Id)).toBe(23_000);
  });

  it('Y4 : BY_CARTON — prorata des quantités (10:5) sur une nouvelle composante', async () => {
    const cold = await addReceiptCostComponent(ctx.owner, {
      receiptId,
      label: 'Stockage frigorifique',
      kind: 'COLD_STORAGE',
      treatment: 'CAPITALIZE',
      amountFcfa: 15_000,
    });
    expect(cold.ok).toBe(true);

    const allocated = await allocateReceiptCosts(ctx.owner, { receiptId, method: 'BY_CARTON' });
    expect(allocated.ok).toBe(true);
    // Parts : 10 000 (10 cartons) et 5 000 (5 cartons) → +1 000/carton chacun
    expect(await lotUnitCost(lot1Id)).toBe(12_500);
    expect(await lotUnitCost(lot2Id)).toBe(24_000);
  });

  it('Y5 : arrondi au plus fort reste — la somme ventilée est toujours exacte', async () => {
    const handling = await addReceiptCostComponent(ctx.owner, {
      receiptId,
      label: 'Manutention (arrondi)',
      kind: 'HANDLING',
      treatment: 'CAPITALIZE',
      amountFcfa: 101,
    });
    expect(handling.ok).toBe(true);
    const allocated = await allocateReceiptCosts(ctx.owner, { receiptId, method: 'BY_CARTON' });
    expect(allocated.ok).toBe(true);

    const [component] = await ctx.db
      .select()
      .from(supplierReceiptCostComponents)
      .where(eq(supplierReceiptCostComponents.id, (handling as { ok: true; data: { componentId: string } }).data.componentId));
    const allocations = await ctx.db
      .select()
      .from(supplierReceiptCostAllocations)
      .where(eq(supplierReceiptCostAllocations.componentId, component!.id));
    expect(allocations.reduce((sum, a) => sum + a.amountFcfa, 0)).toBe(101);
    // 101 au prorata 10:5 → 67.33 / 33.67 → plus fort reste sur la 2e ligne : 67 / 34
    expect(allocations.find((a) => a.lotId === lot1Id)?.amountFcfa).toBe(67);
    expect(allocations.find((a) => a.lotId === lot2Id)?.amountFcfa).toBe(34);
  });

  it('Y6 : gardes — réception en attente, central refusé, composante EXPENSE jamais ventilée', async () => {
    const onPending = await allocateReceiptCosts(ctx.owner, { receiptId: pendingReceiptId, method: 'BY_VALUE' });
    expect(onPending.ok).toBe(false);

    const asCentral = await addReceiptCostComponent(ctx.central, {
      receiptId,
      label: 'Interdit',
      kind: 'OTHER',
      treatment: 'CAPITALIZE',
      amountFcfa: 100,
    });
    expect(asCentral.ok).toBe(false);
    expect((await allocateReceiptCosts(ctx.central, { receiptId, method: 'BY_VALUE' })).ok).toBe(false);
    expect((await removeReceiptCostComponent(ctx.sellerA, { componentId: lot1Id })).ok).toBe(false);

    const expenseRows = await ctx.db
      .select()
      .from(supplierReceiptCostComponents)
      .where(eq(supplierReceiptCostComponents.receiptId, receiptId));
    const expense = expenseRows.find((c) => c.treatment === 'EXPENSE');
    expect(expense?.allocatedAt).toBeNull();
    const expenseAllocations = await ctx.db
      .select()
      .from(supplierReceiptCostAllocations)
      .where(eq(supplierReceiptCostAllocations.componentId, expense!.id));
    expect(expenseAllocations).toHaveLength(0);
  });

  it('Y7 : suppression avant ventilation OK, après ventilation refusée', async () => {
    const temp = await addReceiptCostComponent(ctx.owner, {
      receiptId,
      label: 'Frais temporaires',
      kind: 'OTHER',
      treatment: 'EXPENSE',
      amountFcfa: 500,
    });
    expect(temp.ok).toBe(true);
    if (temp.ok) {
      expect((await removeReceiptCostComponent(ctx.owner, { componentId: temp.data.componentId })).ok).toBe(true);
      const [gone] = await ctx.db
        .select()
        .from(supplierReceiptCostComponents)
        .where(eq(supplierReceiptCostComponents.id, temp.data.componentId));
      expect(gone).toBeUndefined();
    }

    const allocatedRow = (await ctx.db.select().from(supplierReceiptCostComponents).where(eq(supplierReceiptCostComponents.receiptId, receiptId))).find(
      (c) => c.allocatedAt !== null
    );
    expect(allocatedRow).toBeDefined();
    expect((await removeReceiptCostComponent(ctx.owner, { componentId: allocatedRow!.id })).ok).toBe(false);
  });

  it('Y8 : justificatif documentaire — document du fournisseur accepté, autre refusé', async () => {
    const bytes = new Uint8Array(Buffer.from('%PDF-1.7\nfacture transport\n%%EOF', 'latin1'));
    const doc = await uploadSupplierDocumentBytes(
      ctx.central,
      {
        receiptId,
        documentType: 'INVOICE',
        fileName: 'transport.pdf',
        mimeType: 'application/pdf',
        sizeBytes: bytes.length,
        sha256: sha256Hex(bytes),
      },
      bytes
    );
    expect(doc.ok).toBe(true);
    if (!doc.ok) return;

    const withDoc = await addReceiptCostComponent(ctx.owner, {
      receiptId,
      label: 'Transport justifié',
      kind: 'TRANSPORT',
      treatment: 'CAPITALIZE',
      amountFcfa: 900,
      documentId: doc.data.documentId,
    });
    expect(withDoc.ok).toBe(true);

    const bogus = await addReceiptCostComponent(ctx.owner, {
      receiptId,
      label: 'Transport injustifié',
      kind: 'TRANSPORT',
      treatment: 'CAPITALIZE',
      amountFcfa: 900,
      documentId: '00000000-0000-0000-0000-000000000000',
    });
    expect(bogus.ok).toBe(false);
  });
});
