import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import { getDb } from '../db/client';
import { sites, userSessions, users } from '../db/schema';
import type { Actor } from '../policies/permissions';
import { PermissionError } from '../policies/permissions';
import { AccessDeniedError, assertValidActor } from '../policies/access';
import { recordSecurityEvent } from '../security/security-log.service';

export const SESSION_COOKIE = 'pp_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 h

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Secret d'application (sessions, liens de partage signés). */
export function getAuthSecret(): string {
  requireAuthSecret();
  const secret = process.env.AUTH_SECRET ?? '';
  if (secret.length < 32) {
    throw new PermissionError(
      'Configuration incomplète : AUTH_SECRET (32 caractères minimum) est requis.'
    );
  }
  return secret;
}

function requireAuthSecret(): void {
  const secret = process.env.AUTH_SECRET ?? '';
  if (secret.length >= 32) return;

  // Développement embarqué : un secret local aléatoire est généré une fois dans
  // .data (jamais versionné). En production ou avec Neon, aucun repli n'existe.
  const embedded = !process.env.DATABASE_URL && process.env.NODE_ENV !== 'production';
  if (embedded) {
    try {
      const fs = require('node:fs') as typeof import('node:fs');
      const path = require('node:path') as typeof import('node:path');
      const dir = path.resolve('.data');
      const file = path.join(dir, 'auth-secret');
      if (!fs.existsSync(file)) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, randomBytes(48).toString('base64url'), { mode: 0o600 });
      }
      process.env.AUTH_SECRET = fs.readFileSync(file, 'utf8').trim();
      return;
    } catch {
      // Repli interdit : on retombe sur l'erreur explicite ci-dessous.
    }
  }

  // Le secret n'est pas utilisé pour signer le jeton (celui-ci est aléatoire et
  // haché en base) mais il authentifie l'environnement : sans lui, aucune session.
  throw new PermissionError(
    'Configuration incomplète : AUTH_SECRET (32 caractères minimum) est requis pour gérer les sessions.'
  );
}

export type SessionMeta = { userAgent?: string; ipAddress?: string };

/** Crée une session serveur et pose le cookie httpOnly. */
export async function createSession(userId: string, meta: SessionMeta = {}): Promise<void> {
  requireAuthSecret();
  const db = await getDb();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new PermissionError('Compte inexistant.');

  await db.insert(userSessions).values({
    userId,
    tokenHash: hashToken(token),
    sessionVersion: user.sessionVersion,
    expiresAt,
    userAgent: meta.userAgent?.slice(0, 250) ?? '',
    ipAddress: meta.ipAddress?.slice(0, 80) ?? '',
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(eq(userSessions.tokenHash, hashToken(token)));
  }
  cookieStore.delete(SESSION_COOKIE);
}

async function resolveActor(): Promise<Actor | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const db = await getDb();
  const rows = await db
    .select({
      userId: users.id,
      organizationId: users.organizationId,
      name: users.name,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      siteId: users.assignedSiteId,
      siteType: sites.type,
      siteCode: sites.code,
      sessionVersion: users.sessionVersion,
    })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    // Le site doit appartenir à la MÊME organisation : une affectation
    // inter-organisations est traitée comme une session invalide.
    .leftJoin(
      sites,
      and(eq(sites.id, users.assignedSiteId), eq(sites.organizationId, users.organizationId))
    )
    .where(
      and(
        eq(userSessions.tokenHash, hashToken(token)),
        isNull(userSessions.revokedAt),
        gt(userSessions.expiresAt, new Date()),
        sql`${userSessions.sessionVersion} = ${users.sessionVersion}`
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive) return null;

  const actor: Actor = {
    id: row.userId,
    organizationId: row.organizationId,
    name: row.name,
    email: row.email,
    role: row.role,
    siteId: row.siteId,
    isActive: row.isActive,
    siteType: row.siteType ?? null,
    siteCode: row.siteCode ?? null,
  };

  // Germe de session : toute affectation incohérente (propriétaire rattaché à
  // un site, central hors entrepôt, vendeur sans boutique, site d'une autre
  // organisation) invalide la session et alimente le journal de sécurité.
  try {
    assertValidActor(actor);
  } catch (error) {
    await recordSecurityEvent({
      actor,
      type: error instanceof AccessDeniedError && error.reason === 'INVALID_ACTOR' ? 'INVALID_ASSIGNMENT' : 'INVALID_SESSION',
      resourceType: 'session',
      resourceId: null,
      detail: (error as Error).message,
      metadata: { reason: 'INVALID_ASSIGNMENT', role: actor.role, attemptedSiteId: actor.siteId ?? undefined },
    });
    return null;
  }

  return actor;
}

/** Acteur courant, mémoïsé pour la durée de la requête. */
export const getActor = cache(resolveActor);

export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) {
    throw new PermissionError('Authentification requise.');
  }
  assertValidActor(actor);
  return actor;
}

export async function requestMeta(): Promise<SessionMeta> {
  const headerList = await headers();
  return {
    userAgent: headerList.get('user-agent') ?? '',
    ipAddress:
      headerList.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      headerList.get('x-real-ip') ??
      '',
  };
}

/** Révoque toutes les sessions d'un utilisateur (désactivation, mot de passe). */
export async function revokeAllSessions(userId: string): Promise<void> {
  const db = await getDb();
  await db.update(userSessions).set({ revokedAt: new Date() }).where(eq(userSessions.userId, userId));
}

/** Mode démonstration : moteur embarqué uniquement, jamais en production. */
export function isDemoMode(): boolean {
  return !process.env.DATABASE_URL && process.env.NODE_ENV !== 'production';
}
