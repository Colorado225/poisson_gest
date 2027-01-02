// Fixtures d’ouverture : pesées synthétiques explicites 12 001 g, jamais tirées du nominal.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { recordOpeningStock } from '@/server/services/opening-stock.service';
import {
  createSellerSignal,
  decideReplenishment,
  proposeReplenishment,
} from '@/server/services/replenishment.service';
import { dispatchTransfer, receiveTransfer } from '@/server/services/transfer.service';
import { recordDailyCount, resolveAnomaly } from '@/server/services/stock-count.service';
import { allocateFromLots, checkLowStock, variantCondition } from '@/server/services/stock.service';
import { updateThreshold } from '@/server/services/pricing.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import {
  inventoryLots,
  sites,
  replenishmentAlerts,
  replenishmentRequests,
  stockAnomalies,
  stockBalances,
  stockCountLines,
  stockMovements,
  stockTransfers,
} from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;
let variant12Id = '';
let variant15Id = '';
let openingKey = '';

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

beforeAll(async () => {
  ctx = await bootstrap();
  const v12 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-S',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!v12.ok) throw new Error(v12.error);
  variant12Id = v12.data.variantId;
  const v15 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-15KG-S',
    label: 'Carton 15 kg',
    netWeightGrams: 15_000,
  });
  if (!v15.ok) throw new Error(v15.error);
  variant15Id = v15.data.variantId;
});

afterAll(async () => {
  await ctx.close();
});

