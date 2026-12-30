import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getSystemHealth, healthMetrics } from '@/server/services/monitoring.service';
import { signIn } from '@/server/auth/auth.service';
import { auditLogs, rateLimitHits, userSessions, users } from '@/server/db/schema';
import { bootstrap, type TestContext } from './helpers/context';

let ctx: TestContext;

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

beforeAll(async () => {
  ctx = await bootstrap();
  // Deux incidents récents, un incident ancien (hors fenêtre de 24 h).
  await ctx.db.insert(auditLogs).values([
    {
      organizationId: ctx.organizationId,
      actorId: ctx.sellerA.id,
      actorName: ctx.sellerA.name,
      actorRole: 'SELLER',
      action: 'COMMAND_FAILED',
      entityType: 'command',
      entityId: 'CREATE_SALE',
      summary: 'Échec de la commande CREATE_SALE : stock insuffisant.',
      siteId: ctx.sites.shopA,
    },
    {
      organizationId: ctx.organizationId,
      actorId: null,
      actorName: 'Système',
      actorRole: 'SELLER',
      action: 'COMMAND_FAILED',
      entityType: 'command',
      entityId: 'CLOSE_CASH_SESSION',
      summary: 'Échec de la commande CLOSE_CASH_SESSION : session déjà clôturée.',
      createdAt: hoursAgo(48),
    },
  ]);
});

afterAll(async () => {
  await ctx.close();
});

describe('N. Supervision d’exploitation', () => {
  it('N1 — réservée au propriétaire (AUDIT_VIEW)', async () => {
    const seller = await getSystemHealth(ctx.sellerA);
    expect(seller.ok).toBe(false);
    if (!seller.ok) expect(seller.error).toContain('AUDIT_VIEW');

    const central = await getSystemHealth(ctx.central);
    expect(central.ok).toBe(false);

    const owner = await getSystemHealth(ctx.owner);
    expect(owner.ok).toBe(true);
  });

  it('N2 — les compteurs respectent la fenêtre de temps', async () => {
    const day = await getSystemHealth(ctx.owner, { windowHours: 24 });
    expect(day.ok).toBe(true);
    if (!day.ok) return;
    expect(day.data.failedCommands).toBe(1);
    expect(day.data.windowHours).toBe(24);

    const week = await getSystemHealth(ctx.owner, { windowHours: 24 * 7 });
    expect(week.ok).toBe(true);
    if (!week.ok) return;
    expect(week.data.failedCommands).toBe(2);
  });

  it('N3 — les incidents sont triés du plus récent au plus ancien et bornés', async () => {
    const health = await getSystemHealth(ctx.owner, { incidentLimit: 1 });
    expect(health.ok).toBe(true);
    if (!health.ok) return;
    expect(health.data.incidents).toHaveLength(1);
    expect(health.data.incidents[0]?.action).toBe('COMMAND_FAILED');

    const all = await getSystemHealth(ctx.owner, { incidentLimit: 50 });
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    const dates = all.data.incidents.map((incident) => incident.createdAt);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it('N4 — seules les limitations de débit actives sont comptées', async () => {
    await ctx.db.insert(rateLimitHits).values([
      { bucket: 'auth:signin', identifier: 'actif1@test.ci', hits: 9, expiresAt: new Date(Date.now() + 600_000) },
      { bucket: 'auth:signin', identifier: 'actif2@test.ci', hits: 8, expiresAt: new Date(Date.now() + 600_000) },
      { bucket: 'auth:signin', identifier: 'expire@test.ci', hits: 8, expiresAt: new Date(Date.now() - 600_000) },
    ]);

    const health = await getSystemHealth(ctx.owner);
    expect(health.ok).toBe(true);
    if (!health.ok) return;
    expect(health.data.rateLimitedIdentifiers).toBe(2);
  });

  it('N5 — sessions actives, latence réelle et pastilles cohérentes', async () => {
    // Deux sessions valides, une expirée : seule la fenêtre active est comptée.
    await ctx.db.insert(userSessions).values([
      {
        userId: ctx.sellerA.id,
        tokenHash: `n5-active-${Date.now()}`,
        sessionVersion: 1,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
      {
        userId: ctx.owner.id,
        tokenHash: `n5-active-owner-${Date.now()}`,
        sessionVersion: 1,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
      {
        userId: ctx.sellerB.id,
        tokenHash: `n5-expired-${Date.now()}`,
        sessionVersion: 1,
        expiresAt: new Date(Date.now() - 60_000),
      },
    ]);

    const health = await getSystemHealth(ctx.owner);
    expect(health.ok).toBe(true);
    if (!health.ok) return;
    expect(health.data.activeSessions).toBe(2);
    expect(health.data.databaseReachable).toBe(true);
    expect(health.data.databaseLatencyMs).toBeGreaterThanOrEqual(0);
    expect(health.data.driver).toBe('pglite');

    const metrics = healthMetrics(health.data);
    expect(metrics).toHaveLength(6);
    const dbMetric = metrics.find((metric) => metric.label === 'Base de données');
    expect(dbMetric?.value).toContain('ms');
    expect(metrics.find((metric) => metric.label === 'Commandes en échec')?.tone).toBe('warn');
  });

  it('N6 — une connexion refusée sur un compte existant devient un incident', async () => {
    const before = await getSystemHealth(ctx.owner);
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    const attempt = await signIn({ email: ctx.sellerB.email, password: 'mauvais-mot-de-passe' });
    expect(attempt.ok).toBe(false);

    const after = await getSystemHealth(ctx.owner);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.data.failedLogins).toBe(before.data.failedLogins + 1);
    expect(after.data.incidents[0]?.action).toBe('LOGIN_FAILED');
    expect(after.data.incidents[0]?.summary).toContain('Connexion refusée');

    // Le compte reste utilisable : aucune désactivation automatique.
    const [user] = await ctx.db.select().from(users).where(eq(users.id, ctx.sellerB.id));
    expect(user?.isActive).toBe(true);
  });
});
