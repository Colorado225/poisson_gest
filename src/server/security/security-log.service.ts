import 'server-only';
import { getDb } from '../db/client';
import { auditLogs } from '../db/schema';
import type { Actor } from '../policies/permissions';
import type { AccessDeniedError } from '../policies/access';

/**
 * Journal de sécurité.
 *
 * Chaque refus significatif (tentative inter-établissement, ressource d'une
 * autre organisation, conversation privée, session invalide, affectation
 * incohérente) est écrit dans `audit_logs`, lisible par le propriétaire dans
 * l'écran de supervision. Le journal ne contient jamais de secret, de mot de
 * passe, de jeton ni le contenu privé d'un message : uniquement le type
 * d'événement, la ressource visée et l'établissement tenté.
 */

export type SecurityEventType =
  | 'ACCESS_DENIED'
  | 'CROSS_ORG_ATTEMPT'
  | 'CROSS_SITE_ATTEMPT'
  | 'PRIVATE_CONVERSATION_DENIED'
  | 'INVALID_SESSION'
  | 'INVALID_ASSIGNMENT'
  | 'SUPERVISION_READ';

const MAX_SUMMARY = 240;

type SecurityEventInput = {
  actor?: Actor | null;
  type: SecurityEventType;
  resourceType: string;
  resourceId?: string | null;
  siteId?: string | null;
  detail?: string;
  metadata?: Record<string, unknown>;
};

const SAFE_METADATA_KEYS = new Set([
  'reason',
  'attemptedSiteId',
  'organizationId',
  'route',
  'permission',
  'role',
  'scope',
  'method',
]);

function sanitizeMetadata(metadata?: Record<string, unknown>): Record<string, unknown> | null {
  if (!metadata) return null;
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!SAFE_METADATA_KEYS.has(key)) continue;
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      // Les chaînes arbitraires (contenu de message, e-mail, jeton) sont exclues.
      if (typeof value === 'string' && value.length > 120) continue;
      safe[key] = value;
    }
  }
  return Object.keys(safe).length > 0 ? safe : null;
}

export async function recordSecurityEvent(input: SecurityEventInput): Promise<void> {
  const { actor } = input;
  // Sans acteur valide ni organisation, aucune ligne ne peut être rattachée :
  // l'événement reste dans les logs applicatifs (console), jamais deviné.
  if (!actor?.organizationId || !actor.id || !actor.role) return;
  const summary = (input.detail ?? `Refus d'accès (${input.type})`).slice(0, MAX_SUMMARY);
  try {
    const db = await getDb();
    await db.insert(auditLogs).values({
      organizationId: actor.organizationId,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: `SECURITY_${input.type}`,
      entityType: input.resourceType,
      entityId: input.resourceId ?? 'n/a',
      summary,
      siteId: input.siteId ?? null,
      metadata: { ...(sanitizeMetadata(input.metadata) ?? {}), eventType: input.type },
    });
  } catch (error) {
    // Le journal de sécurité ne doit jamais empêcher un refus d'accès d'aboutir.
    console.error('[security] écriture du journal impossible', (error as Error).message);
  }
}

/** Journalise un refus levé par la couche de politiques d'accès. */
export async function recordAccessDenied(
  actor: Actor | null | undefined,
  error: AccessDeniedError,
  context: { resourceType?: string; resourceId?: string | null; route?: string } = {}
): Promise<void> {
  const type: SecurityEventType =
    error.reason === 'ORG_MISMATCH'
      ? 'CROSS_ORG_ATTEMPT'
      : error.reason === 'SITE_MISMATCH'
        ? 'CROSS_SITE_ATTEMPT'
        : error.reason === 'NOT_MEMBER'
          ? 'PRIVATE_CONVERSATION_DENIED'
          : error.reason === 'INVALID_ACTOR'
            ? 'INVALID_SESSION'
            : 'ACCESS_DENIED';

  await recordSecurityEvent({
    actor: actor ?? null,
    type,
    resourceType: context.resourceType ?? error.resource,
    resourceId: context.resourceId ?? null,
    siteId: actor?.siteId ?? null,
    detail: `${error.message} (${error.reason}).`,
    metadata: {
      reason: error.reason,
      attemptedSiteId: error.targetSiteId ?? undefined,
      role: actor?.role,
      route: context.route,
    },
  });
}
