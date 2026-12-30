# Règles métier impératives

Chaque règle indique **où** elle est appliquée et **quel test** la protège.

| # | Règle | Application | Test |
|---|---|---|---|
| 1 | Aucun poisson découpé : unités `PIECE` et `KG` seulement, aucun SKU/`CUT`. | `products.stock_unit` (contrainte SQL `products_unit_allowed`), `stockUnitSchema`, catalogue. | A1 |
| 2 | Poids stockés en **grammes entiers** ; les prix au kg s'appliquent à `qty/1000`. | `quantityMultiplier`, `computeLineTotal` (`src/lib/money.ts`). | format-money |
| 3 | Montants en **FCFA entiers** ; aucun flottant en base. | `integer` Drizzle, `assertIntegerAmount`, contraintes `CHECK`. | A7, format-money |
| 4 | Le carton n'est pas un produit : conditionnement **versionné**, jamais rétroactif. | `product_packaging_versions` + `getApplicablePackaging(at)` ; la ligne d'arrivage fige `pieces_per_carton_snapshot`. | A2, C1 |
| 5 | Photo de prix par ligne de vente ; prix fixé par le propriétaire uniquement. | `sale_lines.normal_unit_price` / `final_unit_price` ; `getApplicablePrice` côté serveur. | E1 |
| 6 | Les transferts internes ne sont **jamais** du chiffre d'affaires. | `analytics.service` (CA = `sales.net_total` uniquement). | F1 |
| 7 | KG et PIECE ne sont **jamais** mélangés dans un classement. | `topByQuantity: { PIECE, KG }`, `sellThroughByProduct[].unit`. | F3 |
| 8 | Journal des mouvements **immuable** ; correction = écriture inverse. | Triggers `*_immutable` ; `refundSale`, `resolveAnomaly`. | G2, G3, E4 |
| 9 | Aucun stock négatif. | `applyBalanceDelta`, contraintes `CHECK >= 0`, verrous `FOR UPDATE`. | C3, E1 |
| 10 | Aucun réapprovisionnement sans **approbation propriétaire préalable**. | `decideReplenishment` crée seule le transfert ; `dispatchTransfer` exige `APPROVED`/`PREPARING`. | D1, D2 |
| 11 | Le demandeur ne peut pas approuver sa propre demande. | `decideReplenishment` : `request.proposedBy !== actor.id`. | D1 |
| 12 | Seule la quantité physique constatée entre en stock (arrivage). | `recordPortReceipt` : `actualQty` → lot + solde ; écart conservé. | C1 |
| 13 | Un écart de point journalier ne modifie **jamais** le stock sans décision. | `recordDailyCount` crée une anomalie `PENDING_OWNER` ; `resolveAnomaly` ajuste. | C3 |
| 14 | Réception partielle : seule la quantité confirmée entre en stock ; le manquant devient une anomalie. | `receiveTransfer`. | D4 |
| 15 | Une quantité supérieure à l'expédition est refusée. | `receiveTransfer` : `receivedQty <= restant expédié`. | D4 |
| 16 | Quota promotionnel consommé **atomiquement** ; épuisement automatique. | `consumePromotionQuota` (UPDATE conditionnel + `EXHAUSTED`). | E3 |
| 17 | Idempotence sur les opérations sensibles. | `sales_idempotency_uq`, `idempotency_keys`, retour `duplicate`. | E2, G4 |
| 18 | Toute opération sensible est **transactionnelle**. | `db.transaction` dans chaque service d'écriture. | C, D, E |
| 19 | Notifications et messages n'autorisent **aucune** opération métier. | `notify`/`sendMessage` n'écrivent que des messages ; aucune commande n'en dépend. | A6 |
| 20 | Un vendeur n'accède qu'à sa boutique. | `assertSiteAccess` + filtrage du DAL. | A3, H4 |
| 21 | Aucune donnée de production inventée. | Seed réservé au développement, prix/coûts explicitement fictifs et signalés. | — |
| 22 | Amorçage propriétaire sécurisé (pas de mot de passe universel, pas d'inscription publique). | `provisionOwner` + `db:create-owner`, aucune route publique. | B3, B4 |
| 23 | Une charge récurrente n'est jamais comptée comme payée avant son règlement ; un cycle ne se règle qu'une fois. | `settleRecurringTemplate` / `payRecurringExpense`, statut `PAID` + avancement d'échéance. | I1, I2, I4 |

## Règles d'affichage

- Un indicateur non calculable est affiché « Non calculable » (division par zéro
  interdite) : `coverageDays === null`.
- Les montants sont formatés `12 345 FCFA` (espace insécable, sans décimale).
- Les poids sont convertis à l'affichage (`2 500 g` → `2,5 kg`), jamais en base.
