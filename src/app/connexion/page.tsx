import React from 'react';
import type { Metadata } from 'next';
import { LoginView, type DemoAccount } from '@/components/auth/LoginView';
import { redirectIfAuthenticated } from '@/server/auth/guards';
import { isDemoMode } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { sites, users } from '@/server/db/schema';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Connexion — PoissonneriePro CI',
};

/** Comptes de démonstration exposés uniquement sur le moteur embarqué local. */
async function listDemoAccounts(): Promise<DemoAccount[]> {
  if (!isDemoMode()) return [];
  const db = await getDb();
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
      siteName: sites.name,
    })
    .from(users)
    .leftJoin(sites, eq(sites.id, users.assignedSiteId))
    .where(and(eq(users.isActive, true)))
    .orderBy(users.role, users.name);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    role: row.role,
    siteName: row.siteName ?? 'Direction générale',
  }));
}

export default async function LoginPage() {
  await redirectIfAuthenticated();
  let demoAccounts: DemoAccount[] = [];
  try {
    demoAccounts = await listDemoAccounts();
  } catch (error) {
    // Une base non initialisée ne doit pas empêcher l'affichage du formulaire :
    // l'utilisateur peut se connecter dès que l'administrateur a migré la base.
    console.warn('[connexion] comptes de démonstration indisponibles :', (error as Error).message);
    demoAccounts = [];
  }
  return <LoginView demoAccounts={demoAccounts} />;
}
