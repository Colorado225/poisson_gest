import 'server-only';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import {
  conversationMembers,
  conversations,
  messages,
  notifications,
  sites,
  users,
} from '../db/schema';
import type { Message } from '@/lib/erp/types';
import type { Actor } from '../policies/permissions';
import { assertPermission } from '../policies/permissions';
import { recordAudit } from './audit.service';
import { ok, fail, type Result } from './result';

const sendSchema = z.object({
  recipientScope: z.string().min(1),
  subject: z.string().trim().min(2, 'Objet requis.').max(140),
  body: z.string().trim().min(2, 'Message requis.').max(4000),
});

// Scope libre (Phase 8, R10) : ALL, CENTRAL, DIRECT, ou code fonctionnel
// d'une boutique de l'organisation (résolu dynamiquement, plus de codes en dur).
type ConversationKey = { scope: string; siteId?: string | null; title: string };

async function resolveTarget(actor: Actor, recipientScope: string): Promise<ConversationKey> {
  if (recipientScope === 'ALL') {
    return { scope: 'ALL', title: 'Annonces générales' };
  }
  if (recipientScope === 'CENTRAL') {
    // Suite Phase 8 : la portée central cible l'équipe de l'entrepôt
    // (membres = utilisateurs rattachés au site central + propriétaire +
    // expéditeur), au lieu de tous les utilisateurs actifs. Les anciennes
    // conversations CENTRAL (site_id NULL) restent lisibles par leurs
    // membres ; les nouveaux envois ouvrent un fil rattaché au site central.
    const db = await getDb();
    const [central] = await db
      .select({ id: sites.id })
      .from(sites)
      .where(
        and(eq(sites.organizationId, actor.organizationId), eq(sites.type, 'CENTRAL_WAREHOUSE'))
      )
      .limit(1);
    return { scope: 'CENTRAL', siteId: central?.id ?? null, title: 'Entrepôt central' };
  }
  // Boutique ciblée : le scope est le code fonctionnel d'une boutique SHOP
  // de l'organisation (Phase 8 : tout code réel, plus seulement SHOP_A/B).
  {
    const db = await getDb();
    const [site] = await db
      .select()
      .from(sites)
      .where(
        and(
          eq(sites.organizationId, actor.organizationId),
          eq(sites.code, recipientScope),
          eq(sites.type, 'SHOP')
        )
      )
      .limit(1);
    if (site) {
      return { scope: site.code, siteId: site.id, title: site.name };
    }
  }
  // Message direct : l'identifiant fourni doit être un utilisateur de l'organisation.
  const db = await getDb();
  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, recipientScope), eq(users.organizationId, actor.organizationId)))
    .limit(1);
  if (!target) throw new Error('Destinataire introuvable.');
  if (actor.role === 'SELLER' && target.id !== actor.id && target.role === 'SELLER') {
    throw new Error('Un vendeur ne peut pas contacter directement le vendeur d’une autre boutique.');
  }
  return { scope: 'DIRECT', siteId: target.assignedSiteId, title: `Conversation directe` };
}

async function findOrCreateConversation(
  actor: Actor,
  key: ConversationKey,
  participants: string[]
): Promise<string> {
  const db = await getDb();
  const existing = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, actor.organizationId),
        eq(conversations.scope, key.scope),
        key.siteId ? eq(conversations.siteId, key.siteId) : isNull(conversations.siteId),
        key.scope === 'DIRECT' ? eq(conversations.title, key.title) : sql`true`
      )
    )
    .limit(1);

  let conversationId = existing[0]?.id;
  if (!conversationId) {
    const [created] = await db
      .insert(conversations)
      .values({
        organizationId: actor.organizationId,
        title: key.title,
        scope: key.scope,
        siteId: key.siteId ?? null,
        createdBy: actor.id,
      })
      .returning({ id: conversations.id });
    if (!created) throw new Error('Création de la conversation impossible.');
    conversationId = created.id;
  }

  // Les membres sont les acteurs concernés : expéditeur + destinataires.
  const memberIds = new Set(participants);
  if (key.scope === 'ALL') {
    const everyone = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, actor.organizationId), eq(users.isActive, true)));
    everyone.forEach((row) => memberIds.add(row.id));
  } else if (key.scope !== 'ALL' && key.scope !== 'DIRECT') {
    // Portée entrepôt (CENTRAL) ou boutique (code d'un site SHOP).
    const scoped = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.organizationId, actor.organizationId),
          eq(users.isActive, true),
          key.siteId ? eq(users.assignedSiteId, key.siteId) : sql`true`
        )
      );
    scoped.forEach((row) => memberIds.add(row.id));
    const owner = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, actor.organizationId), eq(users.role, 'OWNER')));
    owner.forEach((row) => memberIds.add(row.id));
  }

  if (memberIds.size > 0) {
    await db
      .insert(conversationMembers)
      .values([...memberIds].map((userId) => ({ conversationId, userId })))
      .onConflictDoNothing();
  }

  return conversationId;
}

