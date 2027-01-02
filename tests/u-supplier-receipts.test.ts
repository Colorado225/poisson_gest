// Fixtures : 12 001 g pesés par carton synthétique ; jamais déduits du format nominal.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import {
  createSupplier,
  recordSupplierReceipt,
  validateSupplierReceipt,
} from '@/server/services/supplier-receipt.service';
import { variantCondition } from '@/server/services/stock.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import {
  inventoryLots,
  stockBalances,
  stockMovements,
  supplierReceiptLines,
  supplierReceipts,
  suppliers,
} from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let variant12Id = '';
let variant15Id = '';
let supplierId = '';
let firstReceiptId = '';
let firstReference = '';
let firstKey = '';

async function balanceOf(siteId: string, productId: string, variantId: string | null) {
  const [row] = await ctx.db
    .select()
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.siteId, siteId),
        eq(stockBalances.productId, productId),
        variantCondition(stockBalances.packagingVariantId, variantId)
      )
    )
    .limit(1);
  return row ?? null;
}

function receiptLines(receiptId: string) {
  return ctx.db.select().from(supplierReceiptLines).where(eq(supplierReceiptLines.receiptId, receiptId));
}

beforeAll(async () => {
  ctx = await bootstrap();
  const v12 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-U',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!v12.ok) throw new Error(v12.error);
  variant12Id = v12.data.variantId;
  const v15 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-15KG-U',
    label: 'Carton 15 kg',
    netWeightGrams: 15_000,
  });
  if (!v15.ok) throw new Error(v15.error);
  variant15Id = v15.data.variantId;
});

afterAll(async () => {
  await ctx.close();
});

