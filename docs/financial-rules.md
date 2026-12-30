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

## 6. Classements et unités

- `topByQuantity` expose deux classements séparés : `PIECE` et `KG`.
- `sellThroughByProduct` porte l'unité de chaque produit.
- `topByRevenue` classe par montant (comparable entre unités) — jamais par quantité.

## 7. Journalisation

Chaque opération financière (vente, remboursement, charge, clôture, ajustement)
écrit une entrée `audit_logs` et un mouvement immuable lorsque du stock est
concerné.

## 8. Vérifications automatisées

`F1` CA = Σ lignes nettes et insensibilité aux transferts ; `F2` résultat
opérationnel = marge − charges ; `F3` séparation KG/PIECE ; `F4` impact d'une
vente sur le CA et la marge du site ; `E5` écart de caisse documenté.
