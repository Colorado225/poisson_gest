import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createSite, listSites } from '@/server/services/organization.service';
import { createUser } from '@/server/services/user.service';
import { auditLogs, sites } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('O. Création d’établissements et rattachement des responsables', () => {
  it('O1 — le propriétaire crée une boutique supplémentaire', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique C — Treichville',
      code: 'SHOP_C',
      type: 'SHOP',
      location: 'Treichville, Abidjan',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.code).toBe('SHOP_C');

    const [row] = await ctx.db.select().from(sites).where(eq(sites.id, result.data.siteId));
    expect(row?.type).toBe('SHOP');
    expect(row?.isActive).toBe(true);
    expect(row?.organizationId).toBe(ctx.organizationId);

    const all = await listSites(ctx.organizationId);
    expect(all.some((s) => s.code === 'SHOP_C')).toBe(true);
  });

  it('O2 — le code est normalisé en majuscules', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique D — Plateau',
      code: 'shop_d',
      type: 'SHOP',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.code).toBe('SHOP_D');
  });

  it('O3 — un code déjà utilisé est refusé avec un message explicite', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Doublon de boutique',
      code: 'SHOP_A',
      type: 'SHOP',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('SHOP_A');
    expect(result.error).toContain('déjà utilisé');
  });

  it('O4 — un second entrepôt central est refusé', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Entrepôt annexe',
      code: 'DEPOT_NORD',
      type: 'CENTRAL_WAREHOUSE',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('entrepôt central');
  });

  it('O5 — les entrées invalides sont refusées avant écriture', async () => {
    const badCode = await createSite(ctx.owner, { name: 'Boutique X', code: '1SHOP', type: 'SHOP' });
    expect(badCode.ok).toBe(false);

    const badName = await createSite(ctx.owner, { name: 'X', code: 'SHOP_X', type: 'SHOP' });
    expect(badName.ok).toBe(false);

    const badType = await createSite(ctx.owner, { name: 'Boutique Y', code: 'SHOP_Y', type: 'MARKET' });
    expect(badType.ok).toBe(false);

    const all = await listSites(ctx.organizationId);
    expect(all.some((s) => s.code === 'SHOP_X' || s.code === 'SHOP_Y')).toBe(false);
  });

  it('O6 — seul le propriétaire peut créer un établissement', async () => {
    const byCentral = await createSite(ctx.central, {
      name: 'Boutique pirate',
      code: 'SHOP_P',
      type: 'SHOP',
    });
    expect(byCentral.ok).toBe(false);

    const bySeller = await createSite(ctx.sellerA, {
      name: 'Boutique pirate',
      code: 'SHOP_P',
      type: 'SHOP',
    });
    expect(bySeller.ok).toBe(false);
  });

  it('O7 — la création d’un établissement est auditée', async () => {
    const created = await createSite(ctx.owner, {
      name: 'Boutique E — Yopougon',
      code: 'SHOP_E',
      type: 'SHOP',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const rows = await ctx.db.select().from(auditLogs).where(eq(auditLogs.entityId, created.data.siteId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe('SITE_CREATED');
  });

  it('O8 — la cohérence rôle ↔ établissement est revérifiée côté serveur', async () => {
    const sellerOnCentral = await createUser(ctx.owner, {
      name: 'Vendeur central indu',
      email: 'vendeur.central@poissonnerie.ci',
      role: 'SELLER',
      assignedSiteId: ctx.sites.central,
    });
    expect(sellerOnCentral.ok).toBe(false);

    const managerOnShop = await createUser(ctx.owner, {
      name: 'Responsable indu',
      email: 'responsable.indu@poissonnerie.ci',
      role: 'CENTRAL_MANAGER',
      assignedSiteId: ctx.sites.shopA,
    });
    expect(managerOnShop.ok).toBe(false);

    const shopC = (await listSites(ctx.organizationId)).find((s) => s.code === 'SHOP_C');
    expect(shopC).toBeTruthy();
    if (!shopC) return;

    const sellerOnNewShop = await createUser(ctx.owner, {
      name: 'Responsable boutique C',
      email: 'responsable.boutique.c@poissonnerie.ci',
      role: 'SELLER',
      assignedSiteId: shopC.id,
    });
    expect(sellerOnNewShop.ok).toBe(true);
    if (!sellerOnNewShop.ok) return;
    expect(sellerOnNewShop.data.temporaryPassword.length).toBeGreaterThanOrEqual(10);

    const centralManager = await createUser(ctx.owner, {
      name: 'Responsable central (bis)',
      email: 'responsable.central.bis@poissonnerie.ci',
      role: 'CENTRAL_MANAGER',
      assignedSiteId: ctx.sites.central,
    });
    expect(centralManager.ok).toBe(true);
  });
});
