# Migrations de base de données

## 1. Principe

Le schéma est décrit en TypeScript (`src/server/db/schema/`, 11 modules) et
**généré** vers SQL par Drizzle Kit. Aucun `ALTER TABLE` manuel n'est admis hors
migration versionnée.

```
src/server/db/schema/*.ts  ──npm run db:generate──►  drizzle/000N_*.sql
                                                     drizzle/meta/_journal.json
```

Le dossier `drizzle/` est la seule source d'application du schéma, en
développement (PGlite) comme en production (Supabase).

## 2. Contenu actuel

| Migration | Contenu |
|---|---|
| `0000_initial_schema` | 56 tables, 30 énumérations, contraintes `CHECK` et index d'unicité. |
| `0001_immutable_journal` | Fonction `prevent_journal_mutation()` + 4 triggers (mouvements, audit, allocations de vente, paiements) + `products_unit_allowed`. |
| `0002_organization_fiscal_mentions` | Colonnes de mentions fiscales sur `organizations` (`legal_name`, `tax_id`, `trade_register`, `phone`, `address`, `vat_rate_percent`, `receipt_footer`) + contrainte `organization_vat_rate_range` (0–30). |

## 3. Cycle de travail

```bash
# 1. Modifier un module de schéma
# 2. Générer la migration
npm run db:generate -- --name=ma_modification

# 3. Relire le SQL généré (jamais d'application aveugle)
# 4. Appliquer
npm run db:migrate          # utilise DATABASE_URL_UNPOOLED puis DATABASE_URL
```

En développement, `getDb()` applique automatiquement les migrations manquantes
sur PGlite : une base neuve est toujours à jour.

## 4. Conventions

- Une migration = un changement cohérent, nommé en `snake_case`.
- Migrations **additives** en priorité ; une suppression de colonne exige une
  double étape (dépréciation, puis suppression) et une sauvegarde préalable.
- Aucune donnée de production n'est modifiée par une migration de schéma.
- Les garde-fous métier (immuabilité, unités autorisées) sont écrits en SQL et
  testés : ils s'appliquent même si un développeur contourne l'application.

## 5. Retour arrière

Drizzle ne génère pas de `down` automatique. La procédure est :

1. Restaurer la sauvegarde Supabase précédente (PITR) ou `pg_restore` de la sauvegarde ;
2. Revenir au commit applicatif correspondant ;
3. Rejouer les migrations antérieures à l'incident.

Les sauvegardes et la procédure détaillée figurent dans
[backup-and-restore.md](backup-and-restore.md).
