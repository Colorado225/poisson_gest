import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { collectCartonPreflight } from '@/lib/carton-preflight';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';
import { cartonDiscountAssignments, cartonDiscountBatches, inventoryCartons, organizations, sites, productKgPriceVersions } from '@/server/db/schema';

let ctx: TestContext;
const carton = (measured = false, site?: string) => ({
  organizationId: ctx.organizationId, productId: ctx.products.tilapia.id,
  cartonReference: uniqKey('foundation'), currentSiteId: site ?? ctx.sites.shopA,
  netWeightGrams: 15000, ...(measured ? { weightSource: 'MEASURED' as const, weightVerifiedAt: new Date(), weightVerifiedBy: ctx.owner.id } : {}),
});
const batch = () => ({
  organizationId: ctx.organizationId, name: 'Cartons ciblés', reason: 'Écoulement documenté',
  discountType: 'PERCENTAGE' as const, discountValue: 10, sourceSiteId: ctx.sites.shopA,
  targetSiteId: ctx.sites.shopA, startsAt: new Date(), createdBy: ctx.owner.id, status: 'ACTIVE' as const,
});
beforeAll(async () => { ctx = await bootstrap(); });
afterAll(async () => { await ctx?.close(); });

describe('Phase 1 — fondations relationnelles Carton-First', () => {
  it('applique 0025 sur les migrations existantes sans supprimer l’historique', async () => {
    const r = await ctx.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM carton_legacy_sales`);
    expect(r.rows[0]!.n).toBeGreaterThan(0);
    const migrations = await ctx.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
    expect(migrations.rows[0]!.n).toBe(29);
  });
  it('ne considère aucun ancien poids comme vérifié automatiquement', async () => {
    const existing = await ctx.db.select().from(inventoryCartons);
    expect(existing.every(c => c.weightSource === 'LEGACY_ESTIMATED' && c.weightVerifiedAt === null && c.weightVerifiedBy === null)).toBe(true);
  });
  it('marque conservativement toute création sans preuve comme estimée', async () => {
    const [row] = await ctx.db.insert(inventoryCartons).values(carton()).returning();
    expect(row!.weightSource).toBe('LEGACY_ESTIMATED');
    expect(row!.netWeightGrams).toBe(15000);
  });
  it('refuse MEASURED sans date ni vérificateur', async () => {
    await expect(ctx.db.insert(inventoryCartons).values({ ...carton(), weightSource: 'MEASURED' })).rejects.toThrow();
  });
  it('accepte une preuve de pesée complète', async () => {
    const [row] = await ctx.db.insert(inventoryCartons).values(carton(true)).returning();
    expect(row!.weightSource).toBe('MEASURED'); expect(row!.weightVerifiedBy).toBe(ctx.owner.id);
  });
  it('refuse une preuve contradictoire sur un poids estimé', async () => {
    await expect(ctx.db.insert(inventoryCartons).values({ ...carton(), weightVerifiedAt: new Date(), weightVerifiedBy: ctx.owner.id })).rejects.toThrow();
  });
  it('réserve les lots de remise à un OWNER actif dans la base', async () => {
    await expect(ctx.db.insert(cartonDiscountBatches).values({ ...batch(), createdBy: ctx.central.id })).rejects.toThrow();
    await expect(ctx.db.insert(cartonDiscountBatches).values({ ...batch(), createdBy: ctx.sellerA.id })).rejects.toThrow();
  });
  it('refuse une destination centrale au lieu d’une boutique', async () => {
    await expect(ctx.db.insert(cartonDiscountBatches).values({ ...batch(), targetSiteId: ctx.sites.central })).rejects.toThrow();
  });
  it('refuse des paramètres de remise invalides', async () => {
    await expect(ctx.db.insert(cartonDiscountBatches).values({ ...batch(), discountValue: 101 })).rejects.toThrow();
    await expect(ctx.db.insert(cartonDiscountBatches).values({ ...batch(), discountValue: 0 })).rejects.toThrow();
    await expect(ctx.db.insert(cartonDiscountBatches).values({ ...batch(), endsAt: new Date('2000-01-01') })).rejects.toThrow();
  });
  it('refuse l’affectation d’un carton non pesé', async () => {
    const [b] = await ctx.db.insert(cartonDiscountBatches).values(batch()).returning();
    const [c] = await ctx.db.insert(inventoryCartons).values(carton()).returning();
    await expect(ctx.db.insert(cartonDiscountAssignments).values({ organizationId: ctx.organizationId, discountBatchId: b!.id, inventoryCartonId: c!.id, targetSiteId: ctx.sites.shopA })).rejects.toThrow();
  });
  it('empêche deux remises actives sur le même carton et toute réactivation après consommation', async () => {
    const [b] = await ctx.db.insert(cartonDiscountBatches).values(batch()).returning();
    const [b2] = await ctx.db.insert(cartonDiscountBatches).values(batch()).returning();
    const [c] = await ctx.db.insert(inventoryCartons).values(carton(true)).returning();
    const values = { organizationId: ctx.organizationId, discountBatchId: b!.id, inventoryCartonId: c!.id, targetSiteId: ctx.sites.shopA };
    const [assignment] = await ctx.db.insert(cartonDiscountAssignments).values(values).returning();
    await expect(ctx.db.insert(cartonDiscountAssignments).values({ ...values, discountBatchId: b2!.id })).rejects.toThrow();
    await expect(ctx.db.update(cartonDiscountBatches).set({ discountValue: 20 }).where(eq(cartonDiscountBatches.id, b!.id))).rejects.toThrow();
    await ctx.db.update(cartonDiscountAssignments).set({ status: 'CONSUMED', consumedAt: new Date() }).where(eq(cartonDiscountAssignments.id, assignment!.id));
    await expect(ctx.db.update(cartonDiscountAssignments).set({ status: 'ACTIVE', consumedAt: null }).where(eq(cartonDiscountAssignments.id, assignment!.id))).rejects.toThrow();
  });
  it('refuse une affectation à une autre boutique', async () => {
    const [b] = await ctx.db.insert(cartonDiscountBatches).values(batch()).returning();
    const [c] = await ctx.db.insert(inventoryCartons).values(carton(true)).returning();
    await expect(ctx.db.insert(cartonDiscountAssignments).values({ organizationId: ctx.organizationId, discountBatchId: b!.id, inventoryCartonId: c!.id, targetSiteId: ctx.sites.shopB })).rejects.toThrow();
  });
  it('autorise la préaffectation depuis le central vers une boutique', async () => {
    const [b] = await ctx.db.insert(cartonDiscountBatches).values({ ...batch(), sourceSiteId: ctx.sites.central, targetSiteId: ctx.sites.shopB, status: 'PENDING_DESTINATION' }).returning();
    const [c] = await ctx.db.insert(inventoryCartons).values(carton(true, ctx.sites.central)).returning();
    const [a] = await ctx.db.insert(cartonDiscountAssignments).values({ organizationId: ctx.organizationId, discountBatchId: b!.id, inventoryCartonId: c!.id, targetSiteId: ctx.sites.shopB }).returning();
    expect(a!.targetSiteId).toBe(ctx.sites.shopB);
  });
  it('interdit la mutation des quatre vues d’archives', async () => {
    await expect(ctx.db.execute(sql`UPDATE carton_legacy_sale_lines SET qty = qty + 1`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`UPDATE carton_legacy_sales SET reference = 'altération'`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`DELETE FROM carton_legacy_stock_movements`)).rejects.toThrow();
    await expect(ctx.db.execute(sql`UPDATE carton_legacy_format_prices SET price_amount = 1`)).rejects.toThrow();
  });
  it('interdit le chevauchement de deux périodes tarifaires même fermées', async () => {
    const base = { organizationId: ctx.organizationId, productId: ctx.products.thon.id, pricePerKgFcfa: 750, createdBy: ctx.owner.id };
    await ctx.db.insert(productKgPriceVersions).values({ ...base, effectiveFrom: new Date('2026-01-01'), effectiveTo: new Date('2026-02-01') });
    await expect(ctx.db.insert(productKgPriceVersions).values({ ...base, effectiveFrom: new Date('2026-01-15'), effectiveTo: new Date('2026-01-20') })).rejects.toThrow();
    await ctx.db.insert(productKgPriceVersions).values({ ...base, effectiveFrom: new Date('2026-02-01'), effectiveTo: new Date('2026-03-01') });
    await expect(ctx.db.insert(productKgPriceVersions).values({ ...base, effectiveFrom: new Date('2026-05-01'), effectiveTo: new Date('2026-04-01') })).rejects.toThrow();
  });
  it('refuse qu’un vendeur soit déclaré vérificateur de pesée', async () => {
    await expect(ctx.db.insert(inventoryCartons).values({ ...carton(true), weightVerifiedBy: ctx.sellerA.id })).rejects.toThrow();
  });
  it('produit un diagnostic bloquant sans réparer les quantités', async () => {
    const before = await ctx.db.select().from(inventoryCartons);
    const report = await collectCartonPreflight(ctx.db);
    expect(report.ready).toBe(false);
    expect(report.appliedMigrations).toBe(29);
    expect(report.counts!.unverified).toBeGreaterThan(0);
    expect(report.counts!.lots).toBeGreaterThan(0);
    const after = await ctx.db.select().from(inventoryCartons);
    expect(after).toEqual(before);
  });

  it('refuse un site d’une autre organisation même avec une clé étrangère valide', async () => {
    const [other] = await ctx.db.insert(organizations).values({ name: 'Organisation isolée' }).returning();
    const [site] = await ctx.db.insert(sites).values({ organizationId: other!.id, code: 'FOREIGN', name: 'Autre boutique', type: 'SHOP' }).returning();
    await expect(ctx.db.insert(inventoryCartons).values(carton(false, site!.id))).rejects.toThrow();
    await expect(ctx.db.insert(cartonDiscountBatches).values({ ...batch(), targetSiteId: site!.id })).rejects.toThrow();
  });
  it('protège le contenu des versions tarifaires déjà publiées', async () => {
    const [version] = await ctx.db.insert(productKgPriceVersions).values({ organizationId: ctx.organizationId, productId: ctx.products.sardine.id, pricePerKgFcfa: 300, createdBy: ctx.owner.id, effectiveFrom: new Date('2026-01-01') }).returning();
    await expect(ctx.db.update(productKgPriceVersions).set({ pricePerKgFcfa: 800 }).where(eq(productKgPriceVersions.id, version!.id))).rejects.toThrow();
    await expect(ctx.db.delete(productKgPriceVersions).where(eq(productKgPriceVersions.id, version!.id))).rejects.toThrow();
  });

});
