# Phase 6 — Factures, paiements et comptes fournisseurs

Livré après la Phase 5 (`docs/supplier-documents.md`). Matériaux :
audit §8.6–8.8 (tables factures/paiements/journal), §2.5 (trigger
d'immutabilité de `0001` à réutiliser).

## Modèle (migrations additives)

- `0014_add_supplier_finance_enums.sql` (enums seuls) :
  `supplier_invoice_status` (DRAFT/VALIDATED/PAID/CANCELLED),
  `supplier_payment_status` (RECORDED/CANCELLED),
  `supplier_payment_method` (CASH/BANK_TRANSFER/MOBILE_MONEY/CHEQUE/OTHER),
  `supplier_account_entry_type` (INVOICE/PAYMENT/ADJUSTMENT).
- `0015_supplier_finance.sql` :
  - `supplier_invoices` + `supplier_invoice_lines` +
    `supplier_invoice_receipt_allocations` ;
  - `supplier_payments` + `supplier_payment_allocations` ;
  - `supplier_account_entries` (journal) + trigger
    `supplier_account_entries_immutable` réutilisant
    `prevent_journal_mutation()` de `0001` ;
  - FK `supplier_documents.invoice_id/payment_id` (colonnes créées en
    Phase 5) + index uniques partiels de versions pour ces liens.

Contraintes en base : `total = net + taxe` sur la facture,
`line_total = qty × prix` sur les lignes, montants positifs, référence
de facture unique par (organisation, fournisseur) insensible à la casse,
ventilation unique par couple (facture, réception) et (paiement, facture),
écritures de journal non nulles.

## Cycle de vie d'une facture

1. **Brouillon** (propriétaire) : référence fournisseur, date, échéance,
   lignes chiffrées, taxe ; ventilation optionnelle vers des réceptions
   **VALIDÉES** du même fournisseur, plafonnée au total déclaré non
   encore facturé de chaque réception et au total de la facture.
2. **Validation** (propriétaire) : écriture `INVOICE (+total)` au journal
   — la dette naît là. Idempotente. Une facture à 0 FCFA passe
   directement PAID sans écriture.
3. **Réglée** : statut PAID dès que les paiements ventilés couvrent le
   total (recalculé à chaque paiement/annulation).
4. **Annulation** (motif requis) : brouillon sans effet ; facture validée
   non réglée → écriture inverse `ADJUSTMENT (−total)`. Si des paiements
   sont déjà ventilés, il faut d'abord les annuler.

Aucune modification après validation ; le journal fait foi.

## Paiements

Enregistrement propriétaire : montant, moyen (espèces, virement, mobile
money, chèque, autre), date, référence, notes, ventilations facultatives
sur factures VALIDÉES du même fournisseur — plafonnées au reste dû de
chaque facture et au montant du paiement. L'écriture `PAYMENT (−montant)`
constate la sortie intégrale ; la part non ventilée est une avance
(solde négatif = en notre faveur sur le compte). Annulation : écriture
inverse `ADJUSTMENT (+montant)`, factures rouvertes VALIDATED,
ventilations exclues des restes dus ensuite. Idempotent.

## Journal et soldes

`supplier_account_entries` : une ligne par fait générateur, montants
signés, **immuable** (UPDATE/DELETE refusés par trigger — testé). Le
solde d'un fournisseur = `SUM(amount_fcfa)` (positif : reste à payer).
les ajustements manuels signés (motif requis) passent par
`RECORD_SUPPLIER_ADJUSTMENT`.

## Documents

Le service documentaire de la Phase 5 est généralisé au rattachement
exclusif réception/facture/paiement (schéma + résolution de lien +
versions par lien). Les liens facture/paiement sont réservés au
propriétaire (upload, téléchargement, snapshot) ; le responsable central
ne voit que les documents de ses réceptions, comme avant.

## Accès

Permissions nouvelles, OWNER seul : `SUPPLIER_INVOICE_MANAGE`,
`SUPPLIER_PAYMENT_MANAGE`, `SUPPLIER_ACCOUNT_ADJUST`. Snapshot :
factures, paiements, journal et soldes fournisseur sont vides hors
propriétaire (central et vendeur). Pages propriétaire :
`/proprietaire/factures-fournisseurs`,
`/proprietaire/paiements-fournisseurs`,
`/proprietaire/comptes-fournisseurs`.

## Tests

Suite `w` (factures, 10 cas) et suite `x` (paiements/journal, 9 cas) :
totaux recalculés, unicité de référence, plafonds de ventilation
(réception non validée, autre fournisseur, dépassements), validation et
dette, annulations et écritures inverses, facture nulle, documents de
facture (propriétaire seul, versions), contraintes base, paiement
partiel/total → PAID, avance non ventilée, annulation de paiement et
réouverture, ajustements signés, immuabilité du journal (trigger),
soldes de bout en bout, snapshot réservé au propriétaire.

Résultats : suite complète **194/194** (175 + 19), `tsc` et build verts.

## Hors périmètre

- Ventilation des frais annexes dans le coût des lots
  (`supplier_receipt_cost_components`) et valorisation : Phase 7 (les
  lignes de facture portent déjà la description libre pour y brancher
  les frais de transport/douane).
- Rapprochement bancaire / export comptable : non demandé.
- Paiement depuis une session de caisse boutique : les paiements
  fournisseurs sont des sorties centrales du propriétaire.
