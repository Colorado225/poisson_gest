import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { createSupplier, recordSupplierReceipt, validateSupplierReceipt } from '@/server/services/supplier-receipt.service';
import { cartonStockSummary } from '@/server/services/carton-stock.service';
import { getActiveKgPrices, setProductKgPrice } from '@/server/services/kg-pricing.service';
import { decideReplenishment, proposeReplenishment } from '@/server/services/replenishment.service';
import { dispatchTransfer, receiveTransfer } from '@/server/services/transfer.service';
import { createCartonSale, refundSale } from '@/server/services/sales.service';
import { variantCondition } from '@/server/services/stock.service';
import { getSaleTicket } from '@/server/services/ticket.service';
import {
  inventoryCartons,
  inventoryLots,
  saleAllocations,
  saleCartonAllocations,
  saleLines,
  sites,
  stockBalances,
  stockTransfers,
} from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

/**
 * AD — Refonte définitive CARTONS / KILOGRAMMES.
 *
 * Trois scénarios d'acceptation bout en bout, sur la chaîne complète :
 *   A. réception fournisseur d'un même produit avec trois poids réels
 *      (Tilapia 15 + 20 + 18 kg = 3 cartons / 53 kg à l'entrepôt central) ;
 *   B. transfert de deux cartons identifiés vers la boutique
 *      (15 + 20 kg = 2 cartons / 35 kg) ;
 *   C. vente des deux cartons au tarif propriétaire de 2 000 FCFA/kg
 *      (30 000 + 40 000 = 70 000 FCFA), stock restant 0 carton / 0 kg.
 *
 * Plus les garde-fous du domaine : carton indivisible, poids jamais recalculé,
 * tarif versionné qui ne réécrit aucune vente passée, traçabilité individuelle.
 */

let ctx: TestContext;
let variantId = '';
let supplierId = '';
let receiptId = '';
let transferId = '';
let cartonAId = ''; // 15 kg
let cartonBId = ''; // 20 kg
let cartonCId = ''; // 18 kg
let saleId = '';
let saleKey = '';

async function balanceOf(siteId: string, variant: string | null = variantId) {
  const [row] = await ctx.db
    .select()
    .from(stockBalances)
    .where(
      and(
        eq(stockBalances.siteId, siteId),
        eq(stockBalances.productId, ctx.products.tilapia.id),
        variantCondition(stockBalances.packagingVariantId, variant)
      )
    )
    .limit(1);
  return row ?? null;
}

async function summaryFor(siteId: string) {
  const rows = await cartonStockSummary(ctx.db, { organizationId: ctx.organizationId, siteId });
  return rows.filter((row) => row.productId === ctx.products.tilapia.id);
}

beforeAll(async () => {
  ctx = await bootstrap();

  const variant = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-CARTON-KG',
    label: 'Carton de tilapia',
    netWeightGrams: 15_000,
  });
  if (!variant.ok) throw new Error(variant.error);
  variantId = variant.data.variantId;

  const supplier = await createSupplier(ctx.owner, {
    name: 'Pêcherie du Littoral',
    code: 'PDP',
    origin: 'Abidjan',
  });
  if (!supplier.ok) throw new Error(supplier.error);
  supplierId = supplier.data.supplierId;
});

afterAll(async () => {
  await ctx.close();
});

