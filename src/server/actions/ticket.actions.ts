'use server';

import { requireActor } from '@/server/auth/session';
import { getSaleTicket } from '@/server/services/ticket.service';
import { buildSharePath } from '@/server/tickets/share';

export type ShareLinkResponse = { ok: true; path: string } | { ok: false; error: string };

/**
 * Crée un lien signé (7 jours) vers un ticket.
 * L'autorisation reprend celle de la lecture : un vendeur ne peut partager que
 * les ventes de sa boutique, le propriétaire toutes.
 */
export async function createTicketShareLink(saleId: string): Promise<ShareLinkResponse> {
  let actor;
  try {
    actor = await requireActor();
  } catch {
    return { ok: false, error: 'Votre session a expiré. Reconnectez-vous.' };
  }
  const ticket = await getSaleTicket(actor, saleId);
  if (!ticket.ok) return { ok: false, error: ticket.error };
  return { ok: true, path: buildSharePath(saleId) };
}
