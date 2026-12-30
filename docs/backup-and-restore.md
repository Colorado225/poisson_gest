# Sauvegarde et restauration

## Export (Sauvegarde)
- **Sauvegarde complète JSON** : disponible dans *Paramètres > Exporter sauvegarde JSON* (compte Propriétaire). Contient l'intégralité de l'état : catalogue, lots, mouvements, ventes, caisses, promotions, charges, messages, notifications et journal d'audit.
- **Exports comptables CSV (UTF-8)** : boutons *Export CSV* disponibles dans *Charges & dépenses*, *Caisses & ventes* et *Stocks & anomalies* (protégés contre l'injection de formules tableur).

## Restauration / Réinitialisation
- *Paramètres > Réinitialiser démo* recharge le jeu de données initial propre (`buildSeedState`).
- Avant toute réinitialisation, effectuez systématiquement un export JSON horodaté.
