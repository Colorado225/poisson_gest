# Phase 7 — Valorisation et analytique des coûts fournisseurs

Livré après la Phase 6 (`docs/supplier-accounting.md`). Matériaux :
audit §1.2 (`lot_cost_components` existant, `sale_allocations.unit_cost`
figé à la vente), §1.3 (`analytics.service.ts`), §5 (ligne costing).

## Modèle (migrations additives)

- `0016_add_supplier_cost_enums.sql` (enums seuls) :
  `supplier_cost_kind` (TRANSPORT/CUSTOMS/HANDLING/COLD_STORAGE/OTHER),
  `supplier_cost_treatment` (CAPITALIZE/EXPENSE),
  `supplier_cost_allocation_method` (BY_VALUE/BY_CARTON/EQUAL_LINES).
- `0017_supplier_costing.sql` :
  - `supplier_receipt_cost_components` : frais réels rattachés à une
    réception — libellé, nature, montant FCFA (> 0), traitement
    (capitalisé ou charge), justificatif documentaire optionnel
    (`document_id`, même fournisseur exigé), `allocated_at` +
    `allocation_method` posés une seule fois à la ventilation ;
  - `supplier_receipt_cost_allocations` : part ventilée par ligne de
    réception — unique par (composante, ligne), montant ≥ 0.

Réutilise `lot_cost_components` (Phase 0) comme trace par lot des
frais capitalisés, et `inventory_lots.unit_cost` (FCFA/carton) comme
coût de revient courant du lot.

## Composantes de coût

Saisie **propriétaire seul** (`SUPPLIER_COSTING_MANAGE`), sur toute
réception de l'organisation. Deux traitements :

- `CAPITALIZE` : le frais entre dans le coût de revient des cartons
  (transport, douane au réel, manutention, stockage frigorifique…) ;
- `EXPENSE` : suivi analytique uniquement, jamais capitalisé dans
  les lots (frais administratifs, pénalités…).

Suppression possible **avant** ventilation uniquement ; une
composante ventilée est irréversible (l'historique fait foi).

## Ventilation (capitalisation)

`allocateReceiptCosts` — propriétaire seul, réception **VALIDÉE**
uniquement (les lots n'existent qu'après validation owner, Phase 4) :

1. Méthodes au choix : `BY_VALUE` (prorata des valeurs de lignes),
   `BY_CARTON` (prorata des quantités), `EQUAL_LINES` (parts égales).
2. Répartition **exacte au FCFA** par plus fort reste : la somme des
   parts égale toujours le montant de la composante, à l'arrondi près
   jamais — le reliquat va aux lignes aux plus forts restes.
3. Par ligne recevant une part > 0 : une ligne
   `supplier_receipt_cost_allocations` + une ligne
   `lot_cost_components` + `unit_cost += round(part / receivedQty)`.
4. `allocated_at`/`allocation_method` posés en une fois —
   **idempotent** : un second appel ne touche plus rien, même avec
   une autre méthode (il faut enregistrer une nouvelle composante
   pour un nouveau frais).

Les ventes déjà enregistrées ne sont **jamais** réécrites : leur
COGS est figé dans `sale_allocations.unit_cost` au moment de la
vente. La capitalisation ne vaut que pour les ventes futures sur
ces lots.

## Coût complet d'une réception

`computeReceiptLandedCost` (et champ snapshot `receiptLandedCosts`) :

- `purchaseFcfa` : somme des lignes déclarées à la réception
  (`qty_cartons × unit_cost_fcfa`) ;
- `capitalizedFcfa` : composantes `CAPITALIZE` enregistrées
  (ventilées ou non) ;
- `expensedFcfa` : composantes `EXPENSE` ;
- `landedFcfa = purchase + capitalized` : le vrai coût des cartons
  réceptionnés, frais réels inclus.

## Analytique (propriétaire seul)

Page `/proprietaire/analyses-achats` — champs snapshot owner only
(`receiptCostComponents`, `receiptLandedCosts`, `stockValuation`,
`cartonMargins`), **jamais exposés** au central ni aux vendeurs :

- **Synthèse fournisseurs** : achats déclarés, frais capitalisés,
  charges, coût complet — jointure des coûts complets par réception ;
- **Frais par réception validée** : ajout/retrait de composantes,
  ventilation en 3 méthodes, coût complet affiché ;
- **Valorisation du stock** : `SUM(available_qty × unit_cost)` par
  variante/produit — la capitalisation relève la valorisation ;
- **Marge cartons par format** : revenu, COGS et marge des ventes
  carton (`sale_lines.unit = CARTON`, ventes `COMPLETED`) — le COGS
  étant figé à la vente, il intègre les frais capitalisés
  antérieurs à la vente.

## Invariants vérifiés (suites `y` 8 cas, `z` 5 cas)

- coût complet = achat + capitalisé, hors charges (Y1) ;
- ventilation BY_VALUE/BY_CARTON exacte, trace `lot_cost_components`
  et `unit_cost` relevé par lot (Y2/Y4) ;
- somme ventilée toujours égale au montant, plus fort reste (Y5) ;
- idempotence ; EXPENSE jamais dans les lots ; réception non
  validée refusée ; central/vendeur refusés (Y3/Y6) ;
- suppression avant ventilation OK, après refusée ; justificatif
  documentaire du même fournisseur exigé (Y7/Y8) ;
- de bout en bout : réception → capitalisation → transfert →
  vente carton → COGS figé au coût complet, valorisation et marge
  par format cohérentes (Z1–Z3), synthèse fournisseur (Z4),
  aucun champ analytique chez central/vendeur (Z5).

Suite complète : 207/207. Build vert.

## Hors périmètre (Phase 8)

Sécurisation, activation boutique par boutique du POS carton
(`carton_sales_activated_at`), bascule complète. La clé service
Supabase reste à poser côté Vercel pour activer les uploads de
documents en production (Phase 5).
