import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createSale } from '@/server/services/sales.service';
import { createSellerSignal, proposeReplenishment, decideReplenishment } from '@/server/services/replenishment.service';
import { auditLogs, sales, stockMovements } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('G. Journal immuable et idempotence', () => {
  it('G1 — une vente génère un mouvement de stock immuable référencé', async () => {
    const sale = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('journal'),
      items: [{ productId: ctx.products.maquereau.id, qty: 2 }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    const movements = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.businessRef, sale.data.reference));
    expect(movements.length).toBeGreaterThan(0);
    for (const movement of movements) {
      expect(movement.type).toBe('SALE');
      expect(movement.qty).toBeGreaterThan(0);
    }
  });

  it('G2 — un mouvement de stock ne peut être ni modifié ni supprimé', async () => {
    const [movement] = await ctx.db.select().from(stockMovements).limit(1);
    expect(movement).toBeDefined();
    if (!movement) return;

    const updateError = await captureError(
      ctx.db.update(stockMovements).set({ qty: 1 }).where(eq(stockMovements.id, movement.id))
    );
    expect(updateError).toContain('immuable');

    const deleteError = await captureError(
      ctx.db.delete(stockMovements).where(eq(stockMovements.id, movement.id))
    );
    expect(deleteError).toContain('immuable');
  });

  it('G3 — le journal d’audit est également inaltérable', async () => {
    const [entry] = await ctx.db.select().from(auditLogs).limit(1);
    expect(entry).toBeDefined();
    if (!entry) return;

    const updateError = await captureError(
      ctx.db.update(auditLogs).set({ summary: 'falsifié' }).where(eq(auditLogs.id, entry.id))
    );
    expect(updateError).toContain('immuable');
    const deleteError = await captureError(ctx.db.delete(auditLogs).where(eq(auditLogs.id, entry.id)));
    expect(deleteError).toContain('immuable');
  });

  it('G4 — la clé d’idempotence est unique au niveau de la base', async () => {
    const key = uniqKey('unique');
    const sale = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: key,
      items: [{ productId: ctx.products.sardine.id, qty: 1 }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;

    const [existing] = await ctx.db.select().from(sales).where(eq(sales.id, sale.data.saleId));
    expect(existing).toBeDefined();
    if (!existing) return;

    await expect(
      ctx.db.insert(sales).values({
        organizationId: existing.organizationId,
        reference: `DUP-${Date.now()}`,
        siteId: existing.siteId,
        sellerId: existing.sellerId,
        cashSessionId: existing.cashSessionId,
        paymentMethod: 'CASH',
        subtotalNormal: 1000,
        discountTotal: 0,
        netTotal: 1000,
        totalCogs: 0,
        idempotencyKey: key,
        createdBy: existing.sellerId,
      })
    ).rejects.toThrow();
  });

  it('G5 — chaque décision d’approbation est journalisée', async () => {
    const signal = await createSellerSignal(ctx.sellerA, {
      productId: ctx.products.tilapia.id,
      siteId: ctx.sites.shopA,
      indicatedQty: 10,
      note: 'Contrôle du journal d’audit.',
    });
    expect(signal.ok).toBe(true);
    if (!signal.ok) return;

    const proposal = await proposeReplenishment(ctx.central, {
      targetSiteId: ctx.sites.shopA,
      productId: ctx.products.tilapia.id,
      proposedQty: 10,
      alertId: signal.data.alertId,
      reason: 'Réassort pour audit.',
    });
    expect(proposal.ok).toBe(true);
    if (!proposal.ok) return;

    const decision = await decideReplenishment(ctx.owner, {
      requestId: proposal.data.requestId,
      decision: 'REJECT',
      ownerNote: 'Refus motivé pour le test.',
    });
    expect(decision.ok).toBe(true);

    const logs = await ctx.db.select().from(auditLogs);
    expect(logs.some((log) => log.action === 'REPLENISHMENT_REJECTED')).toBe(true);
    expect(logs.every((log) => log.actorId !== null)).toBe(true);
  });
});

/** Capture le message complet (y compris `cause`) d'une requête refusée par la base. */
async function captureError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'aucune erreur';
  } catch (error) {
    const parts: string[] = [(error as Error).message];
    let current: unknown = (error as { cause?: unknown }).cause;
    while (current && typeof current === 'object') {
      parts.push((current as Error).message ?? '');
      current = (current as { cause?: unknown }).cause;
    }
    return parts.join(' | ');
  }
}
