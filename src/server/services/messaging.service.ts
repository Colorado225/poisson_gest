import 'server-only';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { conversationMembers, conversations, messages, sites, users } from '../db/schema';
import type { Message } from '@/lib/erp/types';
import { PermissionError, type Actor } from '../policies/permissions';
import { AccessDeniedError, assertConversationMember, assertValidActor, directConversationKey } from '../policies/access';
import { recordAudit } from './audit.service';
import { recordSecurityEvent } from '../security/security-log.service';
import { ok, fail, type Result } from './result';

const sendSchema = z.object({
  recipientScope: z.string().min(1),
  subject: z.string().trim().min(2, 'Objet requis.').max(140),
  body: z.string().trim().min(2, 'Message requis.').max(4000),
});

type ConversationScope = 'ALL' | 'CENTRAL' | 'SHOP_A' | 'SHOP_B' | 'DIRECT';

type ConversationKey = {
  scope: ConversationScope;
  siteId: string | null;
  title: string;
  /** Membres destinataires (hors expéditeur éventuel). */
  members: string[];
  /** Clé canonique pour les conversations directes (participants triés). */
  directKey: string | null;
};

const SHOP_SCOPES = new Set(['SHOP_A', 'SHOP_B']);

/**
 * Résolution du destinataire.
 *
 * Le périmètre autorisé dépend du rôle de l'acteur (jamais d'un identifiant
 * fourni par le client) :
 *  - annonce générale (`ALL`) : propriétaire uniquement ;
 *  - entrepôt (`CENTRAL`) : tous les rôles de l'organisation ;
 *  - boutique (`SHOP_x`) : propriétaire, central, et vendeur de *cette* boutique ;
 *  - direct : le propriétaire et le central écrivent à qui ils veulent de
 *    l'organisation ; un vendeur ne peut écrire qu'au propriétaire ou au
 *    responsable central (jamais à un autre vendeur, même de sa boutique).
 */
async function resolveTarget(actor: Actor, recipientScope: string): Promise<ConversationKey> {
  assertValidActor(actor);
  const db = await getDb();

  if (recipientScope === 'ALL') {
    if (actor.role !== 'OWNER') {
      throw new AccessDeniedError('ROLE_FORBIDDEN', 'Seul le propriétaire peut publier une annonce générale.');
    }
    const everyone = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, actor.organizationId), eq(users.isActive, true)));
    return {
      scope: 'ALL',
      siteId: null,
      title: 'Annonces générales',
      members: everyone.map((row) => row.id).filter((id) => id !== actor.id),
      directKey: null,
    };
  }

  if (recipientScope === 'CENTRAL') {
    const centralSite = await db
      .select({ id: sites.id })
      .from(sites)
      .where(
        and(
          eq(sites.organizationId, actor.organizationId),
          eq(sites.type, 'CENTRAL_WAREHOUSE')
        )
      )
      .limit(1);
    if (!centralSite[0]) throw new Error('Entrepôt central introuvable.');

    const staff = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.organizationId, actor.organizationId),
          eq(users.isActive, true),
          eq(users.assignedSiteId, centralSite[0].id)
        )
      );
    const owners = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, actor.organizationId), eq(users.role, 'OWNER')));
    return {
      scope: 'CENTRAL',
      siteId: centralSite[0].id,
      title: 'Entrepôt central',
      members: [...new Set([...staff, ...owners].map((row) => row.id))].filter((id) => id !== actor.id),
      directKey: null,
    };
  }

  if (SHOP_SCOPES.has(recipientScope)) {
    if (actor.role === 'SELLER' && actor.siteCode !== recipientScope) {
      await recordSecurityEvent({
        actor,
        type: 'CROSS_SITE_ATTEMPT',
        resourceType: 'conversation',
        detail: 'Tentative d’envoi vers le groupe d’une autre boutique.',
        metadata: { reason: 'SITE_MISMATCH', scope: recipientScope, attemptedSiteId: actor.siteId ?? undefined },
      });
      throw new AccessDeniedError('SITE_MISMATCH', 'Établissement destinataire hors de votre périmètre.');
    }
    const [site] = await db
      .select()
      .from(sites)
      .where(and(eq(sites.organizationId, actor.organizationId), eq(sites.code, recipientScope)))
      .limit(1);
    if (!site) throw new Error('Établissement destinataire introuvable.');

    const shopStaff = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.organizationId, actor.organizationId),
          eq(users.isActive, true),
          eq(users.assignedSiteId, site.id)
        )
      );
    const owners = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, actor.organizationId), eq(users.role, 'OWNER')));

    return {
      scope: recipientScope as ConversationScope,
      siteId: site.id,
      title: site.name,
      members: [...new Set([...shopStaff, ...owners].map((row) => row.id))].filter((id) => id !== actor.id),
      directKey: null,
    };
  }

  // ── Message direct ────────────────────────────────────────────────────────
  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, recipientScope), eq(users.organizationId, actor.organizationId)))
    .limit(1);
  if (!target) throw new Error('Destinataire introuvable.');
  if (!target.isActive) throw new Error('Destinataire introuvable.');
  if (target.id === actor.id) throw new Error('Destinataire invalide.');

  if (actor.role === 'SELLER' && target.role !== 'OWNER' && target.role !== 'CENTRAL_MANAGER') {
    // Un vendeur ne s'adresse en direct qu'au propriétaire ou au responsable central.
    await recordSecurityEvent({
      actor,
      type: 'ACCESS_DENIED',
      resourceType: 'conversation',
      detail: 'Tentative de conversation directe hors périmètre vendeur.',
      metadata: { reason: 'ROLE_FORBIDDEN', scope: 'DIRECT' },
    });
    throw new AccessDeniedError(
      'ROLE_FORBIDDEN',
      'Un vendeur ne peut écrire qu’au propriétaire ou au responsable central.'
    );
  }

  return {
    scope: 'DIRECT',
    siteId: null,
    title: 'Conversation directe',
    members: [target.id],
    directKey: directConversationKey([actor.id, target.id]),
  };
}

