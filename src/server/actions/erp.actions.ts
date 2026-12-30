'use server';

import { revalidatePath } from 'next/cache';
import type { ErpDatabaseState } from '@/lib/erp/types';
import { getActor, requireActor } from '../auth/session';
import { buildSnapshot } from '../dal/snapshot';
import type { Actor } from '../policies/permissions';
import { runCommand, type CommandData } from '../services/commands';
import { recordAudit } from '../services/audit.service';
import { toUserMessage } from '../services/result';

export type CommandResponse =
  | { ok: true; state: ErpDatabaseState; data: CommandData }
  | { ok: false; error: string };

export type SnapshotResponse = { ok: true; state: ErpDatabaseState; actor: Actor } | { ok: false; error: string };

/**
 * Exécution d'une mutation métier depuis l'interface.
 *
 * L'autorisation est appliquée côté serveur : la commande est validée puis
 * exécutée par le service concerné, avec le rôle et l'établissement réellement
 * lus en base (jamais fournis par le client). Le client reçoit ensuite un
 * instantané filtré selon son périmètre.
 */
export async function executeCommand(raw: unknown): Promise<CommandResponse> {
  let actor: Actor;
  try {
    actor = await requireActor();
  } catch {
    return { ok: false, error: 'Votre session a expiré. Reconnectez-vous.' };
  }

  const type =
    raw && typeof raw === 'object' && 'type' in raw ? String((raw as { type: unknown }).type) : 'INCONNUE';

  try {
    const result = await runCommand(actor, raw);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    const state = await buildSnapshot(actor);
    revalidatePath('/', 'layout');
    return { ok: true, state, data: result.data };
  } catch (error) {
    // Journalisation technique sans exposer de détail sensible au client.
    try {
      await recordAudit({
        actor,
        action: 'COMMAND_FAILED',
        entityType: 'command',
        entityId: type,
        summary: `Échec de la commande ${type} : ${error instanceof Error ? error.message : 'erreur inconnue'}`,
        siteId: actor.siteId,
      });
    } catch {
      // Une erreur d'audit ne doit pas masquer l'erreur métier.
    }
    return { ok: false, error: toUserMessage(error) };
  }
}

/** Instantané initial (rendu serveur) ou rafraîchissement demandé par le client. */
export async function fetchSnapshot(): Promise<SnapshotResponse> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: 'Authentification requise.' };
  try {
    const state = await buildSnapshot(actor);
    return { ok: true, state, actor };
  } catch (error) {
    return { ok: false, error: toUserMessage(error) };
  }
}