describe('S. Stock et logistique en cartons (Phase 2)', () => {
  it('S1 — ouverture de stock propriétaire : lot, solde du format et mouvement OPENING_STOCK atomiques', async () => {
    openingKey = `opening-s1-${Date.now()}`;
    const result = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: variant12Id,
      qty: 100,
      cartonWeightsGrams: Array(100).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 2000,
      idempotencyKey: openingKey,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.duplicate).toBe(false);

    const [lot] = await ctx.db.select().from(inventoryLots).where(eq(inventoryLots.id, result.data.lotId));
    expect(lot?.packagingVariantId).toBe(variant12Id);
    expect(lot?.unit).toBe('CARTON');
    expect(lot?.availableQty).toBe(100);
    expect(lot?.unitCost).toBe(2000);

    const balance = await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id);
    expect(balance?.availableQty).toBe(100);

    // Filtré par variante : le seed démo (Phase 8) contient ses propres
    // mouvements OPENING_STOCK sur d'autres formats.
    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.type, 'OPENING_STOCK'),
          eq(stockMovements.packagingVariantId, variant12Id)
        )
      );
    expect(movements.length).toBe(1);
    expect(movements[0]?.packagingVariantId).toBe(variant12Id);
    expect(movements[0]?.qty).toBe(100);
  });

  it('S2 — rejeu idempotent : même clé = même lot sans double stock ; clé réutilisée autrement = refus', async () => {
    const replay = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: variant12Id,
      qty: 100,
      cartonWeightsGrams: Array(100).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 2000,
      idempotencyKey: openingKey,
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) expect(replay.data.duplicate).toBe(true);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(100);

    const conflict = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: variant12Id,
      qty: 999,
      cartonWeightsGrams: Array(999).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 2000,
      idempotencyKey: openingKey,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error).toContain('idempotence');
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(100);
  });

  it('S3 — ni le responsable central ni le vendeur ne peuvent ouvrir de stock', async () => {
    const input = {
      siteId: ctx.sites.central,
      packagingVariantId: variant12Id,
      qty: 5,
      cartonWeightsGrams: Array(5).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 1000,
      idempotencyKey: `opening-s3-${Date.now()}`,
    };
    const byCentral = await recordOpeningStock(ctx.central, input);
    expect(byCentral.ok).toBe(false);
    const bySeller = await recordOpeningStock(ctx.sellerA, input);
    expect(bySeller.ok).toBe(false);
  });

  it('S4 — le second format a son propre solde ; le solde legacy du produit n’est jamais touché', async () => {
    const legacyBefore = await balanceOf(ctx.sites.central, ctx.products.tilapia.id, null);
    const result = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: variant15Id,
      qty: 40,
      cartonWeightsGrams: Array(40).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 3000,
      idempotencyKey: `opening-s4-${Date.now()}`,
    });
    expect(result.ok).toBe(true);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant15Id))?.availableQty).toBe(40);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(100);
    const legacyAfter = await balanceOf(ctx.sites.central, ctx.products.tilapia.id, null);
    expect(legacyAfter?.availableQty ?? 0).toBe(legacyBefore?.availableQty ?? 0);
    expect(legacyAfter?.packagingVariantId ?? null).toBeNull();
  });

  it('S5 — quantité nulle, format inconnu ou coût négatif refusés sans écriture', async () => {
    const zero = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: variant12Id,
      qty: 0,
      cartonWeightsGrams: Array(0).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 1000,
      idempotencyKey: `opening-s5a-${Date.now()}`,
    });
    expect(zero.ok).toBe(false);
    const unknown = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: '11111111-1111-1111-1111-111111111111',
      qty: 5,
      cartonWeightsGrams: Array(5).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 1000,
      idempotencyKey: `opening-s5b-${Date.now()}`,
    });
    expect(unknown.ok).toBe(false);
    const negativeCost = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: variant12Id,
      qty: 5,
      cartonWeightsGrams: Array(5).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: -1,
      idempotencyKey: `opening-s5c-${Date.now()}`,
    });
    expect(negativeCost.ok).toBe(false);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(100);
  });

  it('S6 — demande par format : proposition 12 kg, approbation propriétaire, réserve du seul solde 12 kg', async () => {
    // Un format qui n'appartient pas au produit est refusé.
    const mismatch = await proposeReplenishment(ctx.central, {
      targetSiteId: ctx.sites.shopA,
      productId: ctx.products.maquereau.id,
      packagingVariantId: variant12Id,
      proposedQty: 10,
      reason: 'Format incompatible.',
    });
    expect(mismatch.ok).toBe(false);

    const proposal = await proposeReplenishment(ctx.central, {
      targetSiteId: ctx.sites.shopA,
      productId: ctx.products.tilapia.id,
      packagingVariantId: variant12Id,
      proposedQty: 30,
      reason: 'Réassort cartons 12 kg de la boutique A.',
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;

    const [request] = await ctx.db
      .select()
      .from(replenishmentRequests)
      .where(eq(replenishmentRequests.id, proposal.data.requestId));
    expect(request?.packagingVariantId).toBe(variant12Id);
    expect(request?.unit).toBe('CARTON');

    const approved = await decideReplenishment(ctx.owner, {
      requestId: proposal.data.requestId,
      decision: 'APPROVE',
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok || !approved.data.transferId) return;

    const [transfer] = await ctx.db
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, approved.data.transferId));
    expect(transfer?.packagingVariantId).toBe(variant12Id);
    expect(transfer?.unit).toBe('CARTON');

    const central12 = await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id);
    expect(central12?.reservedQty).toBe(30);
    const central15 = await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant15Id);
    expect(central15?.reservedQty).toBe(0);
  });

  it('S7 — expédition et réception déplacent le format seul, lots destinataires compris', async () => {
    const [transfer] = await ctx.db
      .select()
      .from(stockTransfers)
      .where(and(eq(stockTransfers.packagingVariantId, variant12Id)))
      .orderBy(stockTransfers.createdAt)
      .limit(1);
    expect(transfer).toBeTruthy();
    if (!transfer) return;

    const dispatched = await dispatchTransfer(ctx.central, { transferId: transfer.id });
    expect(dispatched.ok).toBe(true);

    const central12 = await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id);
    expect(central12?.availableQty).toBe(70);
    expect(central12?.reservedQty).toBe(0);
    const shopTransit = await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id);
    expect(shopTransit?.inTransitQty).toBe(30);
    expect(shopTransit?.availableQty).toBe(0);

    const received = await receiveTransfer(ctx.sellerA, { transferId: transfer.id, receivedQty: 30 });
    expect(received.ok).toBe(true);

    const shop12 = await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id);
    expect(shop12?.availableQty).toBe(30);
    expect(shop12?.inTransitQty).toBe(0);

    const shopLots = await ctx.db
      .select()
      .from(inventoryLots)
      .where(
        and(eq(inventoryLots.siteId, ctx.sites.shopA), eq(inventoryLots.packagingVariantId, variant12Id))
      );
    expect(shopLots.length).toBe(1);
    expect(shopLots[0]?.availableQty).toBe(30);
  });

  it('S8 — l’allocation FEFO/FIFO ne mélange jamais les formats ni le legacy', async () => {
    // 50 cartons 15 kg demandés alors que 40 existent : refus, aucun prélèvement croisé.
    await expect(
      allocateFromLots(ctx.db, {
        siteId: ctx.sites.central,
        productId: ctx.products.tilapia.id,
        qty: 50,
        packagingVariantId: variant15Id,
      })
    ).rejects.toThrow(/Lots insuffisants/);

    const allocations = await allocateFromLots(ctx.db, {
      siteId: ctx.sites.central,
      productId: ctx.products.tilapia.id,
      qty: 10,
      packagingVariantId: variant15Id,
    });
    expect(allocations.length).toBeGreaterThan(0);
    expect(allocations.every((a) => a.packagingVariantId === variant15Id)).toBe(true);
    expect(allocations.reduce((sum, a) => sum + a.qty, 0)).toBe(10);
  });

  it('S9 — comptage par format conservé ; correction agrégée interdite sans identifier les cartons', async () => {
    // Solde 15 kg central = 40 (l'allocation S8 n'a pas touché le solde).
    const count = await recordDailyCount(ctx.central, {
      siteId: ctx.sites.central,
      productId: ctx.products.tilapia.id,
      packagingVariantId: variant15Id,
      physicalQty: 35,
      comment: 'Comptage format 15 kg.',
    });
    expect(count.ok).toBe(true);
    if (!count.ok) return;

    const lines = await ctx.db
      .select()
      .from(stockCountLines)
      .where(eq(stockCountLines.countId, count.data.countId));
    expect(lines.length).toBe(1);
    expect(lines[0]?.packagingVariantId).toBe(variant15Id);
    expect(lines[0]?.unit).toBe('CARTON');
    expect(lines[0]?.discrepancyQty).toBe(-5);

    const [anomaly] = await ctx.db
      .select()
      .from(stockAnomalies)
      .where(and(eq(stockAnomalies.packagingVariantId, variant15Id)))
      .limit(1);
    expect(anomaly?.status).toBe('PENDING_OWNER');
    if (!anomaly) return;

    const resolved = await resolveAnomaly(ctx.owner, {
      anomalyId: anomaly.id,
      decision: 'APPROVE_ADJUSTMENT',
      note: 'Écart confirmé après recomptage.',
    });
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.error).toContain('Ajustement agrégé fermé');
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant15Id))?.availableQty).toBe(40);
    expect((await balanceOf(ctx.sites.central, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(70);
  });

  it('S10 — seuil et alertes par format : l’alerte 12 kg et l’alerte legacy coexistent indépendamment', async () => {
    const threshold = await updateThreshold(ctx.owner, {
      siteId: ctx.sites.shopA,
      productId: ctx.products.tilapia.id,
      packagingVariantId: variant12Id,
      minQty: 50,
    });
    expect(threshold.ok).toBe(true);

    await checkLowStock(ctx.db, {
      organizationId: ctx.organizationId,
      siteId: ctx.sites.shopA,
      productId: ctx.products.tilapia.id,
      packagingVariantId: variant12Id,
    });

    const cartonAlerts = await ctx.db
      .select()
      .from(replenishmentAlerts)
      .where(
        and(
          eq(replenishmentAlerts.siteId, ctx.sites.shopA),
          eq(replenishmentAlerts.packagingVariantId, variant12Id),
          eq(replenishmentAlerts.status, 'ACTIVE')
        )
      );
    expect(cartonAlerts.length).toBe(1);

    // Signalement legacy (produit entier) : alerte distincte, aucun conflit d'unicité.
    const legacySignal = await createSellerSignal(ctx.sellerA, {
      productId: ctx.products.tilapia.id,
      siteId: ctx.sites.shopA,
      urgency: 'NORMAL',
      note: 'Besoin legacy signalé.',
    });
    expect(legacySignal.ok).toBe(true);
    if (!legacySignal.ok) return;
    const [legacyAlert] = await ctx.db
      .select()
      .from(replenishmentAlerts)
      .where(eq(replenishmentAlerts.id, legacySignal.data.alertId));
    expect(legacyAlert?.packagingVariantId ?? null).toBeNull();

    // Signalement du format : regroupé dans l'alerte 12 kg déjà active.
    const cartonSignal = await createSellerSignal(ctx.sellerA, {
      productId: ctx.products.tilapia.id,
      packagingVariantId: variant12Id,
      siteId: ctx.sites.shopA,
      urgency: 'URGENT',
      note: 'Besoin 12 kg signalé.',
    });
    expect(cartonSignal.ok).toBe(true);
    if (cartonSignal.ok) expect(cartonSignal.data.alertId).toBe(cartonAlerts[0]?.id);
  });

  it('S11 — le snapshot expose le format sur soldes, lots, mouvements et transferts (coûts toujours rédigés pour le vendeur)', async () => {
    const ownerSnapshot = await buildSnapshot(ctx.owner);
    const balance12 = ownerSnapshot.balances.find(
      (b) => b.siteId === ctx.sites.central && b.packagingVariantId === variant12Id
    );
    expect(balance12?.availableQty).toBe(70);

    const opening = ownerSnapshot.movements.find(
      (m) => m.type === 'OPENING_STOCK' && m.packagingVariantId === variant12Id
    );
    expect(opening?.packagingVariantId).toBe(variant12Id);

    const transfer = ownerSnapshot.transfers.find((t) => t.packagingVariantId === variant12Id);
    expect(transfer?.unit).toBe('CARTON');
    expect(transfer?.lotAllocations[0]?.packagingVariantId).toBe(variant12Id);

    const sellerSnapshot = await buildSnapshot(ctx.sellerA);
    const sellerLot = sellerSnapshot.lots.find((l) => l.packagingVariantId === variant12Id);
    expect(sellerLot?.unitCostFcfa).toBe(0);
    expect(sellerSnapshot.balances.some((b) => b.packagingVariantId === variant12Id)).toBe(true);
  });

  it('S12 — l’ancien drapeau de bascule ne remplace plus les pesées et le contrôle OWNER du stock initial', async () => {
    await ctx.db
      .update(sites)
      .set({ cartonSalesActivatedAt: new Date() })
      .where(eq(sites.id, ctx.sites.shopA));

    const shopOpening = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.shopA,
      packagingVariantId: variant12Id,
      qty: 5,
      cartonWeightsGrams: Array(5).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 2000,
      idempotencyKey: `opening-s12-${Date.now()}`,
    });
    expect(shopOpening.ok).toBe(true);
    expect((await balanceOf(ctx.sites.shopA, ctx.products.tilapia.id, variant12Id))?.availableQty).toBe(35);

    // La préparation des autres boutiques (et du central) reste possible.
    const allowed = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.central,
      packagingVariantId: variant12Id,
      qty: 5,
      cartonWeightsGrams: Array(5).fill(12001), confirmMeasuredWeights: true, note: 'Relevé initial synthétique signé',
      unitCostFcfa: 2000,
      idempotencyKey: `opening-s12-central-${Date.now()}`,
    });
    expect(allowed.ok).toBe(true);

    await ctx.db
      .update(sites)
      .set({ cartonSalesActivatedAt: null })
      .where(eq(sites.id, ctx.sites.shopA));
  });
});
