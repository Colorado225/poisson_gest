# Sauvegarde et restauration

## 1. Source de vérité

PostgreSQL (Supabase en production). Aucun fichier JSON local n'est une source
opérationnelle : l'ancien export navigateur a été retiré.

## 2. Sauvegardes Supabase

| Mécanisme | Fréquence recommandée | Rétention |
|---|---|---|
| Sauvegardes automatiques Supabase (PITR sur l'offre Pro) | Continu | selon l'offre (7 à 30 jours) |
| `pg_dump` logique chiffré, hors site | Quotidien (03:00 UTC) | 30 jours + 1 sauvegarde mensuelle 12 mois |

```bash
pg_dump "$DATABASE_URL_UNPOOLED" --format=custom --no-owner --no-privileges \
  --file="poissonnerie-$(date -u +%Y%m%dT%H%M).dump"
```

Stocker la sauvegarde dans un stockage objet privé (chiffrement au repos),
jamais dans le dépôt Git.

## 3. Restauration

### a) Restauration PITR Supabase (incident applicatif)

1. Console Supabase → *Database* → *Backups* → restauration à un instant précis (PITR) : choisir l'horodatage **antérieur** à l'incident.
2. Restaurer vers un nouveau projet ou une nouvelle instance, vérifier les données.
3. Basculer `DATABASE_URL` et `DATABASE_URL_UNPOOLED` sur la base restaurée.
4. Redéployer l'application avec le commit correspondant.

### b) `pg_dump` (perte de base, migration d'environnement)

```bash
createdb poissonnerie_restore
pg_restore --no-owner --no-privileges --dbname=poissonnerie_restore poissonnerie-....dump
psql "$DATABASE_URL_UNPOOLED" -f <(echo "select count(*) from stock_movements;")
```

Puis vérifier :

1. `stock_balances` vs somme des `inventory_lots` disponibles ;
2. `sales` vs `sale_lines` (une vente sans ligne = anomalie) ;
3. quotas promotionnels `initial = consumed + remaining` ;
4. connexion des trois rôles et affichage des tableaux de bord.

## 4. Développement (PGlite)

La base locale vit dans `.data/pglite` (ignorée par Git). Pour repartir de zéro :

```bash
rm -rf .data/pglite   # base locale uniquement — jamais en production
npm run dev           # migrations + seed démonstration rejoués
```

## 5. Secrets

- `AUTH_SECRET` : ≥ 32 caractères, stocké dans le gestionnaire de secrets de
  l'hébergeur ; en local embarqué, généré dans `.data/auth-secret` (non versionné).
- `DATABASE_URL` / `DATABASE_URL_UNPOOLED` : jamais commitées, jamais dans un
  journal de build.
- Aucun mot de passe utilisateur n'est récupérable : seule une réinitialisation
  par le propriétaire est possible.

## 6. Exercice de restauration (trimestriel)

1. Restaurer le dernier `pg_dump` dans une base de test.
2. Appliquer `npm run db:migrate` (vérifie la compatibilité des migrations).
3. Lancer `npm test` contre la base restaurée si nécessaire (configuration
   `DATABASE_URL`).
4. Consigner le RTO mesuré (objectif < 30 min) et le RPO (≤ 15 min avec PITR).

## 7. Limites connues

- Les triggers d'immuabilité empêchent toute correction manuelle en SQL :
  restaurer une base puis « corriger » un mouvement est impossible par `UPDATE`.
  Il faut soit restaurer une sauvegarde antérieure, soit enregistrer une écriture
  inverse via l'application (procédure métier prévue).
- PGlite ne supporte qu'un seul processus : ne jamais pointer deux serveurs de
  développement sur le même `.data/pglite`.
