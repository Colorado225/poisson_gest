/**
 * Espace boutique (vendeur) — refonte « lagune & sable ».
 *
 * Chaque écran vit désormais dans son propre module ; ce fichier ne sert
 * plus qu’à ré-exporter les vues historiques consommées par `ViewHost`.
 * Les primitives partagées sont dans `boutique-ui.tsx` (tokens `shop-*`).
 */
export { SellerPosView } from './SellerPosView';
export { SellerCashView } from './SellerCashView';
export { SellerStockView } from './SellerStockView';
export { SellerTransfersView } from './SellerTransfersView';
export { SellerSignalsView } from './SellerSignalsView';
