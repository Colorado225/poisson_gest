import 'server-only';
import type { Role } from '@/lib/erp/types';
import { PermissionError, type Actor } from './permissions';

/**
 * Garde-fous d'accès transverses.
 *
 * Toutes les décisions d'autorisation partent de l'objet `Actor` construit par
 * `src/server/auth/session.ts` (jamais d'un rôle, d'un `userId` ou d'un
 * `siteId` fourni par le navigateur). Ces fonctions sont volontairement
 * *fail-closed* : toute anomalie (acteur incohérent, ressource d'une autre
 * organisation, établissement hors périmètre, non-membre d'une conversation)
 * lève une erreur avant que la moindre donnée ne soit lue ou écrite.
 */

export type DenialReason =
  | 'INVALID_ACTOR'
  | 'ORG_MISMATCH'
  | 'SITE_MISMATCH'
  | 'SITE_TYPE_MISMATCH'
  | 'NOT_MEMBER'
  | 'ROLE_FORBIDDEN'
  | 'OWNER_ONLY'
  | 'RESOURCE_NOT_FOUND';

export class AccessDeniedError extends PermissionError {
  readonly reason: DenialReason;
  readonly resource: string;
  readonly targetSiteId: string | null;

  constructor(
    reason: DenialReason,
    message: string,
    options: { resource?: string; targetSiteId?: string | null } = {}
  ) {
    super(message);
    this.name = 'AccessDeniedError';
    this.reason = reason;
    this.resource = options.resource ?? 'resource';
    this.targetSiteId = options.targetSiteId ?? null;
  }
}

export type SiteKind = 'CENTRAL_WAREHOUSE' | 'SHOP';

/** Visibilité déclarée d'une ressource, du point de vue de l'organisation. */
export type ResourceVisibility = 'ORGANIZATION' | 'SITE' | 'OWNER_ONLY';

export type ResourceScope = {
  /** Organisation propriétaire de la ressource (comparée à celle de l'acteur). */
  organizationId: string;
  /** Établissement de la ressource (`null` = ressource transverse). */
  siteId?: string | null;
  /** Périmètre de lecture attendu. Défaut : `SITE` si `siteId`, sinon `ORGANIZATION`. */
  visibility?: ResourceVisibility;
  /** Conversations privées : liste des membres autorisés. */
  memberUserIds?: readonly string[];
  /**
   * Coordination logistique : le responsable central peut lire des données
   * opérationnelles des boutiques (stocks, alertes, transferts), jamais leurs
   * finances détaillées ni leurs utilisateurs.
   */
  allowCentralCrossSite?: boolean;
};

/**
 * Cohérence intrinsèque de l'acteur : rôle, établissement, type d'établissement.
 * Invariants (§ affectations) :
 *  - OWNER : aucune affectation, autorité globale ;
 *  - CENTRAL_MANAGER : entrepôt central actif ;
 *  - SELLER : boutique active.
 */
export function assertValidActor(actor: Actor | null | undefined): asserts actor is Actor {
  if (!actor) {
    throw new AccessDeniedError('INVALID_ACTOR', 'Session invalide ou expirée.');
  }
  if (!actor.isActive) {
    throw new AccessDeniedError('INVALID_ACTOR', 'Compte désactivé.');
  }
  if (!actor.id || !actor.organizationId || !actor.role) {
    throw new AccessDeniedError('INVALID_ACTOR', 'Identité incomplète.');
  }

  if (actor.role === 'OWNER') {
    if (actor.siteId) {
      throw new AccessDeniedError('INVALID_ACTOR', 'Affectation incohérente : le propriétaire ne dépend d’aucun établissement.');
    }
    return;
  }

  if (actor.role === 'CENTRAL_MANAGER') {
    if (!actor.siteId || actor.siteType !== 'CENTRAL_WAREHOUSE') {
      throw new AccessDeniedError(
        'INVALID_ACTOR',
        'Affectation incohérente : le responsable central doit être rattaché à l’entrepôt central.'
      );
    }
    return;
  }

  if (actor.role === 'SELLER') {
    if (!actor.siteId || actor.siteType !== 'SHOP') {
      throw new AccessDeniedError(
        'INVALID_ACTOR',
        'Affectation incohérente : un vendeur doit être rattaché à une boutique.'
      );
    }
  }
}

