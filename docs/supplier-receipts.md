# Phase 4 — Fournisseurs externes et réceptions multilignes

Livré après la Phase 3 (`docs/carton-sale-pos.md`). La Phase 3 étant déjà en
production, cette phase est exécutée sur la branche suivante du plan maître.

## Modèle (migrations additives)

- `0010_add_supplier_receipt_movement.sql` (isolée) : valeurs d'enum
  `SUPPLIER_RECEIPT` (mouvements) et `SUPPLIER_RECEIPT_PENDING` /
  `SUPPLIER_RECEIPT_VALIDATED` (notifications).
- `0011_supplier_receipts.sql` :
  - `suppliers` enrichi (`code` optionnel unique/org insensible à la casse,
    téléphone, e-mail, adresse, NCC `tax_id`, RCCM `trade_register`,
    conditions de paiement, notes) — l'unicité de nom existante est conservée ;
  - enum `supplier_receipt_status` (`PENDING_OWNER_VALIDATION`, `VALIDATED`,
    `REJECTED`) ;
  - tables `supplier_receipts`, `supplier_receipt_lines`,
    `supplier_receipt_events` ;
  - `inventory_lots.supplier_receipt_id` (FK) + `supplier_receipt_line_id`
    (lien logique ; le FK ligne→lot porte l'intégrité) ;
  - **séquence PostgreSQL** `supplier_receipt_seq` pour les références
    `REC-AAAA-NNNNNN` : `nextval` est atomique, aucun `COUNT(*)+1`
    (audit R4).

## Circuit de vie

1. **Fiche fournisseur** (`createSupplier`, propriétaire seul,
   `SUPPLIER_MANAGE`) : aucun compte utilisateur n'est créé pour un
   fournisseur externe. Doublons de nom/code refusés.
2. **Enregistrement** (`recordSupplierReceipt`, propriétaire ou responsable
   central ; entrepôt central uniquement) : lignes multilignes
   `{format, quantité en cartons entiers, coût d'achat déclaré par carton,
   péremption optionnelle}`. Idempotence par clé + empreinte SHA-256.
   La réception naît `PENDING_OWNER_VALIDATION` : **aucun lot, aucun solde,
   aucun mouvement** à ce stade. Notification au propriétaire.
3. **Validation** (`validateSupplierReceipt`, propriétaire seul) :
   transaction atomique qui, par ligne et dans l'ordre, crée le lot
   traçable (`REC-…-L1`, …) rattaché à la réception et à sa ligne, crédite
   le solde du format à l'entrepôt et écrit le mouvement
   `SUPPLIER_RECEIPT`. Le coût du lot = coût déclaré de la ligne (par
   carton) — aucun frais annexe n'est inventé à ce stade (composantes de
   coût : Phases 6/7). Revalidation idempotente : mêmes lots, aucun doublon.
   **Refus** : statut `REJECTED`, zéro stock créé.

Arbitrage coûts (audit §9.4) : le central saisit quantités et coûts d'achat
de ligne ; il les relit dans son snapshot (il les a saisis), le vendeur ne
voit ni fournisseurs ni réceptions (snapshot rédigé à `[]`).

## Interface

- Vue central « Réceptions fournisseurs » : formulaire multiligne dynamique
  (fournisseur, format, cartons, coût/carton, péremption), liste des
  réceptions avec statut et total. L'ancien formulaire « Arrivages fournisseur »
  est retiré : l'historique des arrivages reste affiché en lecture seule (R7, aucun
  écran ne crée les deux circuits).
- Vue propriétaire « Stocks & anomalies » → onglet **Réceptions** :
  création de fournisseur + file de validation (valider/refuser avec note).

## Tests (suite `u`, 10 cas)

Création de fournisseur et doublons ; RBAC fiche ; enregistrement multiligne
sans effet de stock avant validation ; idempotence et conflit de clé ;
refus vendeur et destination boutique ; format inconnu sans écriture ;
validation réservée au propriétaire et refus sans stock ; séquence REC
strictement croissante ; création atomique lots/soldes/mouvements ;
revalidation sans doublon ; snapshot central/vendeur.

Résultats : suite complète **160/160** (150 + 10 nouveaux), `tsc` vert,
build vert.

## Hors périmètre

- Documents numérisés rattachés aux réceptions (bordereaux) : Phase 5.
- Factures fournisseurs, paiements, journal et ventilation des frais
  annexes : Phases 6/7.
- Le circuit d'arrivage historique (`recordSupplierArrival`) reste dans le code
  pour l'historique et ses tests, mais plus aucun écran ne crée d'arrivage fournisseur.
