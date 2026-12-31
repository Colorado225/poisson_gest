import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createSite, listPublicSites, listSites } from '@/server/services/organization.service';
import { verifyPassword } from '@/server/auth/password';
import { auditLogs, siteUserAssignments, sites, users } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await bootstrap();
});

afterAll(async () => {
  await ctx.close();
});

describe('P. Création atomique établissement + responsable', () => {
  it('P1 — boutique et responsable créés en une opération, rôle vendeur déduit du type', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique C — Treichville',
      code: 'SHOP_C',
      type: 'SHOP',
      location: 'Treichville, Abidjan',
      manager: { name: 'Responsable C', email: 'resp.c@poissonnerie.ci' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.managerUserId).toBeTruthy();
    expect(result.data.temporaryPassword).toBeTruthy();
    if (!result.data.managerUserId || !result.data.temporaryPassword) return;
    expect(result.data.temporaryPassword.length).toBeGreaterThanOrEqual(10);

    const [site] = await ctx.db.select().from(sites).where(eq(sites.id, result.data.siteId));
    expect(site?.code).toBe('SHOP_C');

    const [user] = await ctx.db.select().from(users).where(eq(users.id, result.data.managerUserId));
    expect(user?.role).toBe('SELLER');
    expect(user?.assignedSiteId).toBe(result.data.siteId);
    expect(user?.email).toBe('resp.c@poissonnerie.ci');
    expect(await verifyPassword(result.data.temporaryPassword, user?.passwordHash ?? '')).toBe(true);

    const assignments = await ctx.db
      .select()
      .from(siteUserAssignments)
      .where(eq(siteUserAssignments.userId, result.data.managerUserId));
    expect(assignments).toHaveLength(1);
    expect(assignments[0]?.siteId).toBe(result.data.siteId);
  });

  it('P2 — sans responsable, l’établissement est créé seul (mode dégradé explicite)', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique D — Plateau',
      code: 'SHOP_D',
      type: 'SHOP',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.managerUserId).toBeUndefined();
    expect(result.data.temporaryPassword).toBeUndefined();
  });

  it('P3 — email du responsable déjà utilisé : tout est annulé, aucun établissement fantôme', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique E — Yopougon',
      code: 'SHOP_E',
      type: 'SHOP',
      manager: { name: 'Doublon Email', email: 'boutique.a@poissonnerie.ci' },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('email');

    const all = await listSites(ctx.organizationId);
    expect(all.some((s) => s.code === 'SHOP_E')).toBe(false);
  });

  it('P4 — email de responsable invalide : refus avant écriture', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique F — Cocody',
      code: 'SHOP_F',
      type: 'SHOP',
      manager: { name: 'Email Cassé', email: 'pas-un-email' },
    });
    expect(result.ok).toBe(false);

    const all = await listSites(ctx.organizationId);
    expect(all.some((s) => s.code === 'SHOP_F')).toBe(false);
  });

  it('P5 — un rôle fourni par l’appelant est ignoré : le rôle est déduit du type de site', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique G — Marcory',
      code: 'SHOP_G',
      type: 'SHOP',
      manager: { name: 'Piège Rôle', email: 'piege.role@poissonnerie.ci', role: 'OWNER' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok || !result.data.managerUserId) return;

    const [user] = await ctx.db.select().from(users).where(eq(users.id, result.data.managerUserId));
    expect(user?.role).toBe('SELLER');
  });

  it('P6 — un non-propriétaire ne peut pas créer d’établissement, même avec responsable', async () => {
    const byCentral = await createSite(ctx.central, {
      name: 'Boutique pirate',
      code: 'SHOP_H',
      type: 'SHOP',
      manager: { name: 'Pirate', email: 'pirate@poissonnerie.ci' },
    });
    expect(byCentral.ok).toBe(false);

    const all = await listSites(ctx.organizationId);
    expect(all.some((s) => s.code === 'SHOP_H')).toBe(false);
  });

  it('P7 — création atomique auditée des deux côtés (SITE_CREATED + USER_CREATED)', async () => {
    const result = await createSite(ctx.owner, {
      name: 'Boutique I — Adjamé',
      code: 'SHOP_I',
      type: 'SHOP',
      manager: { name: 'Responsable I', email: 'resp.i@poissonnerie.ci' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok || !result.data.managerUserId) return;

    const siteAudits = await ctx.db.select().from(auditLogs).where(eq(auditLogs.entityId, result.data.siteId));
    expect(siteAudits.some((row) => row.action === 'SITE_CREATED')).toBe(true);

    const userAudits = await ctx.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, result.data.managerUserId));
    expect(userAudits.some((row) => row.action === 'USER_CREATED')).toBe(true);
  });

  it('P8 — listPublicSites reflète la base : actifs uniquement, entrepôt d’abord', async () => {
    const rows = await listPublicSites();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((s) => s.isActive)).toBe(true);
    expect(rows[0]?.type).toBe('CENTRAL_WAREHOUSE');
    expect(rows.map((s) => s.code)).toContain('SHOP_C');
  });
});
