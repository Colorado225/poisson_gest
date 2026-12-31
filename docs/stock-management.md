# Gestion des stocks

## 1. Modèle

- **Solde** (`stock_balances`) : `available_qty`, `reserved_qty`, `in_transit_qty`
  par `(site, produit)`. Contraintes `>= 0` en base.
- **Lot** (`inventory_lots`) : quantité reçue/disponible, coût unitaire,
  péremption, `parent_lot_id` (lot central d'origine lors d'un transfert).
- **Mouvement** (`stock_movements`) : journal immuable, `business_ref` obligatoire,
  quantité strictement positive, sens porté par `source_site_id` /
  `destination_site_id`.

Types de mouvements : `SUPPLIER_ARRIVAL`, `TRANSFER_DISPATCH`, `TRANSFER_RECEIPT`,
`SALE`, `RETURN_ACCEPTED`, `INVENTORY_ADJUSTMENT_APPROVED` (+ mouvements de
caisse dans `cash_movements`).

## 2. Arrivages fournisseur

`recordSupplierArrival` (propriétaire ou responsable central) :

1. Conditionnement applicable **au moment de la réception** (`getApplicablePackaging`).
2. Quantité théorique = `cartons × pieces_per_carton` (produits `PIECE`) ; pour
   les produits `KG`, la quantité théorique est la quantité pesée.
3. **Seule la quantité physique constatée** entre en stock (lot + solde + mouvement).
4. Tout écart crée une anomalie `PENDING_OWNER` et une notification : aucune
   marchandise fictive n'est créée.

## 3. Allocation des lots : FEFO puis FIFO

`allocateFromLots` :

```sql
ORDER BY expiry_date ASC NULLS LAST, received_at ASC
FOR UPDATE
```

- On consomme d'abord le lot qui périme le plus tôt, puis le plus ancien reçu.
- Le lot passé à 0 devient `DEPLETED`.
- Insuffisance de lots → erreur métier explicite (aucune vente partielle silencieuse).
- Les allocations sont enregistrées dans `sale_allocations` (immuable) : le COGS
  est calculé sur les coûts réels des lots consommés.

## 4. Point journalier et anomalies

`recordDailyCount` (entrepôt central) :

- Enregistre `stock_counts` / `stock_count_lines` (théorique, physique, écart).
- **Ne modifie jamais** `available_qty`.
- Crée une anomalie `PENDING_OWNER` si l'écart est non nul + notification au propriétaire.

`resolveAnomaly` (propriétaire uniquement) :

- `REJECT` → anomalie `REJECTED`, stock inchangé, décision tracée.
- `APPROVE_ADJUSTMENT` → création d'un lot (`ADJ-…`) si excédent, consommation de
  lots si manquant, mouvement `INVENTORY_ADJUSTMENT_APPROVED`, mise à jour du solde,
  ligne dans `inventory_adjustment_approvals`, audit.

## 5. Seuils et alertes

`checkLowStock` après chaque vente/réception :

- Compare `available_qty` au seuil du site (`product_stock_thresholds`).
- Crée **une seule** alerte active par `(site, produit)` (`LOW_STOCK`).
- N'expédie jamais rien : l'alerte alimente la chaîne de réapprovisionnement.
- `resolveAlertsIfHealthy` referme l'alerte quand le stock repasse au-dessus du seuil.

## 6. Transferts et stock en transit

- À l'**expédition** : le solde central diminue, `in_transit_qty` de la boutique augmente,
  et la réservation d'approbation est **intégralement libérée** (même en cas
  d'expédition partielle : aucun stock réservé orphelin).
- À la **réception** : `in_transit_qty` diminue, `available_qty` augmente de la
  quantité effectivement reçue ; un manquant reste une anomalie.
- Les lots boutique sont des **enfants** du lot central (`parent_lot_id`) : la
  traçabilité remonte jusqu'à l'arrivage.

## 7. Garanties techniques

- Verrou `SELECT … FOR UPDATE` sur le solde avant toute mutation (`lockBalance`).
- Refus de tout delta rendant un solde négatif (`applyBalanceDelta`).
- Triggers SQL interdisant `UPDATE`/`DELETE` sur `stock_movements`.
- Test `C3` : un écart de point non approuvé laisse le stock strictement identique.
