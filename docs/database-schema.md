# Schéma de données

Base PostgreSQL unique, préfixée par organisation (`organization_id` sur toutes
les tables métier). Migrations versionnées : `drizzle/0000_initial_schema.sql`
(56 tables, 30 énumérations) et `drizzle/0001_immutable_journal.sql`
(triggers d'immuabilité + contrainte d'unité).

## 1. Organisation et accès

| Table | Rôle |
|---|---|
| `organizations` | Entreprise (devise FCFA, pays, ville) + mentions des documents de vente : `legal_name`, `tax_id` (NCC), `trade_register` (RCCM), `phone`, `address`, `vat_rate_percent` (0–30, `CHECK`), `receipt_footer`. |
| `sites` | `CENTRAL_WAREHOUSE` \| `SHOP` (Vridi, Cocody, Yopougon). |
| `users` | Comptes, rôle, `assigned_site_id`, `password_hash`, `session_version`, `is_active`. |
| `user_sessions` | Sessions opaques (jeton haché, expiration, révocation). |
| `site_user_assignments` | Historique des affectations. |
| `rate_limit_hits` | Limitation de débit persistée (connexion). |
| `audit_logs` | Journal d'audit **immuable** (acteur, action, entité, résumé). |

Contraintes clés : un `OWNER` n'a pas de site ; un rôle opérationnel doit avoir
un site (`users_site_required_for_operational_roles`).

## 2. Catalogue et tarification

| Table | Rôle |
|---|---|
| `product_categories` | Familles (eau douce, mer), ordre d'affichage, archivage doux. |
| `products` | SKU, nom, `stock_unit` ∈ {`PIECE`,`KG`}, actif/inactif. |
| `product_packaging_versions` | `pieces_per_carton`, `effective_from` / `effective_to`. |
| `product_price_versions` | Prix FCFA entier, historique versionné (aucune modification rétroactive). |
| `product_stock_thresholds` | Seuil d'alerte par site et produit. |

`products_unit_allowed` (migration 0001) garantit au niveau base l'absence de
toute unité de découpe.

## 3. Approvisionnements et lots

| Table | Rôle |
|---|---|
| `suppliers` | Fournisseurs (nom, provenance). |
| `supplier_arrivals` / `supplier_arrival_lines` | Arrivages fournisseur : cartons, conditionnement **figé**, quantité théorique, quantité physique, écart. |
| `inventory_lots` | Lots par site : quantité reçue/disponible, coût unitaire, péremption, `parent_lot_id` (traçabilité des transferts). |
| `lot_cost_components` | Décomposition du coût d'un lot (transport, manutention…). |

## 4. Stocks

| Table | Rôle |
|---|---|
| `stock_balances` | Solde par site/produit : disponible, réservé, en transit. Contraintes `>= 0`. |
| `stock_movements` | Journal **immuable** : `SUPPLIER_ARRIVAL`, `TRANSFER_DISPATCH`, `TRANSFER_RECEIPT`, `SALE`, `RETURN_ACCEPTED`, `INVENTORY_ADJUSTMENT_APPROVED`, `CASH_OUT`… |
| `stock_counts` / `stock_count_lines` | Point journalier (théorique vs physique). |
| `stock_anomalies` | Écarts (point, arrivage, transfert) en attente de décision propriétaire. |
| `inventory_adjustment_approvals` | Décision du propriétaire sur chaque anomalie. |

## 5. Réapprovisionnements et transferts

`replenishment_alerts`, `replenishment_requests`, `replenishment_approvals`,
`replenishment_events`, `stock_transfers`, `stock_transfer_lines`,
`stock_transfer_events`, `stock_transfer_discrepancies`.

Statuts de demande : `ALERT_CREATED`, `NEED_REVIEW`, `PROPOSED_BY_CENTRAL`,
`PENDING_OWNER_APPROVAL`, `APPROVED`, `REJECTED`, `PREPARING`, `DISPATCHED`,
`PARTIALLY_RECEIVED`, `RECEIVED`, `COMPLETED`, `CANCELLED`, `DISCREPANCY`,
`EXPIRED`.

## 6. Ventes, promotions, caisse

| Table | Rôle |
|---|---|
| `sales` / `sale_lines` | Vente et lignes avec **photo de prix** (`normal_unit_price`, `final_unit_price`, remise) et COGS. |
| `sale_allocations` | Lots consommés par ligne (immuable). |
| `payments` | Encaissements (`CASH`, `MOBILE_MONEY`), immuables. |
| `refunds` | Remboursements (opération inverse, jamais de suppression). |
| `promotions`, `promotion_targets`, `promotion_quota_allocations`, `promotion_usages`, `promotion_events` | Moteur de promotion à quota. |
| `cash_sessions`, `cash_movements` | Caisse : fond initial, encaissements, décaissements, écart de clôture. |

Unicité : `sales_idempotency_uq (organization_id, idempotency_key)` et
`idempotency_scope_key_uq (organization_id, scope, key)`.

## 7. Charges et communication

`expense_categories`, `recurring_expense_templates`, `expenses`,
`expense_allocations` (ventilation `DIRECT` / `EQUAL` / `REVENUE_SHARE` / `CUSTOM`),
`conversations`, `conversation_members`, `messages`, `message_reads`,
`notifications`.

## 8. Immuabilité (migration 0001)

```sql
CREATE TRIGGER stock_movements_immutable
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION prevent_journal_mutation();
```

Triggers identiques sur `audit_logs`, `sale_allocations` et `payments`,
plus `supplier_account_entries` (migration 0015). Toute correction passe
par une écriture inverse tracée (retour client, ajustement approuvé).
Les tests `G2`/`G3` vérifient ce comportement.

Les clés étrangères **vers** ces tables journal sont en `ON DELETE
RESTRICT` (migration 0020) : un `SET NULL`/`CASCADE` y serait de toute
façon rejeté par le déclencheur, qui interdit toute réécriture de
l'historique. Un parent référencé par le journal (utilisateur, boutique,
lot…) ne se supprime donc pas — ses lignes de journal restent intactes ;
le cycle de vie applicatif d'un utilisateur est la désactivation
(`is_active`), jamais la suppression. Suite `ac`.

## 9. Vocabulaire fournisseur (migration 0023)

Le circuit d'arrivage ne porte plus aucune référence portuaire : la
migration `0023_supplier_arrival_vocabulary` renomme **en place** (aucune
donnée perdue, aucun `DROP`/`CREATE`) :

| Avant | Après |
|---|---|
| `port_receipts` | `supplier_arrivals` |
| `port_receipt_lines` | `supplier_arrival_lines` |
| index `port_receipts_org_ref_uq`, `port_receipts_received_idx`, `port_receipt_lines_product_idx` | `supplier_arrivals_org_ref_uq`, `supplier_arrivals_received_idx`, `supplier_arrival_lines_product_idx` |
| énumération `stock_movement_type.PORT_RECEIPT` | `SUPPLIER_ARRIVAL` |
| énumération `anomaly_source.PORT_RECEIPT` | `SUPPLIER_ARRIVAL` |

Les contraintes (`_pkey`, clés étrangères) sont renommées par la même
migration. `inventory_lots.receipt_id` continue de pointer vers
`supplier_arrivals` : les lots historiques restent rattachés à leur
arrivage. Les journaux immuables (`audit_logs`, `stock_movements`) ne sont
jamais réécrits — un renommage de valeur d'énumération est un changement de
catalogue PostgreSQL, pas un `UPDATE`. Suite `ae`.
