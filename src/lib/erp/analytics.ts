import { computeCoverageDays as coverageFromDaily, computeSellThroughRate as sellThroughRaw } from '../money';

/**
 * Indicateurs d'analyse côté interface.
 *
 * Les formules font autorité côté serveur (`analytics.service`) : ces wrappers
 * ne servent qu'à l'affichage et conservent les signatures historiques de l'UI.
 * Aucun classement ne mélange KG et PIECE : l'appelant filtre par unité.
 */
export function computeSellThroughRate(netSoldQty: number, currentAvailableQty: number): number {
  return sellThroughRaw(netSoldQty, netSoldQty + currentAvailableQty) ?? 0;
}

export function computeCoverageDays(availableQty: number, soldQtyOverDays: number, days = 7): number | null {
  if (days <= 0) return null;
  return coverageFromDaily(availableQty, soldQtyOverDays / days);
}