export function assertOrganizationAccess(actor: Actor, organizationId: string): void {
  assertValidActor(actor);
  if (!organizationId || actor.organizationId !== organizationId) {
    throw new AccessDeniedError('ORG_MISMATCH', 'Ressource hors de votre organisation.', {
      resource: 'organization',
    });
  }
}

export function assertSiteType(actor: Actor, expected: SiteKind | readonly SiteKind[]): void {
  assertValidActor(actor);
  const allowed = Array.isArray(expected) ? expected : [expected as SiteKind];
  if (!actor.siteType || !allowed.includes(actor.siteType as SiteKind)) {
    throw new AccessDeniedError(
      'SITE_TYPE_MISMATCH',
      'Opération réservée à un autre type d’établissement.',
      { resource: 'site-type', targetSiteId: actor.siteId }
    );
  }
}

function isSellerOwnedSite(actor: Actor, siteId: string | null | undefined): boolean {
  return Boolean(siteId) && actor.siteId === siteId;
}

/**
 * Lecture d'une ressource : organisation identique, puis périmètre.
 * - OWNER_ONLY : seul le propriétaire lit ;
 * - SITE : le vendeur est limité à sa boutique, le central à son entrepôt ;
 * - ORGANIZATION : données de coordination (référentiels, établissements).
 * Une conversation privée exige en plus l'appartenance explicite.
 */
export function assertCanReadResource(actor: Actor, scope: ResourceScope, resource = 'resource'): void {
  assertValidActor(actor);
  assertOrganizationAccess(actor, scope.organizationId);

  if (scope.memberUserIds) {
    assertConversationMember(actor, scope.memberUserIds, resource);
  }

  const visibility: ResourceVisibility = scope.visibility ?? (scope.siteId ? 'SITE' : 'ORGANIZATION');

  if (visibility === 'OWNER_ONLY') {
    if (actor.role !== 'OWNER') {
      throw new AccessDeniedError('OWNER_ONLY', 'Donnée réservée au propriétaire.', {
        resource,
        targetSiteId: scope.siteId ?? null,
      });
    }
    return;
  }

  if (visibility === 'SITE') {
    if (actor.role === 'OWNER') return;
    if (scope.siteId && isSellerOwnedSite(actor, scope.siteId)) return;
    if (actor.role === 'CENTRAL_MANAGER') {
      if (scope.siteId === actor.siteId) return;
      if (scope.allowCentralCrossSite) return;
    }
    throw new AccessDeniedError('SITE_MISMATCH', 'Ressource hors de votre établissement.', {
      resource,
      targetSiteId: scope.siteId ?? null,
    });
  }
}

/**
 * Écriture : la lecture doit être autorisée **et** le rôle figurer dans la
 * liste blanche de l'opération.
 */
export function assertCanWriteResource(
  actor: Actor,
  scope: ResourceScope,
  allowedRoles: readonly Role[],
  resource = 'resource'
): void {
  assertCanReadResource(actor, scope, resource);
  if (!allowedRoles.includes(actor.role)) {
    throw new AccessDeniedError('ROLE_FORBIDDEN', 'Opération interdite à votre rôle.', {
      resource,
      targetSiteId: scope.siteId ?? null,
    });
  }
}

/** Appartenance à une conversation : aucune exception de rôle implicite. */
export function assertConversationMember(
  actor: Actor,
  memberUserIds: readonly string[],
  resource = 'conversation'
): void {
  assertValidActor(actor);
  if (!memberUserIds.includes(actor.id)) {
    throw new AccessDeniedError('NOT_MEMBER', 'Conversation introuvable.', { resource });
  }
}

/** Clé canonique d'une conversation directe : participants triés. */
export function directConversationKey(userIds: readonly string[]): string {
  return [...new Set(userIds)].sort().join(':');
}
