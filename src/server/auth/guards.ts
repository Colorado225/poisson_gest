import 'server-only';
import { redirect } from 'next/navigation';
import { homeForRole } from '@/lib/routes';
import type { Role } from '@/lib/erp/types';
import { getActor } from './session';
import type { Actor } from '../policies/permissions';


/**
 * Protection de page côté serveur : session valide, compte actif, rôle autorisé.
 * Un utilisateur connecté qui tente d'accéder à un espace interdit est redirigé
 * vers son espace légitime — jamais vers une page blanche.
 */
export async function requirePageActor(allowed?: Role[]): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect('/connexion');
  if (allowed && !allowed.includes(actor.role)) {
    redirect(homeForRole(actor.role));
  }
  return actor;
}

export async function redirectIfAuthenticated(): Promise<void> {
  const actor = await getActor();
  if (actor) redirect(homeForRole(actor.role));
}
