import 'server-only';
import { desc, eq } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import { auditLogs } from '../db/schema';
import type { AuditLog } from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';

type AuditInput = {
  actor: Actor;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  siteId?: string | null;
  metadata?: Record<string, unknown>;
};

/** Journal append-only : jamais modifié, jamais supprimé par l'application. */
export async function recordAudit(input: AuditInput, tx?: Database): Promise<void> {
  const db = tx ?? (await getDb());
  await db.insert(auditLogs).values({
    organizationId: input.actor.organizationId,
    actorId: input.actor.id,
    actorName: input.actor.name,
    actorRole: input.actor.role,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    summary: input.summary,
    siteId: input.siteId ?? null,
    metadata: input.metadata ?? null,
  });
}

export async function listAuditLogs(organizationId: string, limit = 200): Promise<AuditLog[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.organizationId, organizationId))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    actorId: row.actorId ?? '',
    actorName: row.actorName,
    actorRole: row.actorRole,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    summary: row.summary,
    siteId: row.siteId,
    createdAt: row.createdAt.toISOString(),
  }));
}
