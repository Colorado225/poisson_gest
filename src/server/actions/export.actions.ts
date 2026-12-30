'use server';

import { requireActor } from '@/server/auth/session';
import { exportPage, type ExportPage } from '@/server/services/export.service';

export type ExportPageResponse = { ok: true; page: ExportPage } | { ok: false; error: string };

/**
 * Récupère une page d'export. Le client enchaîne les pages : aucune requête
 * ne charge plus de `pageSize` lignes, même sur des volumes importants.
 */
export async function fetchExportPage(input: {
  dataset: string;
  page: number;
  pageSize?: number;
}): Promise<ExportPageResponse> {
  let actor;
  try {
    actor = await requireActor();
  } catch {
    return { ok: false, error: 'Votre session a expiré. Reconnectez-vous.' };
  }
  const result = await exportPage(actor, input);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, page: result.data };
}
