# PoissonneriePro CI — ERP Multi-Établissements

Application de gestion complète d'une poissonnerie organisée autour d'un **Propriétaire**, d'un **Entrepôt central** (Vridi) et de **deux boutiques de détail** (Boutique A — Cocody, Boutique B — Yopougon), conforme au cahier des charges [`MAJ.md`](./MAJ.md).

## Fonctionnalités principales

- **Trois espaces strictement cloisonnés** : Propriétaire (`OWNER`), Responsable central (`CENTRAL_MANAGER`), Vendeurs (`SELLER` rattaché à une boutique unique).
- **Règle absolue** : uniquement des poissons d'origine entiers en unités `PIECE` ou `KG` (stockés en grammes entiers). Aucun produit ni stock découpé (`CUT`).
- **Traçabilité des arrivages et lots** : écarts théorique vs réel enregistrés en anomalies, sortie FEFO puis FIFO.
- **Workflow de réapprovisionnement contrôlé** : aucune expédition ne quitte l'entrepôt sans approbation explicite du propriétaire.
- **Moteur de promotions à quota** : remises en `%` ou montant fixe FCFA ciblées par boutique et produit, épuisement automatique (`EXHAUSTED`) et restauration en cas de retour.
- **Ventes & caisse** : point de vente rapide, paiements Espèces et Mobile Money, clés d'idempotence, clôture avec calcul d'écart et verrouillage.
- **Charges, marges & KPI** : charges directes et communes réparties explicitement, export CSV UTF-8, classements strictement séparés entre `PIECE` et `KG`.

## Commandes

```bash
npm run dev      # Serveur de développement (port 3000)
npm run build    # Build de production
npm run lint     # Vérification TypeScript strict
npm test         # Suite de tests de non-régression A à K (Vitest)
```

## Documentation

- [`docs/architecture.md`](./docs/architecture.md)
- [`docs/business-rules.md`](./docs/business-rules.md)
- [`docs/roles-and-permissions.md`](./docs/roles-and-permissions.md)
- [`docs/stock-management.md`](./docs/stock-management.md)
- [`docs/replenishment-workflow.md`](./docs/replenishment-workflow.md)
- [`docs/promotion-engine.md`](./docs/promotion-engine.md)
- [`docs/financial-rules.md`](./docs/financial-rules.md)
- [`docs/database-schema.md`](./docs/database-schema.md)
- [`docs/migrations.md`](./docs/migrations.md)
- [`docs/deployment.md`](./docs/deployment.md)
- [`docs/backup-and-restore.md`](./docs/backup-and-restore.md)
- [`docs/testing.md`](./docs/testing.md)
- [`docs/final-report.md`](./docs/final-report.md)
