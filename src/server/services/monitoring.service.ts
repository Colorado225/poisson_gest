import 'server-only';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { auditLogs, rateLimitHits, userSessions, users } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { fail, ok, toUserMessage, type Result } from './result';

/**
 * Supervision d'exploitation.
 *
 * Aucune donnée inventée : tous les indicateurs sont lus dans les tables
 * d'exploitation (journal d'audit, sessions, limitation de débit) et la
 * latence est mesurée par une requête réelle.
 */
export const INCIDENT_ACTIONS = ['COMMAND_FAILED', 'LOGIN_FAILED'] as const;

export type HealthMetric = { label: string; value: string; tone: 'ok' | 'warn' | 'danger' };
export type Incident = {
  id: string;
  createdAt: string;
  action: string;
  actorName: string;
  summary: string;
};

export type SystemHealth = {
  generatedAt: string;
  windowHours: number;
  driver: 'pglite' | 'postgres';
  databaseLatencyMs: number;
  databaseReachable: boolean;
  activeSessions: number;
  activeUsers: number;
  failedCommands: number;
  failedLogins: number;
  rateLimitedIdentifiers: number;
  incidents: Incident[];
};

function windowStart(hours: number): Date {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

function currentDriver(): 'pglite' | 'postgres' {
  return process.env.DATABASE_URL ? 'postgres' : 'pglite';
}

/** Indicateurs + incidents des dernières `windowHours` heures (propriétaire). */
export async function getSystemHealth(
  actor: Actor,
  options: { windowHours?: number; incidentLimit?: number } = {}
): Promise<Result<SystemHealth>> {
  try {
    assertPermission(actor, 'AUDIT_VIEW');
  } catch (error) {
    return fail(toUserMessage(error));
  }

  const hours = Math.min(Math.max(options.windowHours ?? 24, 1), 24 * 30);
  const limit = Math.min(Math.max(options.incidentLimit ?? 20, 1), 100);
  const since = windowStart(hours);

  try {
    const db = await getDb();
    const started = Date.now();
    await db.execute(sql`select 1`);
    const databaseLatencyMs = Date.now() - started;

    const [sessions] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(userSessions)
      .innerJoin(users, eq(users.id, userSessions.userId))
      .where(
        and(
          eq(users.organizationId, actor.organizationId),
          isNull(userSessions.revokedAt),
          gte(userSessions.expiresAt, new Date())
        )
      );

    const [activeUsers] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.organizationId, actor.organizationId), eq(users.isActive, true)));

    const failures = await db
      .select({ action: auditLogs.action, value: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, actor.organizationId),
          gte(auditLogs.createdAt, since),
          inArray(auditLogs.action, [...INCIDENT_ACTIONS])
        )
      )
      .groupBy(auditLogs.action);

    const [rateLimited] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(rateLimitHits)
      .where(gte(rateLimitHits.expiresAt, new Date()));

    const incidentRows = await db
      .select({
        id: auditLogs.id,
        createdAt: auditLogs.createdAt,
        action: auditLogs.action,
        actorName: auditLogs.actorName,
        summary: auditLogs.summary,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, actor.organizationId),
          inArray(auditLogs.action, [...INCIDENT_ACTIONS])
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);

    const valueOf = (action: string) => failures.find((row) => row.action === action)?.value ?? 0;

    return ok({
      generatedAt: new Date().toISOString(),
      windowHours: hours,
      driver: currentDriver(),
      databaseLatencyMs,
      databaseReachable: true,
      activeSessions: Number(sessions?.value ?? 0),
      activeUsers: Number(activeUsers?.value ?? 0),
      failedCommands: Number(valueOf('COMMAND_FAILED')),
      failedLogins: Number(valueOf('LOGIN_FAILED')),
      rateLimitedIdentifiers: Number(rateLimited?.value ?? 0),
      incidents: incidentRows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        action: row.action,
        actorName: row.actorName,
        summary: row.summary,
      })),
    });
  } catch (error) {
    return fail(toUserMessage(error));
  }
}

/** Indicateurs de santé sous forme de cartes prêtes à afficher. */
export function healthMetrics(health: SystemHealth): HealthMetric[] {
  const latencyTone: HealthMetric['tone'] =
    health.databaseLatencyMs > 500 ? 'danger' : health.databaseLatencyMs > 200 ? 'warn' : 'ok';
  return [
    {
      label: 'Base de données',
      value: health.databaseReachable ? `${health.driver === 'postgres' ? 'PostgreSQL' : 'PGlite'} · ${health.databaseLatencyMs} ms` : 'Injoignable',
      tone: health.databaseReachable ? latencyTone : 'danger',
    },
    { label: 'Sessions actives', value: String(health.activeSessions), tone: 'ok' },
    { label: 'Comptes actifs', value: String(health.activeUsers), tone: 'ok' },
    {
      label: 'Commandes en échec',
      value: String(health.failedCommands),
      tone: health.failedCommands > 0 ? 'warn' : 'ok',
    },
    {
      label: 'Connexions refusées',
      value: String(health.failedLogins),
      tone: health.failedLogins > 0 ? 'warn' : 'ok',
    },
    {
      label: 'Identifiants sous limitation',
      value: String(health.rateLimitedIdentifiers),
      tone: health.rateLimitedIdentifiers > 0 ? 'warn' : 'ok',
    },
  ];
}
