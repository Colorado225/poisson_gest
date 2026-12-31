import type { DiscountType, StockUnit } from './erp/types';

/**
 * Règles monétaires.
 * - FCFA : entiers, jamais de flottants stockés.
 * - Poids : grammes entiers.
 * - Les prix au kilogramme s'appliquent à la quantité convertie en kg.
 */

export function assertIntegerAmount(value: number, label = 'Montant'): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} invalide : un entier positif en FCFA est requis.`);
  }
}

/** Multiplicateur de facturation : pièces = 1, grammes = kg. */
export function quantityMultiplier(qty: number, unit: StockUnit): number {
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error('Quantité invalide : entier strictement positif requis.');
  }
  return unit === 'KG' ? qty / 1000 : qty;
}

/** Montant d'une ligne, arrondi au FCFA. */
export function computeLineTotal(qty: number, unit: StockUnit, unitPrice: number): number {
  return Math.round(quantityMultiplier(qty, unit) * unitPrice);
}

/** Remise unitaire calculée par le moteur de promotions (jamais par le vendeur). */
export function computeDiscountPerUnit(
  normalUnitPrice: number,
  discountType: DiscountType,
  discountValue: number
): number {
  if (discountValue <= 0) return 0;
  const raw =
    discountType === 'PERCENTAGE'
      ? Math.round((normalUnitPrice * Math.min(discountValue, 99)) / 100)
      : discountValue;
  return Math.max(0, Math.min(raw, normalUnitPrice));
}

export type LineAmounts = {
  normalUnitPrice: number;
  discountPerUnit: number;
  finalUnitPrice: number;
  lineTotalNormal: number;
  lineDiscountTotal: number;
  lineTotal: number;
};

export function computeLineAmounts(input: {
  qty: number;
  unit: StockUnit;
  normalUnitPrice: number;
  discountPerUnit: number;
}): LineAmounts {
  const multiplier = quantityMultiplier(input.qty, input.unit);
  const discountPerUnit = Math.max(0, Math.min(input.discountPerUnit, input.normalUnitPrice));
  const finalUnitPrice = input.normalUnitPrice - discountPerUnit;
  const lineTotalNormal = Math.round(multiplier * input.normalUnitPrice);
  const lineDiscountTotal = Math.round(multiplier * discountPerUnit);
  return {
    normalUnitPrice: input.normalUnitPrice,
    discountPerUnit,
    finalUnitPrice,
    lineTotalNormal,
    lineDiscountTotal,
    lineTotal: lineTotalNormal - lineDiscountTotal,
  };
}

/** Coût des marchandises vendues à partir des lots réellement consommés. */
export function computeCogs(
  allocations: { qty: number; unitCost: number }[],
  unit: StockUnit
): number {
  return allocations.reduce(
    (total, allocation) => total + Math.round(quantityMultiplier(allocation.qty, unit) * allocation.unitCost),
    0
  );
}

/** Taux d'écoulement en pourcentage, ou null si le dénominateur est nul. */
export function computeSellThroughRate(soldQty: number, availableQty: number): number | null {
  if (availableQty <= 0) return null;
  return Number(((soldQty / availableQty) * 100).toFixed(1));
}

/** Couverture de stock en jours, ou null si la vente moyenne est nulle. */
export function computeCoverageDays(stockQty: number, averageDailySales: number): number | null {
  if (averageDailySales <= 0) return null;
  return Number((stockQty / averageDailySales).toFixed(1));
}

/* ─────────────────────────────────────────────────────────────────────────────
   Double tarification : choix de l'unité de vente par ligne (PIECE | KG).
   Ce module est l'unique référence de calcul (POS, promotions, serveur,
   tickets, rapports). Les poids persistés sont des grammes entiers ; les
   montants sont des FCFA entiers. Aucun flottant n'est stocké.
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Convertit une saisie de poids (virgule française ou point décimal,
 * ex. « 1,25 », « 3.125 », 0.5) en grammes entiers.
 * Précision limitée à 3 décimales (le gramme) : au-delà, la saisie est
 * refusée plutôt qu'arrondie silencieusement.
 */
export function parseWeightKgToGrams(input: string | number): number {
  const raw = typeof input === 'number' ? String(input) : input.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(raw)) {
    throw new Error(
      'Poids invalide : nombre positif avec au plus 3 décimales (ex. 1,25 kg ou 3.125 kg).'
    );
  }
  const [whole, fraction = ''] = raw.split('.');
  const grams =
    Number(whole ?? '0') * 1000 + Number((fraction + '000').slice(0, 3) || '0');
  if (!Number.isInteger(grams) || grams <= 0) {
    throw new Error('Poids invalide : quantité strictement positive requise.');
  }
  return grams;
}

/** Valide une quantité de ligne selon son unité de vente. Retourne la quantité normalisée. */
export function validateSaleQty(qty: number, unit: StockUnit): number {
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error(
      unit === 'PIECE'
        ? 'Quantité invalide : nombre entier de poissons strictement positif requis.'
        : 'Quantité invalide : poids en grammes entiers strictement positif requis.'
    );
  }
  return qty;
}

/** Total d'une ligne à la pièce : nombre entier de poissons × prix unitaire. */
export function computePieceLineTotal(pieces: number, unitPriceFcfa: number): number {
  validateSaleQty(pieces, 'PIECE');
  if (!Number.isInteger(unitPriceFcfa) || unitPriceFcfa <= 0) {
    throw new Error('Prix invalide : entier strictement positif en FCFA requis.');
  }
  return pieces * unitPriceFcfa;
}

/** Total d'une ligne au kilo : arrondi(grammes × prix/kg / 1000). */
export function computeKgLineTotal(grams: number, pricePerKgFcfa: number): number {
  validateSaleQty(grams, 'KG');
  if (!Number.isInteger(pricePerKgFcfa) || pricePerKgFcfa <= 0) {
    throw new Error('Prix invalide : entier strictement positif en FCFA requis.');
  }
  return Math.round((grams * pricePerKgFcfa) / 1000);
}

/** Total d'une ligne selon son unité de vente (délègue aux formules ci-dessus). */
export function computeSaleLineTotal(qty: number, unit: StockUnit, unitPriceFcfa: number): number {
  return unit === 'KG'
    ? computeKgLineTotal(qty, unitPriceFcfa)
    : computePieceLineTotal(qty, unitPriceFcfa);
}

/**
 * Conversion d'une quantité vendue vers l'unité de STOCK physique du produit.
 *
 * Le stock reste canonique dans `stockUnit` (pièces comptées ou grammes
 * pesés à la réception) : il n'existe jamais deux stocks parallèles. Le
 * rapprochement cross-unit utilise le poids de référence mesuré du produit
 * (grammes/pièce, configuré par le propriétaire à partir des pesées réelles) :
 * - vente KG sur stock PIÈCE : ceil(grammes / poidsRéférence) poissons
 *   physiquement retirés (jamais de fraction de poisson, jamais de
 *   sous-décrémentation qui autoriserait une double vente) ;
 * - vente PIÈCE sur stock KG : pièces × poidsRéférence grammes.
 * Sans poids de référence configuré, la conversion est IMPOSSIBLE et la
 * vente est refusée : aucune conversion inventée (1 pièce ≠ 1 kg).
 */
export function convertSaleQtyToStockQty(input: {
  qty: number;
  saleUnit: StockUnit;
  stockUnit: StockUnit;
  referenceWeightGramsPerPiece: number;
}): number {
  validateSaleQty(input.qty, input.saleUnit);
  if (input.saleUnit === input.stockUnit) return input.qty;

  const ref = input.referenceWeightGramsPerPiece;
  if (!Number.isInteger(ref) || ref <= 0) {
    throw new Error(
      'Conversion pièce/kg impossible : poids de référence du produit non configuré (mesure physique requise).'
    );
  }
  if (input.saleUnit === 'KG') {
    // Stock compté en pièces, vente pesée en grammes → poissons entiers retirés.
    return Math.ceil(input.qty / ref);
  }
  // Vente à la pièce sur stock pesé en grammes.
  return input.qty * ref;
}

/**
 * Quantité maximale vendable dans une unité de vente donnée, à partir du
 * disponible physique (unité de stock). 0 si la conversion est impossible
 * (poids de référence absent) — le vendeur ne peut donc pas vendre au-delà
 * du physique, dans aucun des deux modes.
 */
export function maxSaleQtyFromStock(input: {
  availableStockQty: number;
  saleUnit: StockUnit;
  stockUnit: StockUnit;
  referenceWeightGramsPerPiece: number;
}): number {
  const available = Math.max(0, Math.floor(input.availableStockQty));
  if (input.saleUnit === input.stockUnit) return available;
  const ref = input.referenceWeightGramsPerPiece;
  if (!Number.isInteger(ref) || ref <= 0) return 0;
  if (input.saleUnit === 'KG') return available * ref; // grammes vendables
  return Math.floor(available / ref); // pièces entières vendables
}

/* ─────────────────────────────────────────────────────────────────────────────
   Carton physique × prix au kilogramme (refonte cartons/kg).

   Règle unique : `Prix_carton = Poids_réel × Prix_kg`. Le carton reste
   l'unité commerciale indivisible (quantité entière) ; le poids réel sert la
   valorisation et les statistiques pondérales. Poids en grammes entiers,
   montants en FCFA entiers.
   ───────────────────────────────────────────────────────────────────────────── */

/** Valide un poids de carton physique (grammes entiers strictement positifs). */
export function assertCartonWeightGrams(grams: number, label = 'Poids du carton'): number {
  if (!Number.isInteger(grams) || grams <= 0) {
    throw new Error(`${label} invalide : un poids en grammes entiers strictement positif est requis.`);
  }
  if (grams > 10_000_000) {
    throw new Error(`${label} invalide : poids supérieur au maximum admis (10 000 kg).`);
  }
  return grams;
}

/**
 * Montant d'un carton physique : arrondi(grammes × prix/kg / 1000).
 * Exemple : 15 000 g × 2 000 FCFA/kg = 30 000 FCFA ; 17 500 g × 2 000 = 35 000.
 */
export function computeCartonKgAmount(weightGrams: number, pricePerKgFcfa: number): number {
  assertCartonWeightGrams(weightGrams);
  if (!Number.isInteger(pricePerKgFcfa) || pricePerKgFcfa <= 0) {
    throw new Error('Tarif kg invalide : entier strictement positif en FCFA requis.');
  }
  return Math.round((weightGrams * pricePerKgFcfa) / 1000);
}

/** Somme de poids réels (grammes entiers) — jamais un nombre moyen inventé. */
export function sumWeightGrams(weights: number[]): number {
  return weights.reduce((total, grams) => total + assertCartonWeightGrams(grams), 0);
}

/** Affichage kilogrammes à partir de grammes, sans perte : 17500 → « 17,5 ». */
export function formatGramsAsKg(grams: number): string {
  const kg = grams / 1000;
  return Number.isInteger(kg) ? String(kg) : kg.toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
}
