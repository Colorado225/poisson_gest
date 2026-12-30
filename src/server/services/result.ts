/** Résultat typé, jamais d'exception non contrôlée remontée au client. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail(error: string): Result<never> {
  return { ok: false, error };
}

export class RateLimitError extends Error {
  readonly code = 'RATE_LIMITED';
}

/** Convertit une valeur inconnue en message utilisateur sûr. */
export function toUserMessage(error: unknown): string {
  if (error instanceof Error) {
    // Aucun secret, aucune stack : uniquement le message métier contrôlé.
    return error.message;
  }
  return 'Une erreur inattendue est survenue.';
}