describe('U. Fournisseurs et réceptions multilignes (Phase 4)', () => {
  it('U1 — le propriétaire crée un fournisseur externe complet ; doublons de nom/code refusés', async () => {
    const created = await createSupplier(ctx.owner, {
      name: 'Pêche Atlantique CI',
      code: 'pac-u',
      origin: 'Abidjan',
      phone: '+225 07 00 00 00 00',
      taxId: 'NCC-U-001',
      paymentTerms: 'Paiement à 30 jours',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    supplierId = created.data.supplierId;

    const [row] = await ctx.db.select().from(suppliers).where(eq(suppliers.id, supplierId));
    expect(row?.code).toBe('PAC-U'); // normalisé en majuscules
    expect(row?.taxId).toBe('NCC-U-001');
    expect(row?.paymentTerms).toContain('30 jours');

    const sameName = await createSupplier(ctx.owner, { name: 'pêche atlantique ci' });
    expect(sameName.ok).toBe(false);
    const sameCode = await createSupplier(ctx.owner, { name: 'Autre fournisseur', code: 'PAC-U' });
    expect(sameCode.ok).toBe(false);
  });

  it('U2 — ni le central ni le vendeur ne créent de fournisseur (fiche = pouvoir propriétaire)', async () => {
    const input = { name: 'Tentative interdite U' };
    expect((await createSupplier(ctx.central, input)).ok).toBe(false);
    expect((await createSupplier(ctx.sellerA, input)).ok).toBe(false);
  });

  it('U3 — le central enregistre une réception multiligne : référence REC séquentielle, aucun lot ni solde avant validation', async () => {
    firstKey = uniqKey('rec-u3');
    const result = await recordSupplierReceipt(ctx.central, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: firstKey,
      lines: [
        {
          packagingVariantId: variant12Id,
          qtyCartons: 40, cartonWeightsGrams: Array(40).fill(12001),
          unitCostFcfa: 21_000,
          expiryDate: new Date('2027-06-30T00:00:00.000Z').toISOString(),
        },
        { packagingVariantId: variant15Id, qtyCartons: 25, cartonWeightsGrams: Array(25).fill(12001), unitCostFcfa: 27_000 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    firstReceiptId = result.data.receiptId;
    firstReference = result.data.reference;
    expect(firstReference).toMatch(/^REC-\d{4}-\d{6}$/);
    expect(result.data.status).toBe('PENDING_OWNER_VALIDATION');
    expect(result.data.duplicate).toBe(false);

    const lines = await receiptLines(firstReceiptId);
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.lotId === null)).toBe(true);

    const lots = await ctx.db
      .select()
      .from(inventoryLots)
      .where(eq(inventoryLots.supplierReceiptId, firstReceiptId));
    expect(lots.length).toBe(0);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty ?? 0).toBe(0);
  });

  it('U4 — idempotence : rejeu = même réception ; même clé avec charge différente = refus', async () => {
    const replay = await recordSupplierReceipt(ctx.central, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: firstKey,
      lines: [
        {
          packagingVariantId: variant12Id,
          qtyCartons: 40, cartonWeightsGrams: Array(40).fill(12001),
          unitCostFcfa: 21_000,
          expiryDate: new Date('2027-06-30T00:00:00.000Z').toISOString(),
        },
        { packagingVariantId: variant15Id, qtyCartons: 25, cartonWeightsGrams: Array(25).fill(12001), unitCostFcfa: 27_000 },
      ],
    });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.data.duplicate).toBe(true);
    expect(replay.data.receiptId).toBe(firstReceiptId);

    const conflict = await recordSupplierReceipt(ctx.central, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: firstKey,
      lines: [{ packagingVariantId: variant12Id, qtyCartons: 41, cartonWeightsGrams: Array(41).fill(12001), unitCostFcfa: 21_000 }],
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error).toContain('idempotence');
  });

  it('U5 — vendeur refusé à l’enregistrement ; réception vers une boutique refusée (entrepôt central uniquement)', async () => {
    const bySeller = await recordSupplierReceipt(ctx.sellerA, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: uniqKey('rec-seller'),
      lines: [{ packagingVariantId: variant12Id, qtyCartons: 1, cartonWeightsGrams: Array(1).fill(12001), unitCostFcfa: 1000 }],
    });
    expect(bySeller.ok).toBe(false);

    const toShop = await recordSupplierReceipt(ctx.owner, {
      supplierId,
      siteId: ctx.sites.shopA,
      idempotencyKey: uniqKey('rec-shop'),
      lines: [{ packagingVariantId: variant12Id, qtyCartons: 1, cartonWeightsGrams: Array(1).fill(12001), unitCostFcfa: 1000 }],
    });
    expect(toShop.ok).toBe(false);
    if (!toShop.ok) expect(toShop.error).toContain('entrepôt central');
  });

  it('U6 — ligne avec format inconnu : refus sans réception créée', async () => {
    const before = (await ctx.db.select().from(supplierReceipts)).length;
    const result = await recordSupplierReceipt(ctx.central, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: uniqKey('rec-unknown'),
      lines: [{ packagingVariantId: '22222222-2222-2222-2222-222222222222', qtyCartons: 5, cartonWeightsGrams: Array(5).fill(12001), unitCostFcfa: 1000 }],
    });
    expect(result.ok).toBe(false);
    expect((await ctx.db.select().from(supplierReceipts)).length).toBe(before);
  });

  it('U7 — seul le propriétaire valide ; un refus ne crée aucun stock', async () => {
    const byCentral = await validateSupplierReceipt(ctx.central, {
      receiptId: firstReceiptId,
      decision: 'VALIDATE', confirmMeasuredWeights: true,
    });
    expect(byCentral.ok).toBe(false);

    const second = await recordSupplierReceipt(ctx.central, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: uniqKey('rec-reject'),
      lines: [{ packagingVariantId: variant12Id, qtyCartons: 7, cartonWeightsGrams: Array(7).fill(12001), unitCostFcfa: 19_000 }],
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    // Séquence REC : numéro strictement suivant celui de la première réception.
    const seq = (ref: string) => Number(ref.split('-').pop());
    expect(seq(second.data.reference)).toBe(seq(firstReference) + 1);

    const rejected = await validateSupplierReceipt(ctx.owner, {
      receiptId: second.data.receiptId,
      decision: 'REJECT',
      note: 'Livraison non conforme au bordereau.',
    });
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) return;
    expect(rejected.data.status).toBe('REJECTED');
    expect(rejected.data.lotIds.length).toBe(0);

    const lots = await ctx.db
      .select()
      .from(inventoryLots)
      .where(eq(inventoryLots.supplierReceiptId, second.data.receiptId));
    expect(lots.length).toBe(0);

    const revalidate = await validateSupplierReceipt(ctx.owner, {
      receiptId: second.data.receiptId,
      decision: 'VALIDATE', confirmMeasuredWeights: true,
    });
    expect(revalidate.ok).toBe(false);
  });

  it('U8 — validation propriétaire : lots, soldes et mouvements créés atomiquement par ligne', async () => {
    const validated = await validateSupplierReceipt(ctx.owner, {
      receiptId: firstReceiptId,
      decision: 'VALIDATE', confirmMeasuredWeights: true,
      note: 'Conforme au bordereau.',
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.data.lotIds.length).toBe(2);
    expect(validated.data.duplicate).toBe(false);

    const lots = await ctx.db
      .select()
      .from(inventoryLots)
      .where(eq(inventoryLots.supplierReceiptId, firstReceiptId))
      .orderBy(inventoryLots.lotCode);
    expect(lots.length).toBe(2);
    expect(lots.map((l) => l.lotCode)).toEqual([`${firstReference}-L1`, `${firstReference}-L2`]);
    expect(lots.every((l) => l.unit === 'CARTON' && l.supplierReceiptLineId !== null)).toBe(true);
    const lot12 = lots.find((l) => l.packagingVariantId === variant12Id);
    expect(lot12?.availableQty).toBe(40);
    expect(lot12?.unitCost).toBe(21_000);
    expect(lot12?.expiryDate?.toISOString()).toBe('2027-06-30T00:00:00.000Z');

    const lines = await receiptLines(firstReceiptId);
    expect(lines.every((l) => l.lotId !== null)).toBe(true);

    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(40);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant15Id))?.availableQty).toBe(25);

    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.type, 'SUPPLIER_RECEIPT'), eq(stockMovements.businessRef, firstReference)));
    expect(movements.length).toBe(2);
    expect(movements.every((m) => m.unit === 'CARTON' && m.packagingVariantId !== null)).toBe(true);

    const [receipt] = await ctx.db
      .select()
      .from(supplierReceipts)
      .where(eq(supplierReceipts.id, firstReceiptId));
    expect(receipt?.status).toBe('VALIDATED');
    expect(receipt?.validatedBy).toBe(ctx.owner.id);
    expect(receipt?.supplierNameSnapshot).toBe('Pêche Atlantique CI');
  });

  it('U9 — revalidation idempotente : mêmes lots, aucun stock en double', async () => {
    const again = await validateSupplierReceipt(ctx.owner, {
      receiptId: firstReceiptId,
      decision: 'VALIDATE', confirmMeasuredWeights: true,
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.data.duplicate).toBe(true);
    expect(again.data.lotIds.length).toBe(2);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(40);
    const lots = await ctx.db
      .select()
      .from(inventoryLots)
      .where(eq(inventoryLots.supplierReceiptId, firstReceiptId));
    expect(lots.length).toBe(2);
  });

  it('U10 — snapshot : vendeur sans fournisseurs ni réceptions ; central voit ses coûts saisis', async () => {
    const sellerSnapshot = await buildSnapshot(ctx.sellerA);
    expect(sellerSnapshot.suppliers.length).toBe(0);
    expect(sellerSnapshot.supplierReceipts.length).toBe(0);

    const centralSnapshot = await buildSnapshot(ctx.central);
    const receipt = centralSnapshot.supplierReceipts.find((r) => r.id === firstReceiptId);
    expect(receipt?.status).toBe('VALIDATED');
    expect(receipt?.lines.length).toBe(2);
    expect(receipt?.lines.find((l) => l.packagingVariantId === variant12Id)?.unitCostFcfa).toBe(21_000);

    const lot = centralSnapshot.lots.find((l) => l.supplierReceiptId === firstReceiptId && l.packagingVariantId === variant12Id);
    expect(lot?.packagingVariantId).toBe(variant12Id);
  });
});
