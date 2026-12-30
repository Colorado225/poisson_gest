import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { runCommand } from '@/server/services/commands';
import { replenishmentAlerts } from '@/server/db/schema';
import { buildSnapshot } from '@/server/dal/snapshot';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('H. Couche de commandes (interface ↔ services)', () => {
  it('H1 — une commande valide est exécutée par le service concerné', async () => {
    const result = await runCommand(ctx.sellerA, {
      type: 'CREATE_SELLER_SIGNAL',
      input: {
        productId: ctx.products.sardine.id,
        siteId: ctx.sites.shopA,
        urgency: 'NORMAL',
        indicatedQty: 4_000,
        note: 'Commande de test.',
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const alertId = (result.data as { alertId?: string }).alertId;
    expect(alertId).toBeTruthy();

    const [alert] = await ctx.db
      .select()
      .from(replenishmentAlerts)
      .where(eq(replenishmentAlerts.id, alertId ?? ''));
    expect(alert?.siteId).toBe(ctx.sites.shopA);
  });

  it('H2 — une commande inconnue est refusée sans effet de bord', async () => {
    const result = await runCommand(ctx.owner, { type: 'DROP_DATABASE', input: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('Commande inconnue');
  });

  it('H3 — les permissions sont vérifiées dans la commande, pas seulement dans l’UI', async () => {
    const result = await runCommand(ctx.sellerB, {
      type: 'CREATE_PROMOTION',
      input: {
        name: 'Promotion pirate',
        discountType: 'PERCENTAGE',
        discountValue: 50,
        targetScope: 'PRODUCTS',
        targetProductIds: [ctx.products.thon.id],
        targetSiteIds: [ctx.sites.shopB],
        quotaPerSite: 100,
      },
    });
    expect(result.ok).toBe(false);
  });

  it('H4 — l’instantané est filtré par établissement pour un vendeur', async () => {
    const sellerSnapshot = await buildSnapshot(ctx.sellerA);
    const ownerSnapshot = await buildSnapshot(ctx.owner);

    const sellerSiteIds = sellerSnapshot.sites.map((site) => site.id);
    expect(sellerSiteIds).toContain(ctx.sites.shopA);
    expect(sellerSiteIds).not.toContain(ctx.sites.shopB);
    expect(ownerSnapshot.sites.length).toBe(3);

    const foreignBalance = sellerSnapshot.balances.find((balance) => balance.siteId !== ctx.sites.shopA);
    expect(foreignBalance).toBeUndefined();
  });
});
