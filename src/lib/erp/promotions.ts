import type { ErpDatabaseState, Promotion, StockUnit } from './types';

/**
 * Projection d'affichage du moteur de promotions.
 *
 * Ce calcul sert UNIQUEMENT à prévisualiser un prix dans l'interface. Toute
 * vente est recalculée et revalidée côté serveur (quota consommé atomiquement,
 * prix centralisé) : le client ne fait jamais autorité sur un prix.
 */
export function findApplicablePromotion(
  state: ErpDatabaseState,
  siteId: string,
  productId: string,
  normalUnitPriceFcfa: number,
  /** Unité de la ligne de vente : seul un quota de cette unité finance la remise. */
  unit?: StockUnit
): {
  promotion: Promotion;
  allocationIndex: number;
  discountPerUnitFcfa: number;
  finalUnitPriceFcfa: number;
  remainingQuota: number;
} | null {
  const now = Date.now();
  const product = state.products.find((item) => item.id === productId);
  if (!product) return null;

  for (const promotion of state.promotions) {
    if (promotion.status !== 'ACTIVE') continue;
    if (!promotion.targetSiteIds.includes(siteId)) continue;
    if (new Date(promotion.startsAt).getTime() > now) continue;
    if (promotion.endsAt && new Date(promotion.endsAt).getTime() < now) continue;

    const matchesProduct =
      (promotion.targetScope === 'PRODUCTS' && promotion.targetProductIds.includes(productId)) ||
      (promotion.targetScope === 'CATEGORY' && promotion.targetCategoryId === product.categoryId);
    if (!matchesProduct) continue;

    const saleUnit = unit ?? product.stockUnit;
    const allocationIndex = promotion.allocations.findIndex(
      (allocation) =>
        allocation.productId === productId &&
        allocation.siteId === siteId &&
        allocation.unit === saleUnit &&
        allocation.remainingQuota > 0
    );
    if (allocationIndex === -1) continue;

    const allocation = promotion.allocations[allocationIndex];
    if (!allocation) continue;

    const discountPerUnitFcfa =
      promotion.discountType === 'PERCENTAGE'
        ? Math.round((normalUnitPriceFcfa * promotion.discountValue) / 100)
        : Math.min(promotion.discountValue, normalUnitPriceFcfa);
    const finalUnitPriceFcfa = Math.max(0, normalUnitPriceFcfa - discountPerUnitFcfa);

    return {
      promotion,
      allocationIndex,
      discountPerUnitFcfa,
      finalUnitPriceFcfa,
      remainingQuota: allocation.remainingQuota,
    };
  }
  return null;
}
