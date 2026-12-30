import { redirect } from 'next/navigation';
import { getActor } from '@/server/auth/session';
import { homeForRole } from '@/lib/routes';

export const dynamic = 'force-dynamic';

/** Point d'entrée : chaque rôle est routé vers son espace de travail. */
export default async function RootPage() {
  const actor = await getActor();
  redirect(actor ? homeForRole(actor.role) : '/connexion');
}
