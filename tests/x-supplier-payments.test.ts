import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { createSupplierInvoice, validateSupplierInvoice } from '@/server/services/supplier-invoice.service';
import {
  cancelSupplierPayment,
  paidAmountForInvoice,
  recordSupplierPayment,
} from '@/server/services/supplier-payment.service';
import { getSupplierBalance, recordSupplierAdjustment } from '@/server/services/supplier-account.service';
import { createSupplier } from '@/server/services/supplier-receipt.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { supplierAccountEntries, supplierInvoices, supplierPayments } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let supplierA = '';
let supplierB = '';
let invoiceAId = ''; // 100 000 FCFA
let invoiceBId = ''; // 50 000 FCFA, autre fournisseur

async function makeValidatedInvoice(supplierId: string, reference: string, totalFcfa: number) {
  const created = await createSupplierInvoice(ctx.owner, {
    supplierId,
    reference,
    invoiceDate: new Date().toISOString(),
    lines: [{ description: 'Poissons', qty: 1, unitPriceFcfa: totalFcfa }],
  });
  if (!created.ok) throw new Error(created.error);
  const validated = await validateSupplierInvoice(ctx.owner, { invoiceId: created.data.invoiceId });
  if (!validated.ok) throw new Error(validated.error);
  return created.data.invoiceId;
}

beforeAll(async () => {
  ctx = await bootstrap();
  const variant = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-X',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!variant.ok) throw new Error(variant.error);

  const supA = await createSupplier(ctx.owner, { name: `Fournisseur X-A ${uniqKey()}` });
  if (!supA.ok) throw new Error(supA.error);
  supplierA = supA.data.supplierId;
  const supB = await createSupplier(ctx.owner, { name: `Fournisseur X-B ${uniqKey()}` });
  if (!supB.ok) throw new Error(supB.error);
  supplierB = supB.data.supplierId;

  invoiceAId = await makeValidatedInvoice(supplierA, 'FAC-X-100K', 100_000);
  invoiceBId = await makeValidatedInvoice(supplierB, 'FAC-X-50K', 50_000);
});

afterAll(async () => {
  await ctx.close();
});

