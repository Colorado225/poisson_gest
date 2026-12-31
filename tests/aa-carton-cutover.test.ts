import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createPackagingVariant } from '@/server/services/carton-catalog.service';
import { updateCartonPrice } from '@/server/services/carton-pricing.service';
import { recordOpeningStock } from '@/server/services/opening-stock.service';
import { createCartonSale, createSale } from '@/server/services/sales.service';
import { createSite, setSiteCartonSalesActivation } from '@/server/services/organization.service';
import { sendMessage } from '@/server/services/messaging.service';
import { buildSnapshot } from '@/server/dal/snapshot';
import { auditLogs, conversations, sites } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;
let variantId = '';

async function siteActivation(siteId: string) {
  const [site] = await ctx.db.select().from(sites).where(eq(sites.id, siteId));
  return site?.cartonSalesActivatedAt ?? null;
}

beforeAll(async () => {
  ctx = await bootstrap();

  const v = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-AA',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
  });
  if (!v.ok) throw new Error(v.error);
  variantId = v.data.variantId;

  const price = await updateCartonPrice(ctx.owner, {
    packagingVariantId: variantId,
    priceAmount: 30_000,
    reason: 'Tarif de lancement Phase 8.',
  });
  if (!price.ok) throw new Error(price.error);

  // Stocks initiaux cartons des deux boutiques, AVANT toute activation
  // (procédure de préparation Phase 2/8).
  for (const siteId of [ctx.sites.shopA, ctx.sites.shopB]) {
    const opening = await recordOpeningStock(ctx.owner, {
      siteId,
      packagingVariantId: variantId,
      qty: 20,
      unitCostFcfa: 10_000,
      idempotencyKey: uniqKey('opening-aa'),
    });
    if (!opening.ok) throw new Error(opening.error);
  }
});

afterAll(async () => {
  await ctx.close();
});

