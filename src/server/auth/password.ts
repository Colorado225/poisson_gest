import 'server-only';
import bcrypt from 'bcryptjs';

/**
 * Hachage des mots de passe : bcryptjs (algorithme bcrypt, bibliothèque
 * maintenue). Aucune primitive cryptographique n'est implémentée à la main.
 */
const COST = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (!hash) return false;
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

export function assertPasswordStrength(password: string): void {
  if (password.length < 10) {
    throw new Error('Le mot de passe doit contenir au moins 10 caractères.');
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('Le mot de passe doit contenir au moins une lettre et un chiffre.');
  }
}
