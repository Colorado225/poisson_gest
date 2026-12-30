import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { rateLimitHits, users } from '../db/schema';
import { assertPasswordStrength, hashPassword, verifyPassword } from './password';
import { createSession, destroySession, isDemoMode, requestMeta, revokeAllSessions } from './session';
import { ensureOrganization } from '../services/organization.service';
import { recordAudit } from '../services/audit.service';
import type { Result } from '../services/result';
import { fail, ok } from '../services/result';

const signInSchema = z.object({
  email: z.string().trim().toLowerCase().email('Adresse email invalide.'),
  password: z.string().min(1, 'Mot de passe requis.'),
});

const RATE_LIMIT_BUCKET = 'auth:signin';
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 8;

/** Limitation de débit persistée : 8 tentatives par email et par fenêtre. */
async function registerAttempt(identifier: string): Promise<boolean> {
  const db = await getDb();
  const now = new Date();
  const windowStart = new Date(now.getTime() - RATE_WINDOW_MS);
  await db
    .delete(rateLimitHits)
    .where(and(eq(rateLimitHits.bucket, RATE_LIMIT_BUCKET), sql`${rateLimitHits.expiresAt} < ${now}`));

  const existing = await db
    .select()
    .from(rateLimitHits)
    .where(and(eq(rateLimitHits.bucket, RATE_LIMIT_BUCKET), eq(rateLimitHits.identifier, identifier)))
    .limit(1);

  const row = existing[0];
  if (!row) {
    await db.insert(rateLimitHits).values({
      bucket: RATE_LIMIT_BUCKET,
      identifier,
      hits: 1,
      windowStart: now,
      expiresAt: new Date(now.getTime() + RATE_WINDOW_MS),
    });
    return true;
  }

  if (row.windowStart < windowStart) {
    await db
      .update(rateLimitHits)
      .set({ hits: 1, windowStart: now, expiresAt: new Date(now.getTime() + RATE_WINDOW_MS) })
      .where(eq(rateLimitHits.id, row.id));
    return true;
  }

  if (row.hits >= RATE_MAX_ATTEMPTS) return false;

  await db
    .update(rateLimitHits)
    .set({ hits: row.hits + 1 })
    .where(eq(rateLimitHits.id, row.id));
  return true;
}

async function clearAttempts(identifier: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(rateLimitHits)
    .where(and(eq(rateLimitHits.bucket, RATE_LIMIT_BUCKET), eq(rateLimitHits.identifier, identifier)));
}

/** Trace une tentative de connexion refusée sur un compte existant. */
async function auditLoginFailure(
  user: { id: string; name: string; role: 'OWNER' | 'CENTRAL_MANAGER' | 'SELLER'; organizationId: string; assignedSiteId: string | null },
  reason: string
): Promise<void> {
  try {
    await recordAudit({
      actor: {
        id: user.id,
        name: user.name,
        email: '',
        role: user.role,
        organizationId: user.organizationId,
        siteId: user.assignedSiteId,
        isActive: true,
        siteType: null,
        siteCode: null,
      },
      action: 'LOGIN_FAILED',
      entityType: 'user',
      entityId: user.id,
      summary: `Connexion refusée pour ${user.name} — ${reason}.`,
      siteId: user.assignedSiteId,
      metadata: { reason },
    });
  } catch {
    // La journalisation ne doit jamais empêcher une réponse de connexion.
  }
}

export async function signIn(input: unknown): Promise<Result<{ userId: string }>> {
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? 'Identifiants invalides.');
  }
  const { email, password } = parsed.data;

  if (!(await registerAttempt(email))) {
    return fail('Trop de tentatives de connexion. Réessayez dans quelques minutes.');
  }

  const db = await getDb();
  const rows = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
  const user = rows[0];

  // Message identique dans tous les cas : aucune énumération de comptes.
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    // Un échec n'est journalisé que si le compte existe : pas d'écriture
    // illimitée pour des adresses inconnues (couvertes par la limitation).
    if (user) await auditLoginFailure(user, 'Mot de passe incorrect');
    return fail('Adresse email ou mot de passe incorrect.');
  }
  if (!user.isActive) {
    await auditLoginFailure(user, 'Compte désactivé');
    return fail('Ce compte est désactivé. Contactez le propriétaire.');
  }

  await clearAttempts(email);
  await createSession(user.id, await requestMeta());
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));

  return ok({ userId: user.id });
}

/** Connexion de démonstration : réservée au moteur embarqué (jamais en production). */
export async function signInDemo(userId: string): Promise<Result<{ userId: string }>> {
  if (!isDemoMode()) {
    return fail('La connexion de démonstration est désactivée sur cet environnement.');
  }
  const db = await getDb();
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = rows[0];
  if (!user || !user.isActive) return fail('Compte de démonstration introuvable.');
  await createSession(user.id, await requestMeta());
  return ok({ userId: user.id });
}

export async function signOut(): Promise<void> {
  await destroySession();
}

const createOwnerSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(2),
  password: z.string().min(10),
});

/**
 * Création du premier compte propriétaire.
 * Utilisé uniquement par la commande d'initialisation protégée
 * (`npm run db:create-owner`), jamais par une route publique.
 */
export async function provisionOwner(input: unknown): Promise<Result<{ userId: string }>> {
  const parsed = createOwnerSchema.safeParse(input);
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message ?? 'Paramètres invalides.');
  }
  try {
    assertPasswordStrength(parsed.data.password);
  } catch (error) {
    return fail((error as Error).message);
  }

  const db = await getDb();
  const existingOwner = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'OWNER'))
    .limit(1);
  if (existingOwner.length > 0) {
    return fail('Un compte propriétaire existe déjà. Utilisez la gestion des utilisateurs.');
  }

  const organization = await ensureOrganization();
  const passwordHash = await hashPassword(parsed.data.password);
  const [created] = await db
    .insert(users)
    .values({
      organizationId: organization.id,
      name: parsed.data.name,
      email: parsed.data.email,
      passwordHash,
      role: 'OWNER',
      assignedSiteId: null,
    })
    .returning({ id: users.id });

  if (!created) return fail('Création du compte propriétaire impossible.');
  return ok({ userId: created.id });
}

/** Changement de mot de passe en libre-service (tous rôles, compte courant). */
export async function changePassword(userId: string, input: unknown): Promise<Result<null>> {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(10),
  });
  const parsed = schema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Paramètres invalides.');

  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return fail('Compte introuvable.');
  if (!(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
    return fail('Mot de passe actuel incorrect.');
  }
  try {
    assertPasswordStrength(parsed.data.newPassword);
  } catch (error) {
    return fail((error as Error).message);
  }
  const passwordHash = await hashPassword(parsed.data.newPassword);
  await db
    .update(users)
    .set({ passwordHash, sessionVersion: user.sessionVersion + 1, updatedAt: new Date() })
    .where(eq(users.id, userId));
  await revokeAllSessions(userId);
  return ok(null);
}