export async function sendMessage(actor: Actor, input: unknown): Promise<Result<{ messageId: string }>> {
  try {
    assertPermission(actor, 'MESSAGE_SEND');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Message invalide.');

  try {
    const key = await resolveTarget(actor, parsed.data.recipientScope);
    const participants = key.scope === 'DIRECT' ? [actor.id, parsed.data.recipientScope] : [actor.id];
    const conversationId = await findOrCreateConversation(actor, key, participants);
    const db = await getDb();
    const [created] = await db
      .insert(messages)
      .values({
        conversationId,
        senderId: actor.id,
        subject: parsed.data.subject,
        body: parsed.data.body,
      })
      .returning({ id: messages.id });
    if (!created) return fail('Envoi du message impossible.');

    await recordAudit({
      actor,
      action: 'MESSAGE_SENT',
      entityType: 'message',
      entityId: created.id,
      summary: `Message « ${parsed.data.subject} » envoyé (${parsed.data.recipientScope}).`,
      siteId: actor.siteId,
    });

    return ok({ messageId: created.id });
  } catch (error) {
    return fail((error as Error).message);
  }
}

/** Messages visibles par l'acteur (filtrés par périmètre). */
export async function listMessagesForActor(actor: Actor, limit = 200): Promise<Message[]> {
  const db = await getDb();

  const visibleConversations = await db
    .select({ id: conversations.id })
    .from(conversations)
    .leftJoin(
      conversationMembers,
      and(eq(conversationMembers.conversationId, conversations.id), eq(conversationMembers.userId, actor.id))
    )
    .where(
      and(
        eq(conversations.organizationId, actor.organizationId),
        sql`(${conversationMembers.userId} IS NOT NULL OR ${conversations.scope} IN ('ALL', 'DIRECT'))`
      )
    );

  const ids = visibleConversations.map((row) => row.id);
  if (ids.length === 0) return [];

  const rows = await db
    .select({
      id: messages.id,
      senderId: messages.senderId,
      subject: messages.subject,
      body: messages.body,
      createdAt: messages.createdAt,
      scope: conversations.scope,
      conversationId: conversations.id,
      directCounterpart: sql<string | null>`(
        select split_part(string_agg(cm2.user_id::text, ','), ',', 1)
        from ${conversationMembers} cm2
        where cm2.conversation_id = ${conversations.id} and cm2.user_id <> ${actor.id}
      )`,
      reads: sql<string[]>`coalesce(
        (select array_agg(cm3.user_id::text)
         from ${conversationMembers} cm3
         where cm3.conversation_id = ${conversations.id}
           and cm3.last_read_at is not null
           and cm3.last_read_at >= ${messages.createdAt}),
        ARRAY[]::text[]
      )`,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(inArray(messages.conversationId, ids))
    .orderBy(desc(messages.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    senderId: row.senderId,
    recipientScope:
      row.scope === 'DIRECT' ? (row.directCounterpart ?? 'DIRECT') : row.scope,
    subject: row.subject,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    readByUserIds: row.reads ?? [],
  }));
}

export async function markMessageRead(actor: Actor, messageId: string): Promise<void> {
  const db = await getDb();
  const [message] = await db
    .select({ conversationId: messages.conversationId })
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);
  if (!message) throw new Error('Message introuvable.');

  const [membership] = await db
    .select({ id: conversationMembers.id, conversationId: conversationMembers.conversationId })
    .from(conversations)
    .leftJoin(
      conversationMembers,
      and(eq(conversationMembers.conversationId, conversations.id), eq(conversationMembers.userId, actor.id))
    )
    .where(eq(conversations.id, message.conversationId))
    .limit(1);

  if (!membership) throw new Error('Conversation introuvable.');
  if (!membership.id) {
    await db
      .insert(conversationMembers)
      .values({ conversationId: message.conversationId, userId: actor.id, lastReadAt: new Date() })
      .onConflictDoNothing();
    return;
  }
  await db
    .update(conversationMembers)
    .set({ lastReadAt: new Date() })
    .where(eq(conversationMembers.id, membership.id));
}

/** Dernières notifications utilisées par le centre de communication. */
export async function listRecentNotifications(organizationId: string, limit = 50) {
  const db = await getDb();
  return db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, organizationId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

export const messagingOrder = asc(messages.createdAt);
