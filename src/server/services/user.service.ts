import 'server-only';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/client';
import { siteUserAssignments, sites, userSessions, users } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { assertPermission, BusinessRuleError } from '../policies/permissions';
import { hashPassword } from '../auth/password';
import { recordAudit } from './audit.service';
import { notify } from './notification.service';
import { fail, ok, type Result } from './result';

const createSchema = z.object({
  name: z.string().trim().min(2, 'Nom requis.').max(80),
  email: z.string().trim().toLowerCase().email('Adresse email invalide.'),
  role: z.enum(['OWNER', 'CENTRAL_MANAGER', 'SELLER']),
  assignedSiteId: z.uuid().nullable().optional(),
});

function temporaryPassword(): string {
  // 16 caractères aléatoires, affichés une seule fois au propriétaire.
  return randomBytes(12).toString('base64url');
}

type CreatableRole = 'OWNER' | 'CENTRAL_MANAGER' | 'SELLER';

/**
 * Cœur partagé de la création d'un compte (utilisé par `createUser` et par la
 * création atomique établissement + responsable de `createSite`) : insertion
 * du compte, rattachement à l'établissement, notification au propriétaire et
 * audit — toujours dans la transaction de l'appelant pour garantir
 * l'atomicité de l'ensemble. Le mot de passe temporaire est généré ici et
 * renvoyé une seule fois.
 */
export async function insertUserWithSideEffects(
  tx: Database,
  actor: Actor,
  data: { name: string; email: string; role: CreatableRole; assignedSiteId: string | null }
): Promise<{ userId: string; temporaryPassword: string }> {
  const plainPassword = temporaryPassword();
  const passwordHash = await hashPassword(plainPassword);

  const [created] = await tx
    .insert(users)
    .values({
      organizationId: actor.organizationId,
      name: data.name,
      email: data.email,
      passwordHash,
      role: data.role,
      assignedSiteId: data.assignedSiteId,
    })
    .returning({ id: users.id });
  if (!created) throw new BusinessRuleError('Création du compte impossible.');

  if (data.assignedSiteId) {
    await tx.insert(siteUserAssignments).values({
      organizationId: actor.organizationId,
      userId: created.id,
      siteId: data.assignedSiteId,
    });
  }

  await notify(
    {
      organizationId: actor.organizationId,
      type: 'REPLENISHMENT_APPROVED',
      title: 'Nouveau compte utilisateur',
      description: `${data.name} (${data.role}) a été créé. Mot de passe temporaire à transmettre de façon sécurisée.`,
      targetRoles: ['OWNER'],
      businessRef: created.id,
    },
    tx
  );

  await recordAudit(
    {
      actor,
      action: 'USER_CREATED',
      entityType: 'user',
      entityId: created.id,
      summary: `Compte ${data.name} (${data.role}) créé.`,
      siteId: data.assignedSiteId,
    },
    tx
  );

  return { userId: created.id, temporaryPassword: plainPassword };
}

/**
 * Création d'un compte par le propriétaire.
 * Aucun mot de passe n'est stocké en clair ; un mot de passe temporaire est
 * généré et renvoyé une seule fois pour transmission sécurisée.
 */
export async function createUser(
  actor: Actor,
  input: unknown
): Promise<Result<{ userId: string; temporaryPassword: string }>> {
  try {
    assertPermission(actor, 'USER_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Compte invalide.');

  const db = await getDb();
  const [duplicate] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${parsed.data.email}`)
    .limit(1);
  if (duplicate) return fail('Cette adresse email est déjà utilisée.');

  if (parsed.data.role === 'OWNER') {
    const [existingOwner] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, actor.organizationId), eq(users.role, 'OWNER')))
      .limit(1);
    if (existingOwner) {
      return fail('Un compte propriétaire existe déjà : un seul propriétaire décisionnaire est autorisé.');
    }
  }

  let siteId: string | null = null;
  if (parsed.data.role === 'SELLER' || parsed.data.role === 'CENTRAL_MANAGER') {
    if (!parsed.data.assignedSiteId) {
      return fail('Un établissement de rattachement est requis pour ce rôle.');
    }
    const [site] = await db
      .select()
      .from(sites)
      .where(and(eq(sites.id, parsed.data.assignedSiteId), eq(sites.organizationId, actor.organizationId)))
      .limit(1);
    if (!site || !site.isActive) return fail('Établissement introuvable ou inactif.');
    if (parsed.data.role === 'SELLER' && site.type !== 'SHOP') {
      return fail('Un vendeur est rattaché à une boutique de détail.');
    }
    if (parsed.data.role === 'CENTRAL_MANAGER' && site.type !== 'CENTRAL_WAREHOUSE') {
      return fail('Le responsable central est rattaché à l’entrepôt central.');
    }
    siteId = site.id;
  }

  try {
    return await db.transaction(async (tx) =>
      ok(
        await insertUserWithSideEffects(tx, actor, {
          name: parsed.data.name,
          email: parsed.data.email,
          role: parsed.data.role,
          assignedSiteId: siteId,
        })
      )
    );
  } catch (error) {
    return fail((error as Error).message);
  }
}

/** Activation / désactivation : la désactivation révoque immédiatement les sessions. */
export async function toggleUserActive(actor: Actor, userId: string): Promise<Result<{ isActive: boolean }>> {
  try {
    assertPermission(actor, 'USER_MANAGE');
  } catch (error) {
    return fail((error as Error).message);
  }
  if (userId === actor.id) return fail('Vous ne pouvez pas désactiver votre propre compte.');

  const db = await getDb();
  const [target] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.organizationId, actor.organizationId)))
    .limit(1);
  if (!target) return fail('Utilisateur introuvable.');

  try {
    return await db.transaction(async (tx) => {
      const nextActive = !target.isActive;
      await tx
        .update(users)
        .set({
          isActive: nextActive,
          sessionVersion: nextActive ? target.sessionVersion : target.sessionVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      if (!nextActive) {
        await tx.update(userSessions).set({ revokedAt: new Date() }).where(eq(userSessions.userId, userId));
      }

      await recordAudit(
        {
          actor,
          action: nextActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
          entityType: 'user',
          entityId: userId,
          summary: `Compte ${target.name} ${nextActive ? 'réactivé' : 'désactivé'}.`,
          siteId: target.assignedSiteId,
        },
        tx
      );

      return ok({ isActive: nextActive });
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}