describe('AD. Refonte cartons / kilogrammes — chaîne complète', () => {
  it('AD1 — scénario A : réception fournisseur, 3 cartons de tilapia à 15, 20 et 18 kg = 53 kg', async () => {
    const receipt = await recordSupplierReceipt(ctx.central, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: uniqKey('kg-reception'),
      notes: 'Pesée individuelle à la réception.',
      lines: [
        {
          packagingVariantId: variantId,
          qtyCartons: 3,
          unitCostFcfa: 18_000,
          cartonWeightsGrams: [15_000, 20_000, 18_000],
        },
      ],
    });
    expect(receipt.ok).toBe(true);
    if (!receipt.ok) return;
    receiptId = receipt.data.receiptId;

    // Aucun stock avant la validation propriétaire.
    expect((await balanceOf(ctx.sites.central))?.availableQty ?? 0).toBe(0);

    const validation = await validateSupplierReceipt(ctx.owner, {
      receiptId,
      decision: 'VALIDATE', confirmMeasuredWeights: true,
      note: 'Pesées conformes.',
    });
    expect(validation.ok).toBe(true);

    const cartons = await ctx.db
      .select()
      .from(inventoryCartons)
      .where(eq(inventoryCartons.productId, ctx.products.tilapia.id));
    const ours = cartons.filter((carton) => carton.packagingVariantId === variantId);
    expect(ours.length).toBe(3);
    expect(ours.map((carton) => carton.netWeightGrams).sort((a, b) => a - b)).toEqual([15_000, 18_000, 20_000]);
    expect(ours.every((carton) => carton.status === 'IN_STOCK')).toBe(true);
    expect(ours.every((carton) => carton.currentSiteId === ctx.sites.central)).toBe(true);
    expect(new Set(ours.map((carton) => carton.cartonReference)).size).toBe(3);

    // Stock central : 3 cartons ET 53 kg — deux indicateurs distincts.
    const central = await balanceOf(ctx.sites.central);
    expect(central?.availableQty).toBe(3);
    expect(central?.availableWeightGrams).toBe(53_000);

    const summary = await summaryFor(ctx.sites.central);
    const row = summary.find((item) => item.packagingVariantId === variantId);
    expect(row?.availableCartons).toBe(3);
    expect(row?.availableWeightGrams).toBe(53_000);
    expect(row?.averageCartonWeightGrams).toBe(Math.round(53_000 / 3));

    // Le lot porte le poids total des cartons physiques.
    const [lot] = await ctx.db
      .select()
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.productId, ctx.products.tilapia.id),
          eq(inventoryLots.siteId, ctx.sites.central),
          eq(inventoryLots.packagingVariantId, variantId)
        )
      );
    expect(lot?.totalWeightGrams).toBe(53_000);

    cartonAId = ours.find((carton) => carton.netWeightGrams === 15_000)!.id;
    cartonBId = ours.find((carton) => carton.netWeightGrams === 20_000)!.id;
    cartonCId = ours.find((carton) => carton.netWeightGrams === 18_000)!.id;
  });

  it('AD2 — pesées incohérentes refusées : une pesée par carton, jamais une moyenne', async () => {
    const bad = await recordSupplierReceipt(ctx.central, {
      supplierId,
      siteId: ctx.sites.central,
      idempotencyKey: uniqKey('kg-reception-bad'),
      lines: [
        {
          packagingVariantId: variantId,
          qtyCartons: 2,
          unitCostFcfa: 18_000,
          cartonWeightsGrams: [15_000],
        },
      ],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('Pesées incohérentes');
  });

  it('AD3 — scénario B : transfert de 2 cartons identifiés (15 + 20 kg = 35 kg)', async () => {
    const proposal = await proposeReplenishment(ctx.central, {
      targetSiteId: ctx.sites.shopA,
      productId: ctx.products.tilapia.id,
      packagingVariantId: variantId,
      proposedQty: 2,
      reason: 'Réassort cartons pesés.',
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;

    const approved = await decideReplenishment(ctx.owner, {
      requestId: proposal.data.requestId,
      decision: 'APPROVE',
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok || !approved.data.transferId) return;
    transferId = approved.data.transferId;

    const [transfer] = await ctx.db.select().from(stockTransfers).where(eq(stockTransfers.id, transferId));
    expect(transfer?.unit).toBe('CARTON');

    const dispatched = await dispatchTransfer(ctx.central, {
      transferId,
      cartonIds: [cartonAId, cartonBId],
    });
    expect(dispatched.ok).toBe(true);

    // Les cartons réels voyagent : poids conservé, statut en transit.
    const inTransit = await ctx.db
      .select()
      .from(inventoryCartons)
      .where(eq(inventoryCartons.status, 'IN_TRANSIT'));
    const moving = inTransit.filter((carton) => carton.packagingVariantId === variantId);
    expect(moving.length).toBe(2);
    expect(moving.map((carton) => carton.netWeightGrams).sort((a, b) => a - b)).toEqual([15_000, 20_000]);
    expect(moving.every((carton) => carton.currentSiteId === ctx.sites.shopA)).toBe(true);

    const centralAfterDispatch = await balanceOf(ctx.sites.central);
    expect(centralAfterDispatch?.availableQty).toBe(1);
    expect(centralAfterDispatch?.availableWeightGrams).toBe(18_000);

    const receivedOk = await receiveTransfer(ctx.sellerA, { transferId, receivedQty: 2, note: 'Pesées vérifiées.' });
    expect(receivedOk.ok).toBe(true);

    const shop = await balanceOf(ctx.sites.shopA);
    expect(shop?.availableQty).toBe(2);
    expect(shop?.availableWeightGrams).toBe(35_000);

    const shopSummary = await summaryFor(ctx.sites.shopA);
    const row = shopSummary.find((item) => item.packagingVariantId === variantId);
    expect(row?.availableCartons).toBe(2);
    expect(row?.availableWeightGrams).toBe(35_000);

    const shopCartons = await ctx.db
      .select()
      .from(inventoryCartons)
      .where(and(eq(inventoryCartons.currentSiteId, ctx.sites.shopA), eq(inventoryCartons.status, 'IN_STOCK')));
    const tilapiaCartons = shopCartons.filter((carton) => carton.packagingVariantId === variantId);
    expect(tilapiaCartons.map((carton) => carton.netWeightGrams).sort((a, b) => a - b)).toEqual([15_000, 20_000]);
  });

  it('AD4 — tarif propriétaire : 2 000 FCFA/kg, versionné et réservé au propriétaire', async () => {
    const forbidden = await setProductKgPrice(ctx.central, {
      productId: ctx.products.tilapia.id,
      pricePerKgFcfa: 2_000,
    });
    expect(forbidden.ok).toBe(false);

    const published = await setProductKgPrice(ctx.owner, {
      productId: ctx.products.tilapia.id,
      pricePerKgFcfa: 2_000,
      reason: 'Tarif tilapia au kilogramme.',
    });
    expect(published.ok).toBe(true);
    if (!published.ok) return;
    expect(published.data.pricePerKgFcfa).toBe(2_000);

    const active = await getActiveKgPrices(ctx.owner);
    expect(active.find((price) => price.productId === ctx.products.tilapia.id)?.pricePerKgFcfa).toBe(2_000);

    // Reprise du même tarif refusée (aucune version inutile).
    const again = await setProductKgPrice(ctx.owner, {
      productId: ctx.products.tilapia.id,
      pricePerKgFcfa: 2_000,
    });
    expect(again.ok).toBe(false);
  });

  it('AD5 — carton indivisible : aucune vente de fraction ni de kilogrammes', async () => {
    await ctx.db
      .update(sites)
      .set({ cartonSalesActivatedAt: new Date() })
      .where(eq(sites.id, ctx.sites.shopA));

    const fractional = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('kg-fraction'),
      items: [{ productId: ctx.products.tilapia.id, qty: 0.5 }],
    });
    expect(fractional.ok).toBe(false);

    // Un carton d'un autre produit ne peut jamais être vendu sous ce produit.
    const mismatch = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('kg-mismatch'),
      items: [{ productId: ctx.products.maquereau.id, cartonIds: [cartonAId] }],
    });
    expect(mismatch.ok).toBe(false);

    // Un carton de l'entrepôt n'est pas vendable depuis la boutique.
    const otherSite = await createCartonSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('kg-other-site'),
      items: [{ productId: ctx.products.tilapia.id, cartonIds: [cartonCId] }],
    });
    expect(otherSite.ok).toBe(false);
  });

  it('AD6 — scénario C : vente de 2 cartons à 2 000 FCFA/kg = 30 000 + 40 000 = 70 000 FCFA', async () => {
    saleKey = uniqKey('kg-sale');
    const sale = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: saleKey,
      items: [{ productId: ctx.products.tilapia.id, cartonIds: [cartonAId, cartonBId] }],
    });
    if (!sale.ok) throw new Error(sale.error);
    saleId = sale.data.saleId;
    expect(sale.data.netTotalFcfa).toBe(70_000);
    expect(sale.data.duplicate).toBe(false);

    const [line] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, saleId));
    expect(line?.unit).toBe('CARTON');
    expect(line?.qty).toBe(2); // toujours un nombre entier de cartons
    expect(line?.pricePerKgFcfaSnapshot).toBe(2_000);
    expect(line?.totalWeightGramsSnapshot).toBe(35_000);
    expect(line?.normalUnitPrice).toBe(2_000);
    expect(line?.lineTotal).toBe(70_000);
    expect(line?.cogs).toBe(36_000); // 2 cartons × 18 000 FCFA de coût d'achat

    // Chaque carton vendu est identifiable avec son poids et son prix.
    const perCarton = await ctx.db
      .select()
      .from(saleCartonAllocations)
      .where(eq(saleCartonAllocations.saleLineId, line!.id));
    expect(perCarton.length).toBe(2);
    const byWeight = new Map(perCarton.map((row) => [row.netWeightGramsSnapshot, row.linePriceFcfa]));
    expect(byWeight.get(15_000)).toBe(30_000);
    expect(byWeight.get(20_000)).toBe(40_000);
    expect(perCarton.every((row) => row.pricePerKgFcfaSnapshot === 2_000)).toBe(true);

    const lotsUsed = await ctx.db.select().from(saleAllocations).where(eq(saleAllocations.saleLineId, line!.id));
    expect(lotsUsed.reduce((sum, row) => sum + row.qty, 0)).toBe(2);

    // Stock restant boutique : 0 carton / 0 kg.
    const shopBalance = await balanceOf(ctx.sites.shopA);
    expect(shopBalance?.availableQty).toBe(0);
    expect(shopBalance?.availableWeightGrams).toBe(0);

    const summary = await summaryFor(ctx.sites.shopA);
    const row = summary.find((item) => item.packagingVariantId === variantId);
    expect(row?.availableCartons ?? 0).toBe(0);
    expect(row?.availableWeightGrams ?? 0).toBe(0);
    expect(row?.soldCartons).toBe(2);
    expect(row?.soldWeightGrams).toBe(35_000);

    const sold = await ctx.db
      .select()
      .from(inventoryCartons)
      .where(and(eq(inventoryCartons.saleId, saleId), eq(inventoryCartons.status, 'SOLD')));
    expect(sold.length).toBe(2);
    expect(sold.every((carton) => carton.soldAt !== null)).toBe(true);

    // L'entrepôt central conserve son carton de 18 kg.
    const central = await balanceOf(ctx.sites.central);
    expect(central?.availableQty).toBe(1);
    expect(central?.availableWeightGrams).toBe(18_000);
  });

  it('AD7 — rejeu idempotent : même clé, même vente, aucun double prélèvement', async () => {
    const replay = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: saleKey,
      items: [{ productId: ctx.products.tilapia.id, cartonIds: [cartonAId, cartonBId] }],
    });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.data.duplicate).toBe(true);
    expect(replay.data.saleId).toBe(saleId);
    expect((await balanceOf(ctx.sites.shopA))?.availableQty).toBe(0);
  });

  it('AD8 — ticket : poids réel et tarif kg figés, prix au carton explicite', async () => {
    const ticket = await getSaleTicket(ctx.owner, saleId);
    expect(ticket.ok).toBe(true);
    if (!ticket.ok) return;
    const line = ticket.data.lines[0];
    expect(line?.unit).toBe('CARTON');
    expect(line?.qty).toBe(2);
    const serialized = JSON.stringify(ticket.data);
    expect(serialized).toContain('70');
    expect(serialized).toContain('35');
  });

  it('AD9 — nouveau tarif kg : les ventes passées restent figées, les suivantes sont revalorisées', async () => {
    const bump = await setProductKgPrice(ctx.owner, {
      productId: ctx.products.tilapia.id,
      pricePerKgFcfa: 2_500,
      reason: 'Hausse du tarif tilapia.',
    });
    expect(bump.ok).toBe(true);

    const [lineAfter] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, saleId));
    expect(lineAfter?.pricePerKgFcfaSnapshot).toBe(2_000);
    expect(lineAfter?.lineTotal).toBe(70_000);

    // Remboursement : les cartons reviennent en stock avec leur poids réel.
    const refund = await refundSale(ctx.owner, { saleId, reason: 'Client absent.' });
    expect(refund.ok).toBe(true);

    const shopBalance = await balanceOf(ctx.sites.shopA);
    expect(shopBalance?.availableQty).toBe(2);
    expect(shopBalance?.availableWeightGrams).toBe(35_000);

    const returned = await ctx.db
      .select()
      .from(inventoryCartons)
      .where(and(eq(inventoryCartons.currentSiteId, ctx.sites.shopA), eq(inventoryCartons.status, 'RETURNED')));
    const ours = returned.filter((carton) => carton.packagingVariantId === variantId);
    expect(ours.map((carton) => carton.netWeightGrams).sort((a, b) => a - b)).toEqual([15_000, 20_000]);

    // Nouvelle vente au nouveau tarif : 35 kg × 2 500 = 87 500 FCFA.
    const resale = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'MOBILE_MONEY',
      idempotencyKey: uniqKey('kg-resale'),
      items: [{ productId: ctx.products.tilapia.id, qty: 2 }],
    });
    if (!resale.ok) throw new Error(resale.error);
    expect(resale.data.netTotalFcfa).toBe(87_500);

    const [newLine] = await ctx.db.select().from(saleLines).where(eq(saleLines.saleId, resale.data.saleId));
    expect(newLine?.pricePerKgFcfaSnapshot).toBe(2_500);
    expect(newLine?.totalWeightGramsSnapshot).toBe(35_000);
    expect((await balanceOf(ctx.sites.shopA))?.availableWeightGrams).toBe(0);
  });

  it('AD10 — stock global : cartons et poids affichés séparément, jamais confondus', async () => {
    const rows = await cartonStockSummary(ctx.db, { organizationId: ctx.organizationId });
    const central = rows.find(
      (row) => row.siteId === ctx.sites.central && row.packagingVariantId === variantId
    );
    expect(central?.availableCartons).toBe(1);
    expect(central?.availableWeightGrams).toBe(18_000);

    const shop = rows.find((row) => row.siteId === ctx.sites.shopA && row.packagingVariantId === variantId);
    expect(shop?.availableCartons ?? 0).toBe(0);
    expect(shop?.availableWeightGrams ?? 0).toBe(0);
    // Seule la dernière vente reste à l'état SOLD (les cartons de la première
    // ont été remis en stock par le remboursement).
    expect(shop?.soldCartons).toBe(2);
    expect(shop?.soldWeightGrams).toBe(35_000);

    // Les soldes pondéraux ne créent jamais de solde legacy PIECE/KG.
    const [legacy] = await ctx.db
      .select()
      .from(stockBalances)
      .where(and(eq(stockBalances.siteId, ctx.sites.shopA), isNull(stockBalances.packagingVariantId)));
    expect(legacy?.availableWeightGrams ?? 0).toBe(0);
  });
});
