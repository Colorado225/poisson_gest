import React from 'react';
import type { Metadata } from 'next';
import { eq } from 'drizzle-orm';
import { requirePageActor } from '@/server/auth/guards';
import { getDb } from '@/server/db/client';
import { userSessions } from '@/server/db/schema';
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm';
import { formatDateTime, formatRoleLabel } from '@/lib/erp/format';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Mon compte — PoissonneriePro CI' };

/** Espace compte commun aux trois rôles : identité, sessions, mot de passe. */
export default async function AccountPage() {
  const actor = await requirePageActor();
  const db = await getDb();
  const sessions = await db.select().from(userSessions).where(eq(userSessions.userId, actor.id));
  const active = sessions.filter((session) => session.revokedAt === null && session.expiresAt > new Date());
  const lastLogin = sessions
    .map((session) => session.createdAt)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  return (
    <div className="space-y-6 max-w-3xl">
      <header className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          Mon compte
        </h1>
        <p className="text-xs text-[var(--text-muted)]">
          Identité, sessions actives et sécurité du mot de passe.
        </p>
      </header>

      <div className="erp-card p-5 space-y-3">
        <h2 className="text-base font-bold text-[var(--text-primary)]">Identité</h2>
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-4 py-2 border-b border-[var(--border-subtle)]">
            <dt className="text-[var(--text-muted)]">Nom</dt>
            <dd className="font-semibold text-[var(--text-primary)]">{actor.name}</dd>
          </div>
          <div className="flex justify-between gap-4 py-2 border-b border-[var(--border-subtle)]">
            <dt className="text-[var(--text-muted)]">Adresse email</dt>
            <dd className="font-semibold text-[var(--text-primary)] break-all">{actor.email}</dd>
          </div>
          <div className="flex justify-between gap-4 py-2 border-b border-[var(--border-subtle)]">
            <dt className="text-[var(--text-muted)]">Rôle</dt>
            <dd className="font-semibold text-[var(--text-primary)]">{formatRoleLabel(actor.role)}</dd>
          </div>
          <div className="flex justify-between gap-4 py-2">
            <dt className="text-[var(--text-muted)]">Établissement</dt>
            <dd className="font-semibold text-[var(--text-primary)]">
              {actor.siteCode ?? 'Direction générale (tous les établissements)'}
            </dd>
          </div>
        </dl>
      </div>

      <div className="erp-card p-5 space-y-3">
        <h2 className="text-base font-bold text-[var(--text-primary)]">Sessions</h2>
        <p className="text-xs text-[var(--text-muted)]">
          {active.length} session(s) active(s) — expiration automatique après 12 heures.
          {lastLogin ? ` Dernière ouverture : ${formatDateTime(lastLogin.toISOString())}.` : ''}
        </p>
        <ul className="text-xs text-[var(--text-secondary)] space-y-1 list-disc pl-5">
          <li>Un cookie httpOnly porte un jeton opaque, haché en base.</li>
          <li>La désactivation du compte ou un changement de mot de passe ferme toutes les sessions.</li>
          <li>Les actions sensibles sont tracées dans le journal d’audit.</li>
        </ul>
      </div>

      <div className="erp-card p-5">
        <ChangePasswordForm />
      </div>
    </div>
  );
}
