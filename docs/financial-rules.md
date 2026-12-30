# Règles financières et KPI

- **Devise** : FCFA (XOF), calculs en entiers pour éviter les erreurs de virgule flottante.
- **Chiffre d'affaires net** : ventes `COMPLETED` après déduction des remises promotionnelles.
- **Coût des marchandises vendues (COGS)** : calculé à partir du coût réel des lots alloués (`lotAllocations`).
- **Marge brute** : `Chiffre d'affaires net - COGS`.
- **Résultat opérationnel estimé** : `Marge brute - Charges opérationnelles validées`.
- **Transferts internes** : jamais comptabilisés en chiffre d'affaires ni en dépense.
- **Charges récurrentes** : distinguent explicitement le montant prévu (non payé) de la dépense réelle validée.
- **Charges communes (`COMPANY`)** : ventilation explicite selon la méthode choisie (`EQUAL`, `REVENUE_SHARE` ou `CUSTOM`).
- **Couverture de stock** : retourne `null` ("Non calculable") lorsque la moyenne des ventes journalières est nulle, afin d'éviter toute division par zéro.
- **Classements par quantité** : les produits `PIECE` et `KG` sont strictement séparés.
