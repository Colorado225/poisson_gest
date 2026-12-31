import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { updateCartonPrice } from '@/server/services/carton-pricing.service';
import { createSupplier, recordSupplierReceipt, validateSupplierReceipt } from '@/server/services/supplier-receipt.service';
import { addReceiptCostComponent, allocateReceiptCosts } from '@/server/services/supplier-costing.service';
import { decideReplenishment, proposeReplenishment } from '@/server/services/replenishment.service';
import { dispatchTransfer, receiveTransfer } from '@/server/services/transfer.service';
import { createCartonSale } from '@/server/services/sales.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { saleLines, sites } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let variantId = '';
let supplierId = '';
let receiptId = '';

beforeAll(async () => {
  ctx = await bootstrap();

  // Phase 8 : activation au niveau de la boutique A.
  await ctx.db
    .update(sites)
    .set({ cartonSalesActivatedAt: new Date() })
    .where(eq(sites.id, ctx.sites.shopA));

  const v = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-Z',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!v.ok) throw new Error(v.error);
  variantId = v.data.variantId;

  const price = await updateCartonPrice(ctx.owner, {
    packagingVariantId: variantId,
    priceAmount: 30_000,
    reason: 'Tarif de lancement Phase 7.',
  });
  if (!price.ok) throw new Error(price.error);

  const supplier = await createSupplier(ctx.owner, { name: `Fournisseur Z ${uniqKey()}` });
  if (!supplier.ok) throw new Error(supplier.error);
  supplierId = supplier.data.supplierId;

  // Réception 20 cartons à 10 000 + transport 20 000 capitalisé → coût unitaire 11 000
  const created = await recordSupplierReceipt(ctx.central, {
    supplierId,
    siteId: ctx.sites.central,
    idempotencyKey: uniqKey('rec-z'),
    lines: [{ packagingVariantId: variantId, qtyCartons: 20, unitCostFcfa: 10_000 }],
  });
  if (!created.ok) throw new Error(created.error);
  receiptId = created.data.receiptId;

  const validated = await validateSupplierReceipt(ctx.owner, { receiptId, decision: 'VALIDATE' });
  if (!validated.ok) throw new Error(validated.error);

  const component = await addReceiptCostComponent(ctx.owner, {
    receiptId,
    label: 'Transport Z',
    kind: 'TRANSPORT',
    treatment: 'CAPITALIZE',
    amountFcfa: 20_000,
  });
  if (!component.ok) throw new Error(component.error);
  const allocated = await allocateReceiptCosts(ctx.owner, { receiptId, method: 'BY_CARTON' });
  if (!allocated.ok) throw new Error(allocated.error);

  // Transfert de 5 cartons vers la boutique A, puis vente de 2 cartons à 30 000.
  const request = await proposeReplenishment(ctx.central, {
    targetSiteId: ctx.sites.shopA,
    productId: ctx.products.tilapia.id,
    packagingVariantId: variantId,
    proposedQty: 5,
    reason: 'Réassort boutique A (test Phase 7).',
  });
  if (!request.ok) throw new Error(request.error);
  const approved = await decideReplenishment(ctx.owner, {
    requestId: request.data.requestId,
    decision: 'APPROVE',
    approvedQty: 5,
  });
  if (!approved.ok) throw new Error(approved.error);
  const dispatched = await dispatchTransfer(ctx.central, { transferId: approved.data.transferId ?? '' });
  if (!dispatched.ok) throw new Error(dispatched.error);
  const received = await receiveTransfer(ctx.sellerA, { transferId: approved.data.transferId ?? '', receivedQty: 5 });
  if (!received.ok) throw new Error(received.error);

  const sale = await createCartonSale(ctx.sellerA, {
    siteId: ctx.sites.shopA,
    paymentMethod: 'CASH',
    idempotencyKey: uniqKey('sale-z'),
    items: [{ packagingVariantId: variantId, qty: 2 }],
  });
  if (!sale.ok) throw new Error(sale.error);
});

afterAll(async () => {
  await ctx.close();
});

