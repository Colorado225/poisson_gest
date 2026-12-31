# Déploiement

## 1. Prérequis

- Node.js ≥ 20, npm.
- Base PostgreSQL Supabase (région proche d'Abidjan, ex. `eu-west-1` ou `eu-central-2`). Le projet « Gestion_stock » de l'organisation est déjà provisionné pour cette application.
- Hébergement Next.js (Vercel ou serveur Node).
- Domaine en HTTPS (cookies `secure` en production).

## 2. Variables d'environnement

| Variable | Obligatoire | Description |
|---|:--:|---|
| `DATABASE_URL` | ✅ (prod) | Chaîne Supabase via **pooler** (port 6543, utilisateur `postgres.<ref>`), `sslmode=require`. |
| `DATABASE_URL_UNPOOLED` | ✅ (migrations) | Connexion directe pour DDL et `pg_dump`. |
| `AUTH_SECRET` | ✅ | Secret ≥ 32 caractères (sessions). |
| `APP_ENV` | ✅ | `production` (désactive le seed et la connexion démo). |
| `DATABASE_POOL_MAX` | — | Taille du pool `pg` (défaut 10). |
| `SEED_DEMO_DATA` | — | `false` en production. |
| `PGLITE_DATA_DIR` | — | Développement local uniquement. |

Sans `DATABASE_URL`, l'application bascule sur PGlite : **acceptable en
développement, interdit en production** (stockage éphémère selon l'hébergeur).

## 3. Procédure (Vercel + Supabase)

```bash
# 1. Base
Console Supabase → projet « Gestion_stock » → Settings → Database : récupérer la chaîne poolée (port 6543) et la connexion directe (port 5432)

# 2. Migrations (depuis un poste ou une CI avec accès)
DATABASE_URL_UNPOOLED=... npm run db:migrate

# 3. Premier propriétaire (une seule fois)
OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... npm run db:create-owner

# 4. Déploiement applicatif
vercel --prod        # ou: npm ci && npm run build && npm start
```

`npm run db:seed` est refusé si `APP_ENV=production` ou si des comptes existent.

## 4. Après déploiement

0. Première connexion propriétaire → écran **Établissements** : créer les établissements (un seul entrepôt central, code fonctionnel unique par organisation) — le formulaire propose de créer dans la même opération le compte du responsable (responsable central pour l'entrepôt, vendeur rattaché pour une boutique), sinon via « Créer le responsable » sur sa carte. Le mot de passe temporaire, affiché une seule fois, est à transmettre en sécurité ; la personne le change à sa première connexion.
1. `GET /connexion` → 200, aucun compte de démonstration affiché.
2. Connexion propriétaire → tableau de bord, indicateurs non nuls.
3. Connexion entrepôt → arrivages, point journalier.
4. Connexion vendeur A → `/boutique/vente`, tentative `/proprietaire` → redirection.
5. Vérifier `Set-Cookie: pp_session` avec `HttpOnly`, `Secure`, `SameSite=Lax`.

## 5. Exploitation

| Sujet | Recommandation |
|---|---|
| Migrations | Étape CI dédiée avant le déploiement (jamais au démarrage du serveur). |
| Sauvegardes | Sauvegardes Supabase (PITR selon l'offre) + `pg_dump` quotidien (voir backup-and-restore.md). |
| Journaux | Conserver les erreurs serveur ; `COMMAND_FAILED` est journalisé en base. |
| Supervision | Alerter sur : erreurs 5xx, latence > 2 s, échecs de connexion en rafale, sessions expirées anormales. |
| Rotation des secrets | `AUTH_SECRET` : rotation = déconnexion générale (acceptable hors heures d'ouverture). |
| Accès base | Mot de passe du rôle `postgres` réservé aux migrations ; l'application utilise la chaîne poolée. |

## 6. Sécurité de production

- Pas de `NEXT_PUBLIC_` pour un secret.
- Pas de route d'initialisation publique : `db:create-owner` s'exécute en local/CI.
- Cookies `secure` + `httpOnly` + `sameSite=lax`, sessions serveur révocables.
- En-têtes : `robots: noindex, nofollow` sur l'application.
- Journal d'audit immuable : conserver la table en lecture seule applicative.

## 7. Retour arrière

1. Redéployer le commit précédent.
2. Si une migration est en cause : restaurer la sauvegarde Supabase antérieure (PITR).
3. Vérifier les trois espaces, puis informer les utilisateurs.


## Provisionnement Supabase

```bash
# 1. Base — console Supabase, projet « Gestion_stock » (Settings → Database) :
#    récupérer la chaîne poolée (port 6543) et la connexion directe (port 5432)
# 2. Migrations Drizzle en connexion DIRECTE
DATABASE_URL_UNPOOLED=... npm run db:migrate
npm run db:preflight            # vérifie connexion, schéma, migrations, données
OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... npm run db:create-owner
npm run build && npm start      # ou déploiement Vercel (vercel --prod)
```

Le mot de passe du rôle `postgres` ne doit exister que dans les variables
d'environnement de l'hébergeur et dans la CI de migration — jamais dans le
dépôt. En cas d'oubli : *Settings → Database → Reset database password* dans
la console Supabase, puis mise à jour des variables Vercel et redéploiement.

### Choix de connexion

| Usage | Chaîne |
|---|---|
| Runtime applicatif (Next.js sur Vercel) | `DATABASE_URL` **poolée Supavisor** (port 6543), driver `pg` (node-postgres) |
| Migrations, `pg_dump`, maintenance | `DATABASE_URL_UNPOOLED` **directe** (port 5432) |

Sur Vercel, le pool `pg` est attaché au runtime via
`attachDatabasePool` (`@vercel/functions`) : les connexions sont réutilisées
entre requêtes et fermées à la mise en veille. Hors Vercel, ce branchement est
un no-op — le moteur embarqué PGlite reste utilisé en développement.

### PostgreSQL Supabase et application

| Composant | État dans l'application |
|---|---|
| PostgreSQL (Supabase) | **câblé** : Drizzle + `pg`, migrations versionnées, preflight (`db:preflight`) |
| Auth Supabase | non câblée : l'authentification applicative (bcrypt, sessions serveur, RBAC) reste la source de vérité |
| Stockage / Realtime Supabase | non câblés : l'instantané ERP est rechargé par Server Actions |

Câbler l'auth Supabase reviendrait à remplacer le modèle d'authentification et de
permissions existant (tests B et RBAC) : décision produit à prendre, hors
périmètre d'un simple déploiement.

## 8. Journal des déploiements de production

| Date (UTC) | Commit | Projet Vercel | Déploiement | Migration | État |
|---|---|---|---|---|---|
| 2026-12-31 20:08 | `d3f38b7` (merge PR #26 — refonte cartons/kilogrammes) | `poissonneriepro-ci` (`prj_HrEpmJg8L8WpEiovTGt30SKbyPF1`) | `dpl_DU26YYyMB5BQSRQofebANyzZbW8o` | `0022_carton_physical_kg` appliquée (23 migrations au total) | `READY` / `PROMOTED` — alias `poissonneriepro-ci.vercel.app` |
| 2026-12-31 20:28 | `410b287` (merge PR #27 — journal de déploiement + preflight corrigé) | idem | `dpl_CM81x7PSshc4dniDPtp58EKoz1i6` | migration rejouée sans effet (23 migrations) | `READY` / `PROMOTED` — alias réassigné |

Une fois le projet relié au dépôt (`productionBranch` = `main`), chaque merge sur `main`
déclenche un build de production : `npm run db:migrate && npm run build`, puis promotion de
l'alias `poissonneriepro-ci.vercel.app`. Aucune intervention manuelle n'est nécessaire.

Constats de la mise en production du 2026-12-31 :

- La commande de build Vercel est `npm run db:migrate && npm run build` : la migration
  `0022_carton_physical_kg` a donc été appliquée automatiquement par le build, sur la
  connexion directe (`DATABASE_URL_UNPOOLED`), avant la promotion de l'alias.
- Base cible : projet Supabase « Gestion_stock » (`vewknxdnlsmosbkzymtu`, `eu-central-2`).
  Vérifications post-déploiement : 23 migrations enregistrées dans `drizzle.__drizzle_migrations`,
  les tables de la refonte (`inventory_cartons`, `product_kg_price_versions`,
  `supplier_receipt_cartons`, `stock_transfer_carton_items`, `sale_carton_allocations`) existent,
  et les colonnes poids/prix au kg (`stock_balances.*_weight_grams`, `inventory_lots.total_weight_grams`,
  `sale_lines.price_per_kg_fcfa_snapshot`, `sale_lines.total_weight_grams_snapshot`,
  `sale_lines.kg_price_version_id`) sont présentes.
- Comptes existants au moment du déploiement : un propriétaire (`admingest@poisson.com`) et un
  responsable central (`entrepot@poisson.com`) — aucune donnée de démonstration (`SEED_DEMO_DATA=false`).
- `GET /connexion` répond 200 et n'affiche aucun compte de démonstration.
- Le préflight `npm run db:preflight` lit désormais la table de suivi Drizzle par `count(*)`
  (elle ne possède que `id`, `hash`, `created_at`) et contrôle la présence des tables cartons.
