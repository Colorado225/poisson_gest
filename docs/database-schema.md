# Schéma de données cible (Référence relationnelle)

L'application fonctionne actuellement en stockage local navigateur (`localStorage`, clé `poissonneriepro_ci_erp_v1`) conformément au choix de ne pas activer Cloud SQL. Le modèle logique dans `src/lib/erp/types.ts` est déjà normalisé pour correspondre au schéma PostgreSQL cible décrit dans `MAJ.md` (Partie 14) :

## Organisation & accès
- `organizations`, `users`, `sites` (`CENTRAL_WAREHOUSE`, `SHOP`), `audit_logs`.

## Catalogue
- `product_categories`, `products` (`stock_unit` strictement `PIECE` ou `KG`, contrainte `CHECK`), `product_packaging_versions`, `product_price_versions`, `product_stock_thresholds`.

## Approvisionnements & lots
- `suppliers`, `port_receipts`, `port_receipt_lines`, `inventory_lots`.

## Stocks & mouvements
- `stock_balances`, `stock_movements` (immuable), `stock_counts`, `stock_count_lines`, `stock_anomalies`.

## Réapprovisionnements & transferts
- `replenishment_alerts`, `replenishment_requests`, `replenishment_events`, `stock_transfers`.

## Ventes, promotions & caisse
- `sales`, `sale_lines`, `promotions`, `promotion_quota_allocations`, `promotion_usages`, `cash_sessions`, `cash_movements`.

## Charges & communication
- `expense_categories`, `recurring_expense_templates`, `expenses`, `expense_allocations`, `messages`, `notifications`.

## Contraintes obligatoires lors d'une migration PostgreSQL
- `CHECK (stock_unit IN ('PIECE', 'KG'))` — interdit `CUT`.
- Montants en entiers (`integer`) exprimés en FCFA.
- Poids en grammes entiers (`integer`).
- Unicité des clés d'idempotence (`idempotency_keys`).