/**
 * Conversation existante ou création atomique.
 *
 * Une conversation directe est identifiée par la clé canonique de ses deux
 * participants (`direct_key`, index unique partiel) : deux binômes distincts ne
 * partagent plus jamais un même fil, même au sein d'un même établissement.
 * Création et adhésions sont dans la même transaction.
 */
async function findOrCreateConversation(actor: Actor, key: ConversationKey): Promise<string> {
  const db = await getDb();
  const participantIds = [...new Set([actor.id, ...key.members])];

  return db.transaction(async (tx) => {
    if (key.scope === 'DIRECT') {
      const directKey = key.directKey ?? directConversationKey(participantIds);
      const [created] = await tx
        .insert(conversations)
        .values({
          organizationId: actor.organizationId,
          title: key.title,
          scope: 'DIRECT',
          siteId: null,
          createdBy: actor.id,
          directKey,
        })
        .onConflictDoNothing()
        .returning({ id: conversations.id });

      let conversationId = created?.id;
      if (!conversationId) {
        const [existing] = await tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, actor.organizationId),
              eq(conversations.scope, 'DIRECT'),
              eq(conversations.directKey, directKey)
            )
          )
          .limit(1);
        if (!existing) throw new Error('Création de la conversation impossible.');
        conversationId = existing.id;
      }

      await tx
        .insert(conversationMembers)
        .values(participantIds.map((userId) => ({ conversationId: conversationId as string, userId })))
        .onConflictDoNothing();

      return conversationId;
    }

    const [existing] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, actor.organizationId),
          eq(conversations.scope, key.scope),
          key.siteId ? eq(conversations.siteId, key.siteId) : isNull(conversations.siteId)
        )
      )
      .limit(1);

    let conversationId = existing?.id;
    if (!conversationId) {
      const [created] = await tx
        .insert(conversations)
        .values({
          organizationId: actor.organizationId,
          title: key.title,
          scope: key.scope,
          siteId: key.siteId,
          createdBy: actor.id,
        })
        .returning({ id: conversations.id });
      if (!created) throw new Error('Création de la conversation impossible.');
      conversationId = created.id;
    }

    if (participantIds.length > 0) {
      await tx
        .insert(conversationMembers)
        .values(participantIds.map((userId) => ({ conversationId: conversationId as string, userId })))
        .onConflictDoNothing();
    }

    return conversationId;
  });
}

export async function sendMessage(actor: Actor, input: unknown): Promise<Result<{ messageId: string }>> {
  try {
    assertValidActor(actor);
    if (actor.role !== 'OWNER' && actor.role !== 'CENTRAL_MANAGER' && actor.role !== 'SELLER') {
      return fail('Envoi de message non autorisé.');
    }
  } catch (error) {
    await recordSecurityEvent({
      actor,
      type: 'INVALID_SESSION',
      resourceType: 'message',
      detail: (error as Error).message,
    });
    return fail('Session invalide ou compte désactivé.');
  }

  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Message invalide.');

  try {
    const key = await resolveTarget(actor, parsed.data.recipientScope);
    const conversationId = await findOrCreateConversation(actor, key);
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
    if (error instanceof PermissionError) {
      return fail(error.message);
    }
    return fail((error as Error).message);
  }
}