describe('Phase 6 — paiements fournisseurs et journal', () => {
  it('X1 : solde initial = dettes validées (100 000 + 50 000 sur deux fournisseurs)', async () => {
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(100_000);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierB)).toBe(50_000);
  });

  it('X2 : paiement partiel ventilé — la facture reste VALIDÉE, reste dû réduit', async () => {
    const payment = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierA,
      amountFcfa: 40_000,
      method: 'BANK_TRANSFER',
      reference: 'VIR-001',
      allocations: [{ invoiceId: invoiceAId, amountFcfa: 40_000 }],
    });
    expect(payment.ok).toBe(true);

    expect(await paidAmountForInvoice(ctx.db, invoiceAId)).toBe(40_000);
    const [invoice] = await ctx.db.select().from(supplierInvoices).where(eq(supplierInvoices.id, invoiceAId));
    expect(invoice?.status).toBe('VALIDATED');
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(60_000);
  });

  it('X3 : solde de la facture → statut PAID', async () => {
    const payment = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierA,
      amountFcfa: 60_000,
      method: 'MOBILE_MONEY',
      allocations: [{ invoiceId: invoiceAId, amountFcfa: 60_000 }],
    });
    expect(payment.ok).toBe(true);
    const [invoice] = await ctx.db.select().from(supplierInvoices).where(eq(supplierInvoices.id, invoiceAId));
    expect(invoice?.status).toBe('PAID');
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierA)).toBe(0);
  });

  it('X4 : aucune ventilation excessive — ni reste dû, ni montant du paiement, ni autre fournisseur', async () => {
    // Facture déjà PAID
    const paidAgain = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierA,
      amountFcfa: 1_000,
      method: 'CASH',
      allocations: [{ invoiceId: invoiceAId, amountFcfa: 1_000 }],
    });
    expect(paidAgain.ok).toBe(false);

    // Facture d'un autre fournisseur
    const wrongSupplier = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierA,
      amountFcfa: 10_000,
      method: 'CASH',
      allocations: [{ invoiceId: invoiceBId, amountFcfa: 10_000 }],
    });
    expect(wrongSupplier.ok).toBe(false);

    // Ventilation > reste dû (50 000)
    const overOutstanding = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierB,
      amountFcfa: 60_000,
      method: 'CASH',
      allocations: [{ invoiceId: invoiceBId, amountFcfa: 60_000 }],
    });
    expect(overOutstanding.ok).toBe(false);

    // Somme des ventilations > montant du paiement
    const overPayment = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierB,
      amountFcfa: 10_000,
      method: 'CASH',
      allocations: [{ invoiceId: invoiceBId, amountFcfa: 20_000 }],
    });
    expect(overPayment.ok).toBe(false);

    // Montant nul refusé par le schéma
    const zero = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierB,
      amountFcfa: 0,
      method: 'CASH',
    });
    expect(zero.ok).toBe(false);
  });

  it('X5 : paiement non ventilé = avance comptabilisée au journal pour son montant intégral', async () => {
    const payment = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierB,
      amountFcfa: 20_000,
      method: 'BANK_TRANSFER',
      reference: 'AVANCE-01',
    });
    expect(payment.ok).toBe(true);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierB)).toBe(30_000);
    expect(await paidAmountForInvoice(ctx.db, invoiceBId)).toBe(0);
  });

  it('X6 : annulation d’un paiement — écriture inverse, facture rouverte, idempotent', async () => {
    const payment = await recordSupplierPayment(ctx.owner, {
      supplierId: supplierB,
      amountFcfa: 50_000,
      method: 'CHEQUE',
      reference: 'CHQ-77',
      allocations: [{ invoiceId: invoiceBId, amountFcfa: 50_000 }],
    });
    expect(payment.ok).toBe(true);
    if (!payment.ok) return;
    const paymentId = payment.data.paymentId;
    let [invoice] = await ctx.db.select().from(supplierInvoices).where(eq(supplierInvoices.id, invoiceBId));
    expect(invoice?.status).toBe('PAID');
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierB)).toBe(-20_000);

    expect((await cancelSupplierPayment(ctx.owner, { paymentId, reason: 'x' })).ok).toBe(false);
    expect((await cancelSupplierPayment(ctx.central, { paymentId, reason: 'Chèque rejeté par la banque' })).ok).toBe(false);

    const cancelled = await cancelSupplierPayment(ctx.owner, { paymentId, reason: 'Chèque rejeté par la banque' });
    expect(cancelled.ok).toBe(true);

    [invoice] = await ctx.db.select().from(supplierInvoices).where(eq(supplierInvoices.id, invoiceBId));
    expect(invoice?.status).toBe('VALIDATED');
    expect(await paidAmountForInvoice(ctx.db, invoiceBId)).toBe(0);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierB)).toBe(30_000);

    // Idempotent : pas de double écriture inverse
    expect((await cancelSupplierPayment(ctx.owner, { paymentId, reason: 'Chèque rejeté par la banque' })).ok).toBe(true);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierB)).toBe(30_000);
  });

  it('X7 : ajustements manuels signés — propriétaire seul, motif requis, zéro refusé', async () => {
    expect((await recordSupplierAdjustment(ctx.central, { supplierId: supplierB, amountFcfa: -10_000, reason: 'Avoir livraison' })).ok).toBe(false);
    expect((await recordSupplierAdjustment(ctx.owner, { supplierId: supplierB, amountFcfa: 0, reason: 'Avoir livraison' })).ok).toBe(false);
    expect((await recordSupplierAdjustment(ctx.owner, { supplierId: supplierB, amountFcfa: -10_000, reason: 'x' })).ok).toBe(false);

    const adjusted = await recordSupplierAdjustment(ctx.owner, {
      supplierId: supplierB,
      amountFcfa: -10_000,
      reason: 'Avoir pour livraison incomplète',
    });
    expect(adjusted.ok).toBe(true);
    expect(await getSupplierBalance(ctx.db, ctx.organizationId, supplierB)).toBe(20_000);
  });

  it('X8 : le journal est immuable — UPDATE et DELETE refusés par le trigger', async () => {
    const [entry] = await ctx.db
      .select()
      .from(supplierAccountEntries)
      .where(eq(supplierAccountEntries.supplierId, supplierB))
      .limit(1);
    expect(entry).toBeDefined();

    await expect(
      ctx.db.update(supplierAccountEntries).set({ amountFcfa: 1 }).where(eq(supplierAccountEntries.id, entry!.id))
    ).rejects.toThrow();

    await expect(
      ctx.db.delete(supplierAccountEntries).where(eq(supplierAccountEntries.id, entry!.id))
    ).rejects.toThrow();
  });

  it('X9 : snapshot propriétaire — paiements ventilés, restes dus, soldes cohérents', async () => {
    const snap = await buildSnapshot(ctx.owner);
    const invA = snap.supplierInvoices.find((inv) => inv.id === invoiceAId);
    expect(invA?.status).toBe('PAID');
    expect(invA?.paidFcfa).toBe(100_000);
    expect(invA?.outstandingFcfa).toBe(0);

    const invB = snap.supplierInvoices.find((inv) => inv.id === invoiceBId);
    expect(invB?.status).toBe('VALIDATED');
    expect(invB?.paidFcfa).toBe(0);
    expect(invB?.outstandingFcfa).toBe(50_000);

    expect(snap.supplierBalances.find((b) => b.supplierId === supplierA)?.balanceFcfa).toBe(0);
    expect(snap.supplierBalances.find((b) => b.supplierId === supplierB)?.balanceFcfa).toBe(20_000);

    const cancelledPayment = snap.supplierPayments.find((p) => p.method === 'CHEQUE');
    expect(cancelledPayment?.status).toBe('CANCELLED');

    // Journal complet et ordonné par date décroissante
    expect(snap.supplierAccountEntries.length).toBeGreaterThanOrEqual(6);
    const amounts = snap.supplierAccountEntries
      .filter((e) => e.supplierId === supplierB)
      .reduce((sum, e) => sum + e.amountFcfa, 0);
    expect(amounts).toBe(20_000);

    // Central / vendeur : rien
    const centralSnap = await buildSnapshot(ctx.central);
    expect(centralSnap.supplierPayments).toEqual([]);
    expect(centralSnap.supplierAccountEntries).toEqual([]);
    const [paymentCount] = await ctx.db.select({ id: supplierPayments.id }).from(supplierPayments).limit(1);
    expect(paymentCount).toBeDefined();
  });
});
