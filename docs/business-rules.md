# Règles métier impératives

Chaque règle indique **où** elle est appliquée et **quel test** la protège.

| # | Règle | Application | Test |
|---|---|---|---|
| 1 | Aucun poisson découpé : le produit entier a pour unité physique `PIECE` ou `KG` ; `CARTON` n'est jamais une unité de produit, seulement celle des **formats** de vente. Aucun SKU/`CUT`. | `products.stock_unit` (contrainte SQL `products_unit_allowed`), `stockUnitSchema`, catalogue ; `sale_lines`/`stock_balances` par variante. | A1, T1–T11 |
| 2 | Poids stockés en **grammes entiers** ; les prix au kg s'appliquent à `qty/1000`. | `quantityMultiplier`, `computeLineTotal` (`src/lib/money.ts`). | format-money |
| 3 | Montants en **FCFA entiers** ; aucun flottant en base. | `integer` Drizzle, `assertIntegerAmount`, contraintes `CHECK`. | A7, format-money |
| 4 | Le carton vendu est un **format** du produit (variante commerciale), jamais un produit : SKU, libellé et prix **par carton versionnés** ; chaque ligne de vente/stock fige ses instantanés de format/son prix, jamais rétroactifs. Le conditionnement legacy `pcs/carton` ne sert qu'aux boutiques non activées. | `product_packaging_variants` + `product_packaging_price_versions` ; `sale_lines.packaging_*_snapshot` ; activation par boutique (`sites.carton_sales_activated_at`). | A2, Q1–Q9, R1–R9, T |
| 5 | Photo de prix par ligne de vente ; prix fixé par le propriétaire uniquement. | `sale_lines.normal_unit_price` / `final_unit_price` ; `getApplicablePrice` côté serveur. | E1 |
| 6 | Les transferts internes ne sont **jamais** du chiffre d'affaires. | `analytics.service` (CA = `sales.net_total` uniquement). | F1 |
| 7 | KG, PIECE et CARTON ne sont **jamais** mélangés dans un classement ni un total de quantités. | `topByQuantity: { PIECE, KG, CARTON }` (`analytics.service`) ; rapports séparant `soldQty` (physique) et cartons. | F3 |
| 8 | Journal des mouvements **immuable** ; correction = écriture inverse. | Triggers `*_immutable` ; `refundSale`, `resolveAnomaly`. | G2, G3, E4 |
| 9 | Aucun stock négatif. | `applyBalanceDelta`, contraintes `CHECK >= 0`, verrous `FOR UPDATE`. | C3, E1 |
| 10 | Aucun réapprovisionnement sans **approbation propriétaire préalable**. | `decideReplenishment` crée seule le transfert ; `dispatchTransfer` exige `APPROVED`/`PREPARING`. | D1, D2 |
| 11 | Le demandeur ne peut pas approuver sa propre demande. | `decideReplenishment` : `request.proposedBy !== actor.id`. | D1 |
| 12 | Seule la quantité physique constatée entre en stock (arrivage). | `recordSupplierArrival` (modèle format, migration 0021) : `cartonsCounted` → lot `CARTON` + solde du format au central ; écart = anomalie propriétaire. Ancien circuit physique conservé en lecture seule. | C1 |
| 13 | Un écart de point journalier ne modifie **jamais** le stock sans décision. Comptage possible par format (cartons) comme par produit entier. | `recordDailyCount` (champ `packagingVariantId` optionnel) crée une anomalie `PENDING_OWNER` ; `resolveAnomaly` ajuste. | C3, S (comptage par format) |
| 14 | Réception partielle : seule la quantité confirmée entre en stock ; le manquant devient une anomalie. | `receiveTransfer`. | D4 |
| 15 | Une quantité supérieure à l'expédition est refusée. | `receiveTransfer` : `receivedQty <= restant expédié`. | D4 |
| 16 | Quota promotionnel consommé **atomiquement** ; épuisement automatique. Quotas indépendants par unité (`PIECE`/`KG` legacy, `CARTON` par format). | `consumePromotionQuota` (UPDATE conditionnel + `EXHAUSTED`) ; `createCartonSale` consomme le quota `CARTON`. | E3, T (promotion carton) |
| 17 | Idempotence sur les opérations sensibles. | `sales_idempotency_uq`, `idempotency_keys`, retour `duplicate`. | E2, G4 |
| 18 | Toute opération sensible est **transactionnelle**. | `db.transaction` dans chaque service d'écriture. | C, D, E |
| 19 | Notifications et messages n'autorisent **aucune** opération métier. | `notify`/`sendMessage` n'écrivent que des messages ; aucune commande n'en dépend. | A6 |
| 20 | Un vendeur n'accède qu'à sa boutique. | `assertSiteAccess` + filtrage du DAL. | A3, H4 |
| 21 | Aucune donnée de production inventée. | Seed réservé au développement, prix/coûts explicitement fictifs et signalés. | — |
| 22 | Amorçage propriétaire sécurisé (pas de mot de passe universel, pas d'inscription publique). | `provisionOwner` + `db:create-owner`, aucune route publique. | B3, B4 |
| 23 | Une charge récurrente n'est jamais comptée comme payée avant son règlement ; un cycle ne se règle qu'une fois. | `settleRecurringTemplate` / `payRecurringExpense`, statut `PAID` + avancement d'échéance. | I1, I2, I4 |
| 24 | **Le carton physique est l'unité de stock** : chaque carton réel possède sa référence unique, son poids net réel (grammes, pesé à la réception) et son établissement courant. Le produit reste la référence commerciale ; le format nominal n'est qu'un regroupement. | `inventory_cartons` (migration 0022), `carton-stock.service`, `supplier_receipt_cartons`, `stock_transfer_carton_items`. | AD1, AD3 |
| 25 | **Le prix de vente se calcule au kilogramme** : `Prix_carton = Poids_réel × Prix_kg`, tarif versionné par produit et figé sur la ligne (`price_per_kg_fcfa_snapshot`, `total_weight_grams_snapshot`). Le tarif kg prime ; à défaut, l'ancien prix par format s'applique. | `product_kg_price_versions`, `kg-pricing.service`, `createCartonSale` (`computeCartonKgAmount`). | AD4, AD6, AD9 |
| 26 | **Le carton est indivisible** : la quantité vendue est toujours un nombre entier de cartons. Aucune vente au kilogramme, aucun demi-carton, aucune pièce issue d'un carton, aucune conversion automatique carton → poissons. | Schéma `createCartonSale` (entiers, `cartonIds`), garde-fous de `CartonPosView`. | AD5, T |
| 27 | **Le poids réel ne se recalcule jamais** : il est enregistré à la réception fournisseur, conservé à l'identique pendant les transferts, puis restitué tel quel lors d'un retour client. Aucun poids moyen n'est inventé. | `supplier-receipt.service` (`cartonWeightsGrams`), `transfer.service` (cartons en transit), `refundSale`. | AD1, AD3, AD9 |
| 28 | **Cartons et kilogrammes ne se confondent jamais** : le stock expose séparément cartons disponibles, poids disponible, cartons réservés, cartons en transit, cartons vendus et poids vendu. | `stock_balances.*_weight_grams`, `cartonStockSummary`, `analytics.cartonWeight`, export `cartons`. | AD10, AD1 |
| 29 | **Le vocabulaire de réception est « fournisseur »** : l'ERP ne parle plus du port. L'écran entrepôt s'appelle « Arrivages fournisseur » ; les tables sont `supplier_arrivals` / `supplier_arrival_lines` et les types de mouvement `SUPPLIER_ARRIVAL`. | Migration `0023_supplier_arrival_vocabulary` (renommage en place, données conservées) ; commande `RECORD_SUPPLIER_ARRIVAL`, permission `SUPPLIER_ARRIVAL_CREATE`. | C1, AD |

## Règles d'affichage

- Un indicateur non calculable est affiché « Non calculable » (division par zéro
  interdite) : `coverageDays === null`.
- Les montants sont formatés `12 345 FCFA` (espace insécable, sans décimale).
- Les poids sont convertis à l'affichage (`2 500 g` → `2,5 kg`), jamais en base.
