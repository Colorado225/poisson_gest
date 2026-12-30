import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getAuthSecret } from '../auth/session';

/**
 * Lien de ticket partageable, signé et expirant.
 *
 * Le jeton lie la vente à une échéance : `HMAC-SHA256(secret, saleId.exp)`.
 * Il ne donne accès qu'à **ce** ticket, en lecture, et seulement jusqu'à
 * l'expiration — aucun autre droit n'est accordé (pas de session, pas d'action).
 */
export const SHARE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours

function sign(saleId: string, expiresAt: number): string {
  return createHmac('sha256', getAuthSecret()).update(`${saleId}.${expiresAt}`).digest('base64url');
}

export function createShareToken(saleId: string, ttlMs = SHARE_TOKEN_TTL_MS): string {
  const expiresAt = Date.now() + ttlMs;
  return `${expiresAt}.${sign(saleId, expiresAt)}`;
}

/** Vérifie signature ET échéance. Toute anomalie renvoie `false`. */
export function verifyShareToken(saleId: string, token: string | null | undefined): boolean {
  if (!token) return false;
  const [rawExpiry, signature] = token.split('.');
  if (!rawExpiry || !signature) return false;
  const expiresAt = Number(rawExpiry);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;

  const expected = sign(saleId, expiresAt);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length) return false;
  return timingSafeEqual(given, wanted);
}

export function buildSharePath(saleId: string, ttlMs?: number): string {
  return `/tickets/${saleId}?share=${encodeURIComponent(createShareToken(saleId, ttlMs))}`;
}
