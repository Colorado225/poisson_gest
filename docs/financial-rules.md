# Règles financières et indicateurs

## 1. Unités monétaires

- Tous les montants sont des **entiers en FCFA** (`integer` en base).
- Aucune décimale stockée ; les arrondis se font au FCFA (`Math.round`).
- Les poids sont des **grammes entiers** ; la conversion en kg n'a lieu qu'à
  l'affichage et dans le calcul du prix au kg (`qty / 1000`).

## 2. Définitions

| Indicateur | Formule | Source |
|---|---|---|
| **CA net** | Σ `sale_lines.line_total` (remises déduites), ventes `COMPLETED` de la période | `sales`, `sale_lines` |
| **COGS** | Σ coût réel des lots consommés (`sale_allocations.qty × unit_cost`) | `sale_allocations` |
| **Marge brute** | CA net − COGS | calcul |
| **Charges** | Σ `expense_allocations.amount` validées sur la période | `expenses` |
| **Résultat opérationnel** | Marge brute − charges | calcul |
| **Valeur du stock** | Σ `available_qty × unit_cost` par lot | `inventory_lots` |
| **Taux d'écoulement** | `vendu / (vendu + disponible) × 100` ; `null` si dénominateur ≤ 0 | calcul |
| **Couverture** | `disponible / vente moyenne journalière` ; `null` si ventes nulles | calcul |
| **Écart de caisse** | `comptant − (fond initial + espèces − décaissements)` | `cash_sessions` |

## 3. Ce qui n'est jamais du chiffre d'affaires

- Les transferts internes (mouvements `TRANSFER_DISPATCH` / `TRANSFER_RECEIPT`).
- Les réceptions d'arrivages (entrée de stock, pas de vente).
- Les remboursements : la vente d'origine n'est pas réécrite, elle est exclue du
  CA par son statut `REFUNDED`.

## 4. Charges

- Création réservée au propriétaire (`EXPENSE_MANAGE`).
- Ventilation explicite : `DIRECT` (un site), `EQUAL` (parts égales),
  `REVENUE_SHARE` (au prorata du CA des 30 derniers jours), `CUSTOM` (répartition
  saisie, défaut 50/50).
- Une charge récurrente est une **prévision** (`UPCOMING`/`DUE`) : elle n'est
  comptée qu'après **règlement** (`payRecurringExpense`), qui crée une dépense
  `VALIDATED` avec le montant réellement payé, sa ventilation explicite et son
  audit (`EXPENSE_RECORDED` + `RECURRING_EXPENSE_PAID`).
- Un cycle déjà réglé ne peut pas être payé deux fois : le modèle passe `PAID`,
  l'échéance avance d'une période, et une échéance dépassée redevient `DUE`
  (le statut affiché ne masque jamais ce qui reste à payer).
- Une charge ponctuelle (`ONE_TIME`) réglée reste `PAID` définitivement.
- Le total alloué est toujours égal au montant de la charge (contrôle serveur).

## 5. Caisse

- Ouverture avec fond initial ; encaissements liés à chaque vente.
- Décaissement (`CASH_OUT`) : montant + motif obligatoires, tracé.
- Clôture : montant théorique recalculé, `counted_cash` saisi, `discrepancy`
  enregistré et notifié au propriétaire — jamais « ajusté » pour masquer l'écart.
- Une session clôturée est verrouillée (test `E5`).

## 6. Documents de vente (ticket / facture simplifiée)

Trois formats imprimables d'un même document : **58 mm**, **80 mm** (défaut) et
**A4** (`?format=58|a4`), avec une feuille de style `@page` dédiée. Le même
document peut être envoyé directement à une imprimante thermique en **ESC/POS**
(58/80 mm) ou partagé par **lien signé de 7 jours** — voir
[printing-and-sharing.md](printing-and-sharing.md).

- Le numéro du document est la **référence de vente** (`VTE-000123`), unique par
  organisation. Aucune numérotation parallèle : le ticket ne peut pas diverger
  du journal des ventes.
- Le document est un **instantané** : nom du produit, prix normal, remise de
  promotion et total net proviennent des lignes figées de la vente. Un
  changement de tarif ultérieur ne réécrit jamais un ticket déjà émis (test `J5`).
- Contrôles de cohérence affichés : Σ lignes = total net et sous-total − remises
  = total net (test `J1`).
- Une vente remboursée reste imprimable et porte la mention « Vente remboursée »
  avec la date et le motif : un remboursement n'efface jamais la vente d'origine
  (test `J6`).
- Aucun montant hors données réelles : pas de champ client libre, pas de remise
  manuelle — les remises sont uniquement celles du moteur de promotion.
- **Mentions fiscales** saisies par le propriétaire (`Paramètres`) et imprimées
  telles quelles : raison sociale, NCC, RCCM, téléphone, adresse, mention de
  pied. Sans NCC, le document porte **« Document non fiscal »**.
- **TVA** : les prix du système sont TTC. Le taux configuré (0–30 %) sert
  uniquement à **extraire** la taxe déjà comprise dans le total net :
  `TVA = arrondi(net × taux / (100 + taux))`, `HT = net − TVA`, et
  `HT + TVA = net` est vérifié par test (`K2`). Aucune taxe n'est ajoutée à
  l'encaissement.
- Le numéro reste la référence de vente : la facturation **normalisée DGI**
  (e-facture, numérotation certifiée) n'est pas couverte et reste explicitement
  hors périmètre.

## 7. Classements et unités

- `topByQuantity` expose deux classements séparés : `PIECE` et `KG`.
- `sellThroughByProduct` porte l'unité de chaque produit.
- `topByRevenue` classe par montant (comparable entre unités) — jamais par quantité.

## 8. Journalisation

Chaque opération financière (vente, remboursement, charge, clôture, ajustement)
écrit une entrée `audit_logs` et un mouvement immuable lorsque du stock est
concerné.

## 9. Vérifications automatisées

`F1` CA = Σ lignes nettes et insensibilité aux transferts ; `F2` résultat
opérationnel = marge − charges ; `F3` séparation KG/PIECE ; `F4` impact d'une
vente sur le CA et la marge du site ; `E5` écart de caisse documenté ;
`I1–I5` charges récurrentes (prévision ≠ paiement) ; `J1–J6` tickets
(instantané figé, accès par boutique, remboursement toujours lisible) ;
`K1–K5` mentions fiscales et TVA extraite du TTC ; `L1–L6` impression ESC/POS,
translittération et lien de partage signé.
