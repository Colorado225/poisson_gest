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
