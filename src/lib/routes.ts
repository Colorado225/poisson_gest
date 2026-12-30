import type { Role } from './erp/types';

/** Espace de travail d'accueil par rôle (routing partagé serveur/client). */
export function homeForRole(role: Role): string {
  if (role === 'OWNER') return '/proprietaire/dashboard';
  if (role === 'CENTRAL_MANAGER') return '/entrepot/dashboard';
  return '/boutique/vente';
}