/**
 * Messages visibles par l'acteur.
 *
 * Règle stricte : l'acteur ne lit que les conversations dont il est **membre**
 * (adhésion explicite en base), plus les messages qu'il a lui-même envoyés.
 * Aucune visibilité n'est déduite du `scope` de la conversation.
 */
export async function listMessagesForActor(actor: Actor, limit = 200): Promise<Message[]> {
  assertValidActor(actor);
  const db = await getDb();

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
    .where(
      and(
        eq(conversations.organizationId, actor.organizationId),
        or(
          sql`exists (
            select 1 from ${conversationMembers} cm
            where cm.conversation_id = ${conversations.id} and cm.user_id = ${actor.id}
          )`,
          eq(messages.senderId, actor.id)
        )
      )
    )
    .orderBy(desc(messages.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    senderId: row.senderId,
    recipientScope: row.scope === 'DIRECT' ? (row.directCounterpart ?? 'DIRECT') : row.scope,
    subject: row.subject,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    readByUserIds: row.reads ?? [],
  }));
}

/**
 * Marquage d'un message comme lu.
 *
 * L'acteur doit être membre de la conversation (ou en être l'expéditeur).
 * Aucune adhésion implicite n'est créée : une tentative hors périmètre est
 * refusée et journalisée — le message renvoyé reste indistinct.
 */
export async function markMessageRead(actor: Actor, messageId: string): Promise<void> {
  assertValidActor(actor);
  const db = await getDb();
  const [message] = await db
    .select({ id: messages.id, conversationId: messages.conversationId, senderId: messages.senderId })
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);
  if (!message) throw new Error('Message introuvable.');

  const [conversation] = await db
    .select({ id: conversations.id, organizationId: conversations.organizationId })
    .from(conversations)
    .where(eq(conversations.id, message.conversationId))
    .limit(1);
  if (!conversation || conversation.organizationId !== actor.organizationId) {
    await recordSecurityEvent({
      actor,
      type: 'CROSS_ORG_ATTEMPT',
      resourceType: 'message',
      resourceId: messageId,
      detail: 'Tentative de lecture d’un message d’une autre organisation.',
      metadata: { reason: 'ORG_MISMATCH' },
    });
    throw new Error('Message introuvable.');
  }

  const [membership] = await db
    .select({ id: conversationMembers.id })
    .from(conversationMembers)
    .where(
      and(eq(conversationMembers.conversationId, message.conversationId), eq(conversationMembers.userId, actor.id))
    )
    .limit(1);

  if (!membership) {
    if (message.senderId === actor.id) return;
    await recordSecurityEvent({
      actor,
      type: 'PRIVATE_CONVERSATION_DENIED',
      resourceType: 'message',
      resourceId: messageId,
      detail: 'Tentative de lecture d’une conversation dont l’acteur n’est pas membre.',
      metadata: { reason: 'NOT_MEMBER' },
    });
    throw new AccessDeniedError('NOT_MEMBER', 'Message introuvable.');
  }

  await db
    .update(conversationMembers)
    .set({ lastReadAt: new Date() })
    .where(eq(conversationMembers.id, membership.id));
}

/** Vérifie l'appartenance d'un acteur à une conversation (usage interne). */
export async function assertActorIsConversationMember(actor: Actor, conversationId: string): Promise<void> {
  const db = await getDb();
  const rows = await db
    .select({ userId: conversationMembers.userId, organizationId: conversations.organizationId })
    .from(conversationMembers)
    .innerJoin(conversations, eq(conversations.id, conversationMembers.conversationId))
    .where(eq(conversationMembers.conversationId, conversationId));
  const [conversation] = rows[0] ? [{ organizationId: rows[0].organizationId }] : [];
  if (!conversation || conversation.organizationId !== actor.organizationId) {
    throw new AccessDeniedError('NOT_MEMBER', 'Conversation introuvable.');
  }
  assertConversationMember(
    actor,
    rows.map((row) => row.userId),
    'conversation'
  );
}

export const messagingOrder = asc(messages.createdAt);
