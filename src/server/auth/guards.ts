import 'server-only';
import { redirect } from 'next/navigation';
import { homeForRole } from '@/lib/routes';
import type { Role } from '@/lib/erp/types';
import { getActor } from './session';
import type { Actor } from '../policies/permissions';
import { AccessDeniedError, assertValidActor } from '../policies/access';
import { recordSecurityEvent } from '../security/security-log.service';

/**
 * Protection de page côté serveur : session valide, compte actif, affectation
 * cohérente (rôle ↔ type d'établissement), rôle autorisé.
 * Un utilisateur connecté qui tente d'accéder à un espace interdit est redirigé
 * vers son espace légitime — jamais vers une page blanche, jamais avec un
 * message révélant l'existence d'une ressource.
 */
export async function requirePageActor(allowed?: Role[]): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect('/connexion');

  try {
    assertValidActor(actor);
  } catch (error) {
    // Affectation incohérente : la session a déjà été invalidée par
    // `resolveActor` mais on journalise aussi la tentative de page.
    await recordSecurityEvent({
      actor,
      type: 'INVALID_ASSIGNMENT',
      resourceType: 'page',
      detail: (error as Error).message,
      metadata: { reason: 'INVALID_ASSIGNMENT', role: actor.role, attemptedSiteId: actor.siteId ?? undefined },
    });
    redirect('/connexion');
  }

  if (allowed && !allowed.includes(actor.role)) {
    await recordSecurityEvent({
      actor,
      type: 'ACCESS_DENIED',
      resourceType: 'page',
      detail: `Accès refusé à un espace réservé (${allowed.join('/')}).`,
      metadata: { reason: 'ROLE_FORBIDDEN', role: actor.role },
    });
    redirect(homeForRole(actor.role));
  }
  return actor;
}

export async function redirectIfAuthenticated(): Promise<void> {
  const actor = await getActor();
  if (!actor) return;
  try {
    assertValidActor(actor);
  } catch (error) {
    if (error instanceof AccessDeniedError) redirect('/connexion');
    throw error;
  }
  redirect(homeForRole(actor.role));
}
