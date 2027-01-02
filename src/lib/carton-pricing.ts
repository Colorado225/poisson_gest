/** Source unique des calculs du nouveau modèle : grammes entiers et FCFA entiers. */
export const MAX_FCFA_AMOUNT = 2_147_483_647; // Colonnes PostgreSQL integer existantes.
export const MAX_CARTON_WEIGHT_GRAMS = 10_000_000;
export const MAX_PRICE_PER_KG_FCFA = 50_000_000;

function positiveInteger(value: number, max: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) {
    throw new Error(`${label} invalide : entier strictement positif, au maximum ${max}.`);
  }
}

function storedAmount(value: bigint): number {
  if (value < 0n || value > BigInt(MAX_FCFA_AMOUNT)) {
    throw new Error('Montant FCFA hors limite de stockage.');
  }
  return Number(value);
}

/** Arrondi au FCFA le plus proche ; une demi-unité positive est arrondie vers le haut. */
export function calculateCartonBasePrice(weightGrams: number, pricePerKgFcfa: number): number {
  positiveInteger(weightGrams, MAX_CARTON_WEIGHT_GRAMS, 'Poids du carton');
  positiveInteger(pricePerKgFcfa, MAX_PRICE_PER_KG_FCFA, 'Tarif/kg');
  return storedAmount((BigInt(weightGrams) * BigInt(pricePerKgFcfa) + 500n) / 1000n);
}

/** Somme des montants DÉJÀ arrondis : aucun second arrondi sur un poids agrégé. */
export function sumCartonAmounts(amounts: readonly number[]): number {
  let total = 0n;
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_FCFA_AMOUNT) {
      throw new Error('Montant de carton invalide.');
    }
    total += BigInt(amount);
  }
  return storedAmount(total);
}

export type KgPricePeriod = {
  productId: string;
  pricePerKgFcfa: number;
  effectiveFrom: string;
  effectiveTo: string | null;
};

/** Sélection partagée pour les aperçus ; le serveur relit les versions à l’encaissement. */
export function selectApplicableKgPrice<T extends KgPricePeriod>(
  versions: readonly T[], productId: string, at: Date = new Date()
): { status: 'AVAILABLE'; version: T } | { status: 'MISSING' | 'AMBIGUOUS' | 'INVALID' } {
  const time = at.getTime();
  if (!Number.isFinite(time)) return { status: 'INVALID' };
  const candidates: T[] = [];
  for (const version of versions) {
    if (version.productId !== productId) continue;
    const start = Date.parse(version.effectiveFrom);
    const end = version.effectiveTo === null ? Infinity : Date.parse(version.effectiveTo);
    if (!Number.isFinite(start) || Number.isNaN(end) || end <= start ||
        !Number.isSafeInteger(version.pricePerKgFcfa) || version.pricePerKgFcfa <= 0 || version.pricePerKgFcfa > MAX_PRICE_PER_KG_FCFA) {
      return { status: 'INVALID' };
    }
    if (start <= time && time < end) candidates.push(version);
  }
  if (candidates.length > 1) return { status: 'AMBIGUOUS' };
  const version = candidates[0];
  return version ? { status: 'AVAILABLE', version } : { status: 'MISSING' };
}
