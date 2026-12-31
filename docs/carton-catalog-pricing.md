# Phase 1 — Catalogue des cartons et tarification par format

**Statut :** document **historique de la Phase 1**, livré sur `main` après la Phase 0 (audit : `docs/audits/carton-supplier-migration-audit.md`). Les phases 2 à 8 sont depuis livrées (stock par variante, POS carton, réceptions fournisseur, activation par boutique) : voir `docs/carton-cutover.md` pour l'état courant et `docs/business-rules.md` pour les règles impératives à jour.
**Périmètre Phase 1 :** modèle de données des variantes + prix par carton, services serveur, permissions, snapshot, interface propriétaire, tests.

## Modèle de données

### Migrations (additives, non destructives)
| Migration | Contenu |
|---|---|
| `0004_add_carton_unit.sql` | `ALTER TYPE stock_unit ADD VALUE 'CARTON'` — isolée (PostgreSQL ne permet pas d'utiliser la valeur dans la même transaction) |
| `0005_carton_catalog.sql` | Tables `product_packaging_variants` + `product_packaging_price_versions` ; colonne `organizations.carton_sales_activated_at` (bascule Phase 8, `NULL` par défaut) |
| `0006_price_updated_notification.sql` | Valeur `PRICE_UPDATED` dans l'enum `notification_type` |

### Tables
- **`product_packaging_variants`** : `organization_id`, `product_id`, `sku` (unique par organisation, insensible à la casse), `label`, `net_weight_grams > 0`, `pieces_count` (nul ou > 0), `description`, `is_active`. Index unique `(id, product_id)` pour les FK composites des phases suivantes.
- **`product_packaging_price_versions`** : `packaging_variant_id`, prix entier FCFA `> 0`, `reason`, période `[effective_from, effective_to)`. Index unique partiel : une seule version ouverte par variante.

L'unité canonique historique d'un produit (`products.stock_unit` = `PIECE|KG`, création inchangée) coexiste avec les variantes : les formats de cartons sont des **variantes commerciales**, pas une unité de produit.

## Règles métier implémentées

1. **Plusieurs formats par produit, stocks/prix futurs indépendants** : un tilapia peut avoir un carton 12 kg et un carton 15 kg, chacun avec son prix.
2. **Immutabilité du format** : référence, produit et poids nominal ne se modifient jamais. Seuls le libellé, la description et le nombre indicatif de poissons sont ajustables. Un nouveau format = une nouvelle variante.
3. **Prix par variante, propriétaire seul** : permission `CARTON_PRICE_MANAGE` (OWNER uniquement). Publication transactionnelle : verrouillage de la version ouverte, clôture (`effective_to` = nouvelle date d'effet), création de la nouvelle version, audit `CARTON_PRICE_UPDATED`, notification `PRICE_UPDATED` aux vendeurs. Même prix ou date d'effet antérieure à la version en vigueur → refus sans écriture. Les prix historiques ne changent jamais.
4. **Format inactif** : aucun nouveau prix ne peut être publié sur une variante inactive. Aucune suppression physique (historique préservé).
5. **Snapshot** : les variantes et leurs versions de prix sont exposées selon le rôle — le vendeur ne voit que les formats **actifs**. Correctif de sécurité de l'audit Phase 0 inclus dans cette phase : les coûts d'achat (`unitCostFcfa`) sont **rédigés (0) dans le DTO du vendeur** (lots, allocations de transfert, allocations de vente).

## Services et commandes

- `src/server/services/carton-catalog.service.ts` — `createPackagingVariant`, `updatePackagingVariant`, `togglePackagingVariant` (permission `PACKAGING_MANAGE`).
- `src/server/services/carton-pricing.service.ts` — `updateCartonPrice`, `getApplicableCartonPrice(db, variantId, at)`, `getActiveCartonPrices(actor)`.
- Commandes (dispatch central) : `CREATE_PACKAGING_VARIANT`, `UPDATE_PACKAGING_VARIANT`, `TOGGLE_PACKAGING_VARIANT`, `UPDATE_CARTON_PRICE`, exposées dans le store client (`createPackagingVariant`, `togglePackagingVariant`, `updateCartonPrice`).
- Interface : section « Formats de cartons & prix par carton » dans la vue **Tarifs** du propriétaire (`OwnerCatalogAndPrices.tsx`) : création de format (produit, SKU, libellé, poids net en kg converti en grammes entiers), publication de prix par format, activation/désactivation.

## Tests

- `tests/q-carton-catalog.test.ts` (Q1–Q9) : création 12 kg/15 kg, coexistence, SKU dupliqué refusé, validations, RBAC (vendeur/central refusés), immutabilité poids/référence, toggle + audit, snapshot vendeur (inactifs masqués, coûts rédigés).
- `tests/r-carton-pricing.test.ts` (R1–R9) : publication, indépendance des prix, clôture/historique des versions, refus 0/négatif/fractionnaire, RBAC tarifs, même prix refusé, format inactif, rétroactivité refusée, prix actifs + audit + notification.

**Résultats Phase 1 :** `tsc` vert · tests ciblés 18/18 · suite complète **128/128** (baseline 110 + 18 nouveaux) · build vert.

## Hors périmètre Phase 1 (livré ensuite)

- Phase 2 : `packaging_variant_id` sur soldes/lots/mouvements, index partiels, stock d'ouverture, transferts par variante. **Livré.**
- Phase 3 : POS carton + `createCartonSale`, rejet `KG/PIECE` après activation. **Livré.**
- Phase 8 : activation (`carton_sales_activated_at`) après comptage physique et validation des stocks initiaux. **Livré** (activation par boutique ; voir `docs/carton-cutover.md`).
