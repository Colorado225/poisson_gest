import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  createPackagingVariant,
  togglePackagingVariant,
} from '@/server/services/carton-catalog.service';
import {
  getActiveCartonPrices,
  getApplicableCartonPrice,
  updateCartonPrice,
} from '@/server/services/carton-pricing.service';
import { auditLogs, notifications, productPackagingPriceVersions } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;
let variant12Id = '';
let variant15Id = '';

beforeAll(async () => {
  ctx = await bootstrap();
  const v12 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-12KG-R',
    label: 'Carton 12 kg',
    netWeightGrams: 12_000,
    piecesCount: 24,
  });
  const v15 = await createPackagingVariant(ctx.owner, {
    productId: ctx.products.tilapia.id,
    sku: 'TIL-15KG-R',
    label: 'Carton 15 kg',
    netWeightGrams: 15_000,
  });
  if (!v12.ok || !v15.ok) throw new Error('Préparation des formats cartons impossible.');
  variant12Id = v12.data.variantId;
  variant15Id = v15.data.variantId;
});

afterAll(async () => {
  await ctx.close();
});

async function priceRows(variantId: string) {
  return ctx.db
    .select()
    .from(productPackagingPriceVersions)
    .where(eq(productPackagingPriceVersions.packagingVariantId, variantId));
}

describe('R. Tarification par carton (Phase 1)', () => {
  it('R1 — publication d’un premier prix de carton par le propriétaire', async () => {
    const result = await updateCartonPrice(ctx.owner, {
      packagingVariantId: variant12Id,
      priceAmount: 32_000,
      reason: 'Tarif initial',
    });
    expect(result.ok).toBe(true);
    expect(await getApplicableCartonPrice(ctx.db, variant12Id)).toBe(32_000);

    const rows = await priceRows(variant12Id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.effectiveTo).toBeNull();
  });

  it('R2 — les prix des deux formats sont indépendants', async () => {
    const result = await updateCartonPrice(ctx.owner, {
      packagingVariantId: variant15Id,
      priceAmount: 39_000,
      reason: 'Tarif initial 15 kg',
    });
    expect(result.ok).toBe(true);
    expect(await getApplicableCartonPrice(ctx.db, variant15Id)).toBe(39_000);
    expect(await getApplicableCartonPrice(ctx.db, variant12Id)).toBe(32_000);
  });

  it('R3 — une modification clôture l’ancienne version et préserve l’historique', async () => {
    const result = await updateCartonPrice(ctx.owner, {
      packagingVariantId: variant12Id,
      priceAmount: 33_500,
      reason: 'Hausse de cours',
    });
    expect(result.ok).toBe(true);
    expect(await getApplicableCartonPrice(ctx.db, variant12Id)).toBe(33_500);

    const rows = await priceRows(variant12Id);
    expect(rows).toHaveLength(2);
    const closed = rows.find((r) => r.priceAmount === 32_000);
    const open = rows.find((r) => r.priceAmount === 33_500);
    expect(closed?.effectiveTo).not.toBeNull();
    expect(open?.effectiveTo).toBeNull();
    // Le prix historique reste consultable pour un instant passé.
    expect(
      await getApplicableCartonPrice(ctx.db, variant12Id, closed?.effectiveFrom ?? new Date())
    ).toBe(32_000);
  });

  it('R4 — prix nul, négatif ou fractionnaire refusés', async () => {
    for (const bad of [0, -1000, 32_500.5]) {
      const result = await updateCartonPrice(ctx.owner, {
        packagingVariantId: variant12Id,
        priceAmount: bad,
        reason: 'Test invalide',
      });
      expect(result.ok).toBe(false);
    }
    expect(await getApplicableCartonPrice(ctx.db, variant12Id)).toBe(33_500);
  });

  it('R5 — vendeur et responsable central ne peuvent pas modifier un tarif carton', async () => {
    await expect(
      updateCartonPrice(ctx.sellerA, { packagingVariantId: variant12Id, priceAmount: 1 })
    ).rejects.toThrow();
    await expect(
      updateCartonPrice(ctx.central, { packagingVariantId: variant12Id, priceAmount: 1 })
    ).rejects.toThrow();
    expect(await getApplicableCartonPrice(ctx.db, variant12Id)).toBe(33_500);
  });

  it('R6 — republier le même prix est refusé sans créer de version', async () => {
    const before = await priceRows(variant12Id);
    const result = await updateCartonPrice(ctx.owner, {
      packagingVariantId: variant12Id,
      priceAmount: 33_500,
      reason: 'Doublon',
    });
    expect(result.ok).toBe(false);
    expect(await priceRows(variant12Id)).toHaveLength(before.length);
  });

  it('R7 — un format inactif ne peut pas recevoir de prix', async () => {
    await togglePackagingVariant(ctx.owner, variant15Id);
    try {
      const result = await updateCartonPrice(ctx.owner, {
        packagingVariantId: variant15Id,
        priceAmount: 41_000,
        reason: 'Tentative sur format inactif',
      });
      expect(result.ok).toBe(false);
      expect(await getApplicableCartonPrice(ctx.db, variant15Id)).toBe(39_000);
    } finally {
      await togglePackagingVariant(ctx.owner, variant15Id);
    }
  });

  it('R8 — une date d’effet antérieure au tarif en vigueur est refusée', async () => {
    const result = await updateCartonPrice(ctx.owner, {
      packagingVariantId: variant12Id,
      priceAmount: 34_000,
      reason: 'Rétroactif interdit',
      effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(),
    });
    expect(result.ok).toBe(false);
    expect(await getApplicableCartonPrice(ctx.db, variant12Id)).toBe(33_500);
  });

  it('R9 — prix actifs exposés, publication auditée et notifiée aux vendeurs', async () => {
    const active = await getActiveCartonPrices(ctx.owner);
    const byVariant = new Map(active.map((p) => [p.packagingVariantId, p.priceAmountFcfa]));
    expect(byVariant.get(variant12Id)).toBe(33_500);
    expect(byVariant.get(variant15Id)).toBe(39_000);

    const audits = await ctx.db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.action, 'CARTON_PRICE_UPDATED'), eq(auditLogs.entityId, variant12Id))
      );
    expect(audits.length).toBeGreaterThanOrEqual(2);

    const notifs = await ctx.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, ctx.organizationId),
          eq(notifications.type, 'PRICE_UPDATED')
        )
      );
    expect(notifs.length).toBeGreaterThanOrEqual(1);
  });
});
