import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditLogs, sites, users } from '@/server/db/schema';
import { bootstrap, uniqKey, type TestContext } from './helpers/context';

/**
 * Migration 0020 : les FK entrantes vers les tables journal immuables
 * (audit_logs, stock_movements, payments, sale_allocations,
 * supplier_account_entries) sont en ON DELETE RESTRICT. Un SET NULL ou un
 * CASCADE y serait rejeté par le déclencheur prevent_journal_mutation :
 * la suppression d'un parent référencé doit échouer proprement (violation
 * de clé étrangère), sans jamais réécrire l'historique.
 */
let ctx: TestContext;
let referencedUserId = '';
let referencedSiteId = '';
let auditId = '';

beforeAll(async () => {
  ctx = await bootstrap();

  // Utilisateur et boutique « nus », référencés uniquement par une ligne
  // de journal d'audit (l'insertion reste autorisée : append-only).
  const [user] = await ctx.db
    .insert(users)
    .values({
      organizationId: ctx.organizationId,
      name: 'Utilisateur AC',
      email: `ac-user-${uniqKey()}@test.ci`,
      passwordHash: 'test-hash',
      role: 'SELLER',
      assignedSiteId: ctx.sites.shopA,
    })
    .returning({ id: users.id });
  if (!user) throw new Error('Insertion utilisateur AC échouée.');
  referencedUserId = user.id;

  const [site] = await ctx.db
    .insert(sites)
    .values({
      organizationId: ctx.organizationId,
      code: `AC_${uniqKey().slice(0, 16)}`,
      name: 'Boutique AC',
      type: 'SHOP',
    })
    .returning({ id: sites.id });
  if (!site) throw new Error('Insertion boutique AC échouée.');
  referencedSiteId = site.id;

  const [audit] = await ctx.db
    .insert(auditLogs)
    .values({
      organizationId: ctx.organizationId,
      actorId: referencedUserId,
      actorName: 'Utilisateur AC',
      actorRole: 'SELLER',
      action: 'TEST_REFERENCE',
      entityType: 'users',
      entityId: referencedUserId,
      summary: 'Ligne de journal de la suite ac.',
      siteId: referencedSiteId,
    })
    .returning({ id: auditLogs.id });
  if (!audit) throw new Error('Insertion audit AC échouée.');
  auditId = audit.id;
});

afterAll(async () => {
  await ctx.close();
});

describe('Suite ac — FK des journaux immuables en RESTRICT (migration 0020)', () => {
  it('AC1 : un utilisateur référencé par audit_logs ne peut pas être supprimé, le journal reste intact', async () => {
    await expect(
      ctx.db.delete(users).where(eq(users.id, referencedUserId)),
    ).rejects.toThrow();

    const [stillThere] = await ctx.db
      .select()
      .from(users)
      .where(eq(users.id, referencedUserId));
    expect(stillThere).toBeDefined();

    const [audit] = await ctx.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.id, auditId));
    expect(audit).toBeDefined();
    if (!audit) return;
    expect(audit.actorId).toBe(referencedUserId);
    expect(audit.siteId).toBe(referencedSiteId);
  });

  it('AC2 : une boutique référencée par audit_logs ne peut pas être supprimée', async () => {
    await expect(
      ctx.db.delete(sites).where(eq(sites.id, referencedSiteId)),
    ).rejects.toThrow();

    const [stillThere] = await ctx.db
      .select()
      .from(sites)
      .where(eq(sites.id, referencedSiteId));
    expect(stillThere).toBeDefined();
  });

  it('AC3 : le déclencheur d’immutabilité continue d’interdire tout UPDATE du journal', async () => {
    let caught: unknown;
    try {
      await ctx.db
        .update(auditLogs)
        .set({ summary: 'Modification interdite' })
        .where(eq(auditLogs.id, auditId));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeDefined();
    // Drizzle encapsule l'erreur PostgreSQL : le message du déclencheur
    // (« Journal immuable : … ») vit dans la cause, à côté du message
    // « Failed query » de façade.
    const flatten = (e: unknown): string =>
      e instanceof Error ? `${e.message} ${flatten((e as { cause?: unknown }).cause)}` : '';
    expect(flatten(caught)).toMatch(/immuable/i);

    const [audit] = await ctx.db.select().from(auditLogs).where(eq(auditLogs.id, auditId));
    expect(audit?.summary).toBe('Ligne de journal de la suite ac.');
  });

  it('AC4 : un utilisateur sans aucune référence peut être supprimé', async () => {
    const [bare] = await ctx.db
      .insert(users)
      .values({
        organizationId: ctx.organizationId,
        name: 'Utilisateur AC libre',
        email: `ac-free-${uniqKey()}@test.ci`,
        passwordHash: 'test-hash',
        role: 'SELLER',
        assignedSiteId: ctx.sites.shopA,
      })
      .returning({ id: users.id });
    if (!bare) throw new Error('Insertion du test AC4 échouée.');

    await ctx.db.delete(users).where(eq(users.id, bare.id));

    const [gone] = await ctx.db.select().from(users).where(eq(users.id, bare.id));
    expect(gone).toBeUndefined();
  });
});
