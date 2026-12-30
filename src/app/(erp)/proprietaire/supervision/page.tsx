import React from 'react';
import type { Metadata } from 'next';
import { Activity, AlertTriangle, Database, ShieldCheck } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getSystemHealth, healthMetrics } from '@/server/services/monitoring.service';
import { formatDateTime } from '@/lib/erp/format';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Supervision — PoissonneriePro CI' };

const TONE_CLASS: Record<'ok' | 'warn' | 'danger', string> = {
  ok: 'text-teal-700 dark:text-teal-300',
  warn: 'text-amber-700 dark:text-amber-300',
  danger: 'text-rose-700 dark:text-rose-300',
};

/** Console d'exploitation : santé technique et incidents réels, sans donnée simulée. */
export default async function MonitoringPage() {
  const actor = await requirePageActor(['OWNER']);
  const result = await getSystemHealth(actor, { windowHours: 24, incidentLimit: 25 });

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">Supervision</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Santé de la base, sessions, échecs de commandes et connexions refusées sur les dernières 24 h.
        </p>
      </header>

      {!result.ok ? (
        <div className="erp-card p-5 text-sm text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          {result.error}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {healthMetrics(result.data).map((metric) => (
              <div key={metric.label} className="erp-card p-4 space-y-1">
                <div className="text-[11px] uppercase tracking-wide text-[var(--text-muted)]">{metric.label}</div>
                <div className={`font-mono-num text-lg font-bold ${TONE_CLASS[metric.tone]}`}>{metric.value}</div>
              </div>
            ))}
          </div>

          <div className="erp-card overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Activity className="w-4 h-4" />
                Incidents récents
              </h2>
              <span className="text-[11px] text-[var(--text-muted)] font-mono-num">
                {result.data.incidents.length} entrée(s) · relevé {formatDateTime(result.data.generatedAt)}
              </span>
            </div>

            {result.data.incidents.length === 0 ? (
              <div className="p-6 text-xs text-[var(--text-muted)] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4" />
                Aucun incident enregistré : commandes et connexions nominales.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {result.data.incidents.map((incident) => (
                  <div key={incident.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4 text-xs">
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)] shrink-0">
                      {formatDateTime(incident.createdAt)}
                    </span>
                    <span
                      className={`font-semibold shrink-0 ${
                        incident.action === 'COMMAND_FAILED' ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {incident.action === 'COMMAND_FAILED' ? 'Commande en échec' : 'Connexion refusée'}
                    </span>
                    <span className="text-[var(--text-primary)]">
                      {incident.summary} <span className="text-[var(--text-muted)]">— {incident.actorName}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="erp-card p-5 space-y-2 text-xs text-[var(--text-muted)]">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <Database className="w-4 h-4" />
              Source des indicateurs
            </div>
            <p>
              Journal d’audit (commandes en échec, connexions refusées), sessions serveur actives,
              comptes actifs et limitation de débit. Latence mesurée par une requête réelle
              (<span className="font-mono-num">{result.data.databaseLatencyMs} ms</span>), moteur{' '}
              <span className="font-mono-num">{result.data.driver}</span>.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
