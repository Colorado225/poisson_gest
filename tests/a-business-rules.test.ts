import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getApplicablePackaging, updatePackaging } from '@/server/services/pricing.service';
import { createPromotion } from '@/server/services/promotion.service';
import { createSale } from '@/server/services/sales.service';
import { sendMessage } from '@/server/services/messaging.service';
import { getAnalyticsSummary } from '@/server/services/analytics.service';
import { createExpenseCategory } from '@/server/services/expense.service';
import { proposeReplenishment } from '@/server/services/replenishment.service';
import { createProduct } from '@/server/services/catalog.service';
import {
  messages,
  productPackagingVersions,
  products as productsTable,
} from '@/server/db/schema';
import { bootstrap, stockOf, uniqKey, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('A. Règles métier invariantes', () => {
  it('A1 — le catalogue n’expose que les unités PIECE et KG (aucune découpe)', async () => {
    const rows = await ctx.db.select({ unit: productsTable.stockUnit }).from(productsTable);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(['PIECE', 'KG']).toContain(row.unit);

    const refused = await createProduct(ctx.owner, {
      categoryId: crypto.randomUUID(),
      sku: 'POI-CUT-001',
      name: 'Filet de tilapia',
      stockUnit: 'CUT',
      piecesPerCarton: 1,
      priceAmountFcfa: 1000,
    });
    expect(refused.ok).toBe(false);
  });

  it('A2 — une version de conditionnement n’est jamais rétroactive', async () => {
    const [seededVersion] = await ctx.db
      .select({ effectiveFrom: productPackagingVersions.effectiveFrom })
      .from(productPackagingVersions)
      .where(eq(productPackagingVersions.productId, ctx.products.tilapia.id))
      .limit(1);
    expect(seededVersion).toBeDefined();
    const referenceDate = new Date((seededVersion?.effectiveFrom ?? new Date()).getTime() + 60_000);

    const before = await getApplicablePackaging(ctx.db, ctx.products.tilapia.id, referenceDate);
    expect(before.piecesPerCarton).toBe(10);

    const updated = await updatePackaging(ctx.owner, {
      productId: ctx.products.tilapia.id,
      piecesPerCarton: 12,
    });
    expect(updated.ok).toBe(true);

    const past = await getApplicablePackaging(ctx.db, ctx.products.tilapia.id, referenceDate);
    const now = await getApplicablePackaging(ctx.db, ctx.products.tilapia.id, new Date(Date.now() + 5_000));
    expect(past.piecesPerCarton).toBe(10);
    expect(now.piecesPerCarton).toBe(12);
  });

  it('A3 — un vendeur ne peut pas vendre dans une autre boutique', async () => {
    const result = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopA,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('cross-site'),
      items: [{ productId: ctx.products.tilapia.id, qty: 1 }],
    });
    expect(result.ok).toBe(false);
  });

  it('A4 — un vendeur ne peut ni gérer les charges ni consulter la finance', async () => {
    const expense = await createExpenseCategory(ctx.sellerA, { name: 'Catégorie interdite' });
    expect(expense.ok).toBe(false);

    const analytics = await getAnalyticsSummary(ctx.sellerA, {});
    expect(analytics.ok).toBe(false);
  });

  it('A5 — un responsable d’entrepôt ne peut pas créer de promotion', async () => {
    const result = await createPromotion(ctx.central, {
      name: 'Promotion interdite',
      discountType: 'PERCENTAGE',
      discountValue: 10,
      targetScope: 'PRODUCTS',
      targetProductIds: [ctx.products.sardine.id],
      targetSiteIds: [ctx.sites.shopA],
      quotaPerSite: 10,
    });
    expect(result.ok).toBe(false);
  });

  it('A6 — un message interne n’autorise aucune opération commerciale', async () => {
    const before = await ctx.db.select({ id: messages.id }).from(messages);
    // Depuis le durcissement des canaux, un vendeur ne peut pas publier
    // d'annonce générale : il écrit à l'entrepôt (canal autorisé).
    const sent = await sendMessage(ctx.sellerA, {
      recipientScope: 'CENTRAL',
      subject: 'Demande de réassort',
      body: 'Merci de prévoir un réapprovisionnement de tilapia.',
    });
    expect(sent.ok).toBe(true);

    // Aucune opération n'a été créée par le message : pas de transfert, pas de proposition.
    const request = await proposeReplenishment(ctx.sellerA, {
      targetSiteId: ctx.sites.shopA,
      productId: ctx.products.tilapia.id,
      proposedQty: 5,
      reason: 'Message interne',
    });
    expect(request.ok).toBe(false);
    const after = await ctx.db.select({ id: messages.id }).from(messages);
    expect(after.length).toBe(before.length + 1);
  });

  it('A7 — les montants FCFA restent entiers', async () => {
    const stockBefore = await stockOf(ctx.db, ctx.sites.shopB, ctx.products.maquereau.id);
    const sale = await createSale(ctx.sellerB, {
      siteId: ctx.sites.shopB,
      paymentMethod: 'CASH',
      idempotencyKey: uniqKey('integer-amounts'),
      items: [{ productId: ctx.products.maquereau.id, qty: 1 }],
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;
    expect(Number.isInteger(sale.data.netTotalFcfa)).toBe(true);
    expect(stockBefore - (await stockOf(ctx.db, ctx.sites.shopB, ctx.products.maquereau.id))).toBe(1);
  });
});
