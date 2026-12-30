import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  createSellerSignal,
  decideReplenishment,
  proposeReplenishment,
} from '@/server/services/replenishment.service';
import { dispatchTransfer, receiveTransfer } from '@/server/services/transfer.service';
import {
  inventoryLots,
  replenishmentAlerts,
  replenishmentRequests,
  stockAnomalies,
  stockBalances,
  stockTransfers,
} from '@/server/db/schema';
import { bootstrap, stockOf, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('D. Chaîne alerte → proposition → approbation → expédition → réception', () => {
  it('D1 — aucune expédition n’existe avant l’approbation propriétaire', async () => {
    const transfersBefore = await ctx.db.select().from(stockTransfers);

    const signal = await createSellerSignal(ctx.sellerA, {
      productId: ctx.products.maquereau.id,
      siteId: ctx.sites.shopA,
      urgency: 'URGENT',
      indicatedQty: 20,
      note: 'Rupture probable avant le week-end.',
    });
    expect(signal.ok).toBe(true);
    if (!signal.ok) return;

    const [alert] = await ctx.db
      .select()
      .from(replenishmentAlerts)
      .where(eq(replenishmentAlerts.id, signal.data.alertId));
    expect(alert?.status).toBe('ACTIVE');

    const proposal = await proposeReplenishment(ctx.central, {
      targetSiteId: ctx.sites.shopA,
      productId: ctx.products.maquereau.id,
      proposedQty: 20,
      alertId: signal.data.alertId,
      reason: 'Réassort recommandé avant le week-end.',
      centralNote: 'Stock central suffisant.',
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;

    const [request] = await ctx.db
      .select()
      .from(replenishmentRequests)
      .where(eq(replenishmentRequests.id, proposal.data.requestId));
    expect(request?.status).toBe('PENDING_OWNER_APPROVAL');
    expect(request?.proposedBy).toBe(ctx.central.id);

    // Aucun transfert n'est créé tant que le propriétaire n'a pas décidé.
    const transfersAfterProposal = await ctx.db.select().from(stockTransfers);
    expect(transfersAfterProposal.length).toBe(transfersBefore.length);

    // Le responsable central ne peut pas s'auto-approuver.
    const selfApproval = await decideReplenishment(ctx.central, {
      requestId: proposal.data.requestId,
      decision: 'APPROVE',
      approvedQty: 20,
    });
    expect(selfApproval.ok).toBe(false);
  });

  it('D2 — l’approbation crée un transfert préparé et réserve le stock central', async () => {
    const [request] = await ctx.db
      .select()
      .from(replenishmentRequests)
      .where(eq(replenishmentRequests.status, 'PENDING_OWNER_APPROVAL'))
      .limit(1);
    expect(request).toBeDefined();
    if (!request) return;

    const centralBefore = await stockOf(ctx.db, ctx.sites.central, request.productId);
    const approved = await decideReplenishment(ctx.owner, {
      requestId: request.id,
      decision: 'APPROVE',
      approvedQty: 20,
      ownerNote: 'Validé pour la démonstration.',
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.data.transferId).toBeTruthy();

    const [transfer] = await ctx.db
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, approved.data.transferId ?? ''));
    expect(transfer?.status).toBe('PREPARING');
    expect(transfer?.approvedQty).toBe(20);

    const [centralBalance] = await ctx.db
      .select()
      .from(stockBalances)
      .where(
        and(eq(stockBalances.siteId, ctx.sites.central), eq(stockBalances.productId, request.productId))
      );
    expect(centralBalance?.reservedQty).toBeGreaterThanOrEqual(20);
    expect(await stockOf(ctx.db, ctx.sites.central, request.productId)).toBe(centralBefore);
  });

  it('D3 — l’expédition débite le central et met la quantité en transit', async () => {
    const [transfer] = await ctx.db
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.status, 'PREPARING'))
      .limit(1);
    expect(transfer).toBeDefined();
    if (!transfer) return;

    const refused = await dispatchTransfer(ctx.sellerA, { transferId: transfer.id });
    expect(refused.ok).toBe(false);

    const centralBefore = await stockOf(ctx.db, ctx.sites.central, transfer.productId);
    const shopBefore = await stockOf(ctx.db, ctx.sites.shopA, transfer.productId);

    const dispatched = await dispatchTransfer(ctx.central, { transferId: transfer.id });
    expect(dispatched.ok).toBe(true);

    expect(await stockOf(ctx.db, ctx.sites.central, transfer.productId)).toBe(centralBefore - 20);
    expect(await stockOf(ctx.db, ctx.sites.shopA, transfer.productId)).toBe(shopBefore);

    const [shopBalance] = await ctx.db
      .select()
      .from(stockBalances)
      .where(and(eq(stockBalances.siteId, ctx.sites.shopA), eq(stockBalances.productId, transfer.productId)));
    expect(shopBalance?.inTransitQty).toBe(20);

    // La réservation d'approbation est intégralement libérée à l'expédition.
    const [centralAfterDispatch] = await ctx.db
      .select()
      .from(stockBalances)
      .where(and(eq(stockBalances.siteId, ctx.sites.central), eq(stockBalances.productId, transfer.productId)));
    expect(centralAfterDispatch?.reservedQty).toBe(0);
  });

  it('D4 — réception partielle : seule la quantité confirmée entre en stock', async () => {
    const [transfer] = await ctx.db
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.status, 'DISPATCHED'))
      .limit(1);
    expect(transfer).toBeDefined();
    if (!transfer) return;

    const shopBefore = await stockOf(ctx.db, ctx.sites.shopA, transfer.productId);

    const wrongShop = await receiveTransfer(ctx.sellerB, { transferId: transfer.id, receivedQty: 5 });
    expect(wrongShop.ok).toBe(false);

    const tooMuch = await receiveTransfer(ctx.sellerA, { transferId: transfer.id, receivedQty: 21 });
    expect(tooMuch.ok).toBe(false);

    const partial = await receiveTransfer(ctx.sellerA, {
      transferId: transfer.id,
      receivedQty: 12,
      note: 'Deux cartons manquants au déchargement.',
    });
    expect(partial.ok).toBe(true);
    expect(await stockOf(ctx.db, ctx.sites.shopA, transfer.productId)).toBe(shopBefore + 12);

    const [afterPartial] = await ctx.db.select().from(stockTransfers).where(eq(stockTransfers.id, transfer.id));
    expect(afterPartial?.status).toBe('PARTIALLY_RECEIVED');
    expect(afterPartial?.receivedQty).toBe(12);

    const anomalies = await ctx.db
      .select()
      .from(stockAnomalies)
      .where(eq(stockAnomalies.sourceType, 'TRANSFER_DISCREPANCY'));
    expect(anomalies.length).toBeGreaterThan(0);

    const completed = await receiveTransfer(ctx.sellerA, {
      transferId: transfer.id,
      receivedQty: 8,
      note: 'Complément reçu.',
    });
    expect(completed.ok).toBe(true);
    expect(await stockOf(ctx.db, ctx.sites.shopA, transfer.productId)).toBe(shopBefore + 20);

    const [finalTransfer] = await ctx.db.select().from(stockTransfers).where(eq(stockTransfers.id, transfer.id));
    expect(finalTransfer?.status).toBe('RECEIVED');

    const [request] = await ctx.db
      .select()
      .from(replenishmentRequests)
      .where(eq(replenishmentRequests.id, transfer.replenishmentRequestId ?? ''));
    expect(request?.status).toBe('COMPLETED');
  });

  it('D4bis — une expédition partielle ne laisse aucune réservation orpheline', async () => {
    const signal = await createSellerSignal(ctx.sellerA, {
      productId: ctx.products.tilapia.id,
      siteId: ctx.sites.shopA,
      indicatedQty: 10,
      note: 'Réassort partiel de test.',
    });
    expect(signal.ok).toBe(true);
    if (!signal.ok) return;

    const proposal = await proposeReplenishment(ctx.central, {
      targetSiteId: ctx.sites.shopA,
      productId: ctx.products.tilapia.id,
      proposedQty: 10,
      alertId: signal.data.alertId,
      reason: 'Réassort partiel de test.',
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;

    const approved = await decideReplenishment(ctx.owner, {
      requestId: proposal.data.requestId,
      decision: 'APPROVE',
      approvedQty: 10,
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok || !approved.data.transferId) return;

    const centralBefore = await stockOf(ctx.db, ctx.sites.central, ctx.products.tilapia.id);
    const dispatched = await dispatchTransfer(ctx.central, {
      transferId: approved.data.transferId,
      dispatchQty: 4,
    });
    expect(dispatched.ok).toBe(true);

    expect(await stockOf(ctx.db, ctx.sites.central, ctx.products.tilapia.id)).toBe(centralBefore - 4);

    const [centralBalance] = await ctx.db
      .select()
      .from(stockBalances)
      .where(
        and(eq(stockBalances.siteId, ctx.sites.central), eq(stockBalances.productId, ctx.products.tilapia.id))
      );
    expect(centralBalance?.reservedQty).toBe(0);

    const [transfer] = await ctx.db
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, approved.data.transferId));
    expect(transfer?.status).toBe('DISPATCHED');
    expect(transfer?.dispatchedQty).toBe(4);

    const received = await receiveTransfer(ctx.sellerA, {
      transferId: approved.data.transferId,
      receivedQty: 4,
      note: 'Réception du reliquat partiel.',
    });
    expect(received.ok).toBe(true);
  });

  it('D5 — les lots de la boutique proviennent du lot central expédié', async () => {
    const lots = await ctx.db
      .select()
      .from(inventoryLots)
      .where(and(eq(inventoryLots.siteId, ctx.sites.shopA), eq(inventoryLots.status, 'AVAILABLE')));
    expect(lots.some((lot) => lot.parentLotId !== null)).toBe(true);
  });
});