describe('Phase 8 — bascule POS carton boutique par boutique', () => {
  it('AA1 : activation — propriétaire seul, boutiques uniquement, idempotente et auditée', async () => {
    expect(
      (await setSiteCartonSalesActivation(ctx.central, { siteId: ctx.sites.shopA, activated: true })).ok
    ).toBe(false);
    expect(
      (await setSiteCartonSalesActivation(ctx.sellerA, { siteId: ctx.sites.shopA, activated: true })).ok
    ).toBe(false);
    // L'entrepôt central n'a pas de caisse : activation refusée.
    expect(
      (await setSiteCartonSalesActivation(ctx.owner, { siteId: ctx.sites.central, activated: true })).ok
    ).toBe(false);
    // Site hors organisation : refusé.
    expect(
      (
        await setSiteCartonSalesActivation(ctx.owner, {
          siteId: '00000000-0000-0000-0000-000000000000',
          activated: true,
        })
      ).ok
    ).toBe(false);

    const activated = await setSiteCartonSalesActivation(ctx.owner, {
      siteId: ctx.sites.shopA,
      activated: true,
      reason: 'Préparation bascule boutique A',
    });
    expect(activated.ok).toBe(true);
    if (activated.ok) {
      expect(activated.data.activated).toBe(true);
      expect(activated.data.activatedAt).not.toBeNull();
    }
    const firstDate = await siteActivation(ctx.sites.shopA);
    expect(firstDate).not.toBeNull();

    // Idempotence : réactiver ne change pas la date.
    const again = await setSiteCartonSalesActivation(ctx.owner, { siteId: ctx.sites.shopA, activated: true });
    expect(again.ok).toBe(true);
    expect((await siteActivation(ctx.sites.shopA))?.toISOString()).toBe(firstDate?.toISOString());

    const audits = await ctx.db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, ctx.organizationId),
          eq(auditLogs.action, 'SITE_CARTON_SALES_ACTIVATED'),
          eq(auditLogs.entityId, ctx.sites.shopA)
        )
      );
    expect(audits.length).toBeGreaterThanOrEqual(1);
  });

  it('AA2 : indépendance des boutiques — cartons là où c’est activé, legacy ailleurs', async () => {
    // Boutique B non activée : POS carton refusé.
    const cartonB = await createCartonSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('carton-aa-b'),
      items: [{ packagingVariantId: variantId, qty: 1 }],
    });
    expect(cartonB.ok).toBe(false);
    if (!cartonB.ok) expect(cartonB.error).toContain('pas encore activées');

    // Boutique A activée : vente carton acceptée.
    const cartonA = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('carton-aa-a'),
      items: [{ packagingVariantId: variantId, qty: 1 }],
    });
    expect(cartonA.ok).toBe(true);

    // Boutique A activée : nouvelle vente legacy refusée.
    const legacyA = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('legacy-aa-a'),
      items: [{ productId: ctx.products.tilapia.id, qty: 1 }],
    });
    expect(legacyA.ok).toBe(false);
    if (!legacyA.ok) expect(legacyA.error).toContain('activées pour cette boutique');

    // Boutique B non activée : la vente legacy reste possible (déploiement progressif).
    const legacyB = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('legacy-aa-b'),
      items: [{ productId: ctx.products.tilapia.id, qty: 1 }],
    });
    expect(legacyB.ok).toBe(true);
  });

  it('AA3 : désactivation = retour arrière — legacy rouvert, cartons refermés, réactivation possible', async () => {
    const off = await setSiteCartonSalesActivation(ctx.owner, {
      siteId: ctx.sites.shopA,
      activated: false,
      reason: 'Retour arrière test',
    });
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.data.activatedAt).toBeNull();

    const carton = await createCartonSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('carton-aa-off'),
      items: [{ packagingVariantId: variantId, qty: 1 }],
    });
    expect(carton.ok).toBe(false);

    const legacy = await createSale(ctx.sellerA, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('legacy-aa-off'),
      items: [{ productId: ctx.products.tilapia.id, qty: 1 }],
    });
    expect(legacy.ok).toBe(true);

    const on = await setSiteCartonSalesActivation(ctx.owner, { siteId: ctx.sites.shopA, activated: true });
    expect(on.ok).toBe(true);
    expect(await siteActivation(ctx.sites.shopA)).not.toBeNull();
  });

  it('AA4 : ouverture de stock — refusée sur la boutique activée, possible sur les autres', async () => {
    const refused = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.shopA,
      packagingVariantId: variantId,
      qty: 3,
      unitCostFcfa: 10_000,
      idempotencyKey: uniqKey('opening-aa-refused'),
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain('activées');

    const allowed = await recordOpeningStock(ctx.owner, {
      siteId: ctx.sites.shopB,
      packagingVariantId: variantId,
      qty: 3,
      unitCostFcfa: 10_000,
      idempotencyKey: uniqKey('opening-aa-allowed'),
    });
    expect(allowed.ok).toBe(true);
  });

  it('AA5 : snapshot — le flag d’activation suit la boutique, filtré par rôle', async () => {
    const ownerSnapshot = await buildSnapshot(ctx.owner);
    expect(ownerSnapshot.sites.find((s) => s.id === ctx.sites.shopA)?.cartonSalesActivatedAt).not.toBeNull();
    expect(ownerSnapshot.sites.find((s) => s.id === ctx.sites.shopB)?.cartonSalesActivatedAt).toBeNull();
    expect(ownerSnapshot.sites.find((s) => s.id === ctx.sites.central)?.cartonSalesActivatedAt).toBeNull();

    const sellerSnapshot = await buildSnapshot(ctx.sellerA);
    expect(sellerSnapshot.sites.find((s) => s.id === ctx.sites.shopA)?.cartonSalesActivatedAt).not.toBeNull();
    expect(sellerSnapshot.sites.some((s) => s.id === ctx.sites.shopB)).toBe(false);
  });

  it('AA6 : messagerie R10 — une boutique au code réel reçoit un message ciblé', async () => {
    const created = await createSite(ctx.owner, {
      name: 'Boutique Libreville',
      code: 'LIBREVILLE',
      type: 'SHOP',
      location: 'Libreville',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const librevilleId = created.data.siteId;

    const sent = await sendMessage(ctx.owner, {
      recipientScope: 'LIBREVILLE',
      subject: 'Ouverture de la boutique',
      body: 'Bienvenue dans le réseau.',
    });
    expect(sent.ok).toBe(true);

    const [conversation] = await ctx.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.organizationId, ctx.organizationId), eq(conversations.scope, 'LIBREVILLE')));
    expect(conversation?.siteId).toBe(librevilleId);

    const refused = await sendMessage(ctx.owner, {
      recipientScope: 'BOUTIQUE_INCONNUE',
      subject: 'Test',
      body: 'Ce destinataire ne devrait pas aboutir.',
    });
    expect(refused.ok).toBe(false);
  });
});
