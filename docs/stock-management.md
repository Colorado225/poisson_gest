# Gestion des stocks et des lots

- **Entrepôt central** : reçoit les arrivages portuaires, crée des lots traçables (`inventory_lots`) avec coût unitaire et date de conservation éventuelle.
- **Réception portuaire** : seule la quantité physiquement constatée (`actualQty`) augmente `stock_balances` et crée un mouvement `PORT_RECEIPT`. Un écart (`discrepancyQty != 0`) crée automatiquement une anomalie `PENDING_OWNER`.
- **Unités physiques** :
  - `PIECE` : entier strict.
  - `KG` : stocké en grammes entiers (`1 kg = 1 000`).
- **Sorties** : algorithme FEFO (date de conservation la plus proche d'abord), puis FIFO (date de réception la plus ancienne).
- **Point journalier** : un écart ne modifie jamais `stock_balances` directement. Il crée une anomalie soumise à l'approbation exclusive du propriétaire (`INVENTORY_ADJUSTMENT_APPROVED`).
- **Journal immuable** : `PORT_RECEIPT`, `TRANSFER_DISPATCH`, `TRANSFER_RECEIPT`, `SALE`, `RETURN_ACCEPTED`, `INVENTORY_ADJUSTMENT_APPROVED`.
