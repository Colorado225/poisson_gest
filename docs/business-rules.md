# Règles métier fondamentales — PoissonneriePro CI

1. **Aucun stock de poissons découpés** : seules les unités `PIECE` et `KG` existent. Aucune unité `CUT` n'est acceptée par le schéma TypeScript ou la validation Zod.
2. **Poids en grammes entiers** : tous les produits suivis au kilogramme sont stockés en grammes entiers (`1 kg = 1000`).
3. **Carton = conditionnement logistique** : jamais vendu comme un produit. Les versions de `piecesPerCarton` sont historisées dans `packagingVersions`.
4. **Arrivages du port** : seule la quantité physiquement constatée entre en stock. Tout écart crée une anomalie soumise au propriétaire.
5. **Point journalier** : un écart ne modifie jamais le stock directement. Il crée une anomalie en attente de décision `OWNER`.
6. **Workflow de réapprovisionnement** : aucune expédition ne peut partir sans approbation explicite du propriétaire. Le responsable central ne peut jamais approuver sa propre demande ni expédier au-delà de la quantité approuvée.
7. **Transferts internes** : débitent le central, transitent par `inTransitQty` et créditent la boutique uniquement de la quantité confirmée. Jamais comptabilisés en chiffre d'affaires ni en dépense.
8. **Promotions à quota** : calculées automatiquement par le moteur (`PERCENTAGE` ou `FIXED_AMOUNT`), décrémentées atomiquement à chaque vente, et clôturées automatiquement (`EXHAUSTED`) lorsque le quota restant atteint zéro.
9. **KPI & finances** : les classements par quantité séparent strictement `PIECE` et `KG`. La couverture de stock évite toute division par zéro lorsque la moyenne des ventes est nulle.