describe('Phase 7 — analytique achats (snapshot propriétaire)', () => {
  it('Z1 : coût complet de la réception en snapshot', async () => {
    const snapshot = await buildSnapshot(ctx.owner);
    const landed = snapshot.receiptLandedCosts.find((row) => row.receiptId === receiptId);
    expect(landed).toBeDefined();
    expect(landed?.purchaseFcfa).toBe(200_000);
    expect(landed?.capitalizedFcfa).toBe(20_000);
    expect(landed?.expensedFcfa).toBe(0);
    expect(landed?.landedFcfa).toBe(220_000);
  });

  it('Z2 : valorisation du stock = quantité disponible × coût unitaire du lot', async () => {
    const snapshot = await buildSnapshot(ctx.owner);
    const row = snapshot.stockValuation.find((entry) => entry.packagingVariantId === variantId);
    expect(row).toBeDefined();
    // Restent 15 cartons au central + 3 en boutique = 18 × 11 000 = 198 000
    expect(row?.availableQty).toBe(18);
    expect(row?.valueFcfa).toBe(198_000);
  });

  it('Z3 : marge cartons par format — le coût capitalisé entre dans le COGS', async () => {
    const snapshot = await buildSnapshot(ctx.owner);
    const margin = snapshot.cartonMargins.find((entry) => entry.packagingVariantId === variantId);
    expect(margin).toBeDefined();
    expect(margin?.qty).toBe(2);
    expect(margin?.revenueFcfa).toBe(60_000);
    // COGS figé à la vente : 2 × 11 000 (prix d'achat 10 000 + transport 1 000/carton)
    expect(margin?.cogsFcfa).toBe(22_000);
    expect(margin?.marginFcfa).toBe(38_000);

    const [line] = await ctx.db
      .select()
      .from(saleLines)
      .where(and(eq(saleLines.packagingVariantId, variantId), eq(saleLines.unit, 'CARTON')));
    expect(line?.finalUnitPrice).toBe(30_000);
    expect(line?.cogs).toBe(22_000);
  });

  it('Z4 : synthèse fournisseur — achats et frais capitalisés (jointure coût complet × réception)', async () => {
    const snapshot = await buildSnapshot(ctx.owner);
    // La synthèse fournisseur de l'UI joint landed costs et réceptions par receiptId.
    const landedByReceipt = new Map(snapshot.receiptLandedCosts.map((row) => [row.receiptId, row]));
    const supplierReceipts = snapshot.supplierReceipts.filter((receipt) => receipt.supplierId === supplierId);
    expect(supplierReceipts).toHaveLength(1);
    const totals = supplierReceipts.reduce(
      (acc, receipt) => {
        const landed = landedByReceipt.get(receipt.id);
        return {
          purchaseFcfa: acc.purchaseFcfa + (landed?.purchaseFcfa ?? 0),
          capitalizedFcfa: acc.capitalizedFcfa + (landed?.capitalizedFcfa ?? 0),
          expensedFcfa: acc.expensedFcfa + (landed?.expensedFcfa ?? 0),
          landedFcfa: acc.landedFcfa + (landed?.landedFcfa ?? 0),
        };
      },
      { purchaseFcfa: 0, capitalizedFcfa: 0, expensedFcfa: 0, landedFcfa: 0 }
    );
    expect(totals.purchaseFcfa).toBe(200_000);
    expect(totals.capitalizedFcfa).toBe(20_000);
    expect(totals.expensedFcfa).toBe(0);
    expect(totals.landedFcfa).toBe(220_000);
  });

  it('Z5 : aucun des nouveaux champs analytiques ne fuit vers le central ni le vendeur', async () => {
    for (const actor of [ctx.central, ctx.sellerA]) {
      const snapshot = await buildSnapshot(actor);
      expect(snapshot.receiptCostComponents).toHaveLength(0);
      expect(snapshot.receiptLandedCosts).toHaveLength(0);
      expect(snapshot.stockValuation).toHaveLength(0);
      expect(snapshot.cartonMargins).toHaveLength(0);
    }
  });
});
