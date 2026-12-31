# Phase 2 — Stock et logistique en cartons

Livré après la Phase 1 (`docs/carton-catalog-pricing.md`). Aucune donnée
historique n'est convertie : tout le stock PIECE/KG existant reste en place
avec `packaging_variant_id = NULL` et continue de fonctionner comme avant.

## Modèle de données (migrations additives)

- `0007_add_opening_stock.sql` (isolée, comme `0004`) :
  `ALTER TYPE stock_movement_type ADD VALUE 'OPENING_STOCK'`.
- `0008_carton_stock_variant.sql` : colonne nullable
  `packaging_variant_id` (FK → `product_packaging_variants`, `restrict`)
  ajoutée à `stock_balances`, `inventory_lots`, `stock_movements`,
  `stock_count_lines`, `stock_anomalies`, `replenishment_alerts`,
  `replenishment_requests`, `stock_transfers`, `stock_transfer_lines`,
  `stock_transfer_discrepancies` et `product_stock_thresholds`.
  Les anciens index uniques (site+produit) sont remplacés par des index
  partiels : une ligne legacy (`IS NULL`) et une ligne par format
  (`IS NOT NULL`) — les formats sont donc indépendants en base même.

Convention : `NULL` = périmètre legacy du produit entier (unité canonique
PIECE/KG) ; non-NULL = exactement ce format, en cartons entiers.

## Services

- `stock.service.ts` : filtre commun `variantCondition()` ; soldes, deltas,
  mouvements, seuils/alertes, lots et allocation FEFO/FIFO acceptent un
  `packagingVariantId` optionnel (absent/null = comportement legacy
  inchangé). L'allocation ne prélève jamais un lot d'un autre format.
- `opening-stock.service.ts` (nouveau, permission `OPENING_STOCK_MANAGE`,
  propriétaire seul) : ouverture transactionnelle d'un stock initial —
  lot traçable `OUV-<SKU>-…`, crédit du seul solde du format, mouvement
  `OPENING_STOCK`, audit. Clé d'idempotence client obligatoire (scope
  `OPENING_STOCK` + empreinte SHA-256 de la charge) : rejeu = même lot
  sans double stock, réutilisation divergente = refus. Refusée dès que
  `carton_sales_activated_at` est renseigné (les réceptions fournisseurs,
  Phase 4, prendront le relais). Quantité strictement positive, coût
  unitaire entier ≥ 0 déclaré par le propriétaire (0 explicite accepté
  s'il est inconnu — jamais inventé par le système).
- `replenishment.service.ts` : signalement vendeur, proposition et
  approbation par format ; la réserve se fait sur le solde central du
  format ; le transfert créé porte le format et l'unité `CARTON`.
- `transfer.service.ts` : expédition allouée dans le seul format du
  transfert, lots destinataires et lignes étiquetés, mouvements et soldes
  (disponible/réservé/en transit) du format ; réception, écarts et
  anomalies idem, avec alerte de seuil du format après réception.
- `stock-count.service.ts` : comptage quotidien d'un format (ligne +
  anomalie étiquetées, unité `CARTON`) ; l'ajustement approuvé corrige le
  lot, le solde et le mouvement du seul format concerné.
- `pricing.service.ts` : `updateThreshold` accepte un format (seuil en
  nombre de cartons), validé contre le produit.
- `commands.ts` : commande `RECORD_OPENING_STOCK`.
- Snapshot/DTO (`src/lib/erp/types.ts`, `src/server/dal/snapshot.ts`) :
  `packagingVariantId` exposé sur soldes, lots, mouvements, lignes de
  comptage, anomalies, alertes, demandes, transferts, lignes de transfert
  et seuils ; type de mouvement `OPENING_STOCK`. Les coûts restent rédigés
  (0) pour les vendeurs.

## Tests (suite `s`, 12 cas)

Ouverture atomique lot/solde/mouvement, idempotence et conflit de clé,
RBAC (central/vendeur refusés), indépendance des soldes 12 kg/15 kg/legacy,
refus quantité nulle/format inconnu/coût négatif, demande → approbation →
réserve du seul format, expédition/réception par format, allocation sans
mélange, comptage + anomalie + ajustement du format, seuil/alerte par
format coexistant avec le legacy, snapshot, refus après activation.

Résultats : suite complète **140/140** (128 + 12 nouveaux), `tsc` vert,
build vert.

## Hors périmètre (phases suivantes)

- Vente carton au POS (`createCartonSale`, snapshots de vente) : Phase 3.
  Les ventes legacy PIECE/KG restent possibles tant que l'activation
  (Phase 8) n'a pas eu lieu.
- Réceptions fournisseurs créant des lots par format : Phase 4.
- L'analytique agrège encore par produit (les vues par format relèvent des
  phases UI ultérieures) ; les écrans de gestion des seuils par format ne
  sont pas encore exposés côté interface.
