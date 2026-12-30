import 'server-only';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import { notificationReads, notifications } from '../db/schema';
import type { AppNotification, Role } from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';

export type NotificationType = AppNotification['type'];

type NotifyInput = {
  organizationId: string;
  type: NotificationType;
  title: string;
  description: string;
  targetRoles: Role[];
  targetSiteId?: string | null;
  businessRef?: string | null;
};

/**
 * Une notification reflète un événement métier réellement enregistré.
 * Elle ne constitue jamais une autorisation (MAJ.md §13.3).
 */
export async function notify(input: NotifyInput, tx?: Database): Promise<void> {
  const db = tx ?? (await getDb());
  await db.insert(notifications).values({
    organizationId: input.organizationId,
    type: input.type,
    title: input.title,
    description: input.description,
    targetRoles: input.targetRoles,
    targetSiteId: input.targetSiteId ?? null,
    businessRef: input.businessRef ?? null,
  });
}

/** Notifications visibles par l'acteur, avec l'état de lecture. */
export async function listNotificationsForActor(actor: Actor, limit = 200): Promise<AppNotification[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      title: notifications.title,
      description: notifications.description,
      targetRoles: notifications.targetRoles,
      targetSiteId: notifications.targetSiteId,
      businessRef: notifications.businessRef,
      createdAt: notifications.createdAt,
      reads: sql<string[]>`coalesce(
        (select array_agg(nr.user_id::text) from ${notificationReads} nr where nr.notification_id = ${notifications.id}),
        ARRAY[]::text[]
      )`,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.organizationId, actor.organizationId),
        sql`${notifications.targetRoles} ? ${actor.role}`,
        or(
          isNull(notifications.targetSiteId),
          actor.role === 'SELLER' ? eq(notifications.targetSiteId, actor.siteId ?? '') : sql`true`
        )
      )
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description,
    targetRoles: row.targetRoles as Role[],
    targetSiteId: row.targetSiteId,
    businessRef: row.businessRef,
    createdAt: row.createdAt.toISOString(),
    readByUserIds: row.reads ?? [],
  }));
}

export async function markNotificationRead(actor: Actor, notificationId: string): Promise<void> {
  const db = await getDb();
  const [target] = await db
    .select({ id: notifications.id, targetRoles: notifications.targetRoles, targetSiteId: notifications.targetSiteId })
    .from(notifications)
    .where(and(eq(notifications.id, notificationId), eq(notifications.organizationId, actor.organizationId)))
    .limit(1);
  if (!target) throw new Error('Notification introuvable.');
  const roles = target.targetRoles as Role[];
  if (!roles.includes(actor.role)) throw new Error('Notification non destinée à votre rôle.');
  if (actor.role === 'SELLER' && target.targetSiteId && target.targetSiteId !== actor.siteId) {
    throw new Error('Notification non destinée à votre établissement.');
  }
  await db
    .insert(notificationReads)
    .values({ notificationId, userId: actor.id })
    .onConflictDoNothing();
}

export async function markAllNotificationsRead(actor: Actor): Promise<void> {
  const pending = await listNotificationsForActor(actor, 500);
  if (pending.length === 0) return;
  const db = await getDb();
  const unread = pending.filter((item) => !item.readByUserIds.includes(actor.id)).map((item) => item.id);
  if (unread.length === 0) return;
  await db
    .insert(notificationReads)
    .values(unread.map((notificationId) => ({ notificationId, userId: actor.id })))
    .onConflictDoNothing();
  void inArray;
}
