# Déploiement

## 1. Prérequis

- Node.js ≥ 20, npm.
- Base PostgreSQL Neon (région proche d'Abidjan, ex. `eu-central-1`).
- Hébergement Next.js (Vercel ou serveur Node).
- Domaine en HTTPS (cookies `secure` en production).

## 2. Variables d'environnement

| Variable | Obligatoire | Description |
|---|:--:|---|
| `DATABASE_URL` | ✅ (prod) | Chaîne Neon via **pooler** (`-pooler`), `sslmode=require`. |
| `DATABASE_URL_UNPOOLED` | ✅ (migrations) | Connexion directe pour DDL et `pg_dump`. |
| `AUTH_SECRET` | ✅ | Secret ≥ 32 caractères (sessions). |
| `APP_ENV` | ✅ | `production` (désactive le seed et la connexion démo). |
| `DATABASE_POOL_MAX` | — | Taille du pool `pg` (défaut 10). |
| `SEED_DEMO_DATA` | — | `false` en production. |
| `PGLITE_DATA_DIR` | — | Développement local uniquement. |

Sans `DATABASE_URL`, l'application bascule sur PGlite : **acceptable en
développement, interdit en production** (stockage éphémère selon l'hébergeur).

## 3. Procédure (Vercel + Neon)

```bash
# 1. Base
createdb / console Neon → créer le projet, récupérer les deux chaînes

# 2. Migrations (depuis un poste ou une CI avec accès)
DATABASE_URL_UNPOOLED=... npm run db:migrate

# 3. Premier propriétaire (une seule fois)
OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... npm run db:create-owner

# 4. Déploiement applicatif
vercel --prod        # ou: npm ci && npm run build && npm start
```

`npm run db:seed` est refusé si `APP_ENV=production` ou si des comptes existent.

## 4. Après déploiement

1. `GET /connexion` → 200, aucun compte de démonstration affiché.
2. Connexion propriétaire → tableau de bord, indicateurs non nuls.
3. Connexion entrepôt → arrivages, point journalier.
4. Connexion vendeur A → `/boutique/vente`, tentative `/proprietaire` → redirection.
5. Vérifier `Set-Cookie: pp_session` avec `HttpOnly`, `Secure`, `SameSite=Lax`.

## 5. Exploitation

| Sujet | Recommandation |
|---|---|
| Migrations | Étape CI dédiée avant le déploiement (jamais au démarrage du serveur). |
| Sauvegardes | PITR Neon + `pg_dump` quotidien (voir backup-and-restore.md). |
| Journaux | Conserver les erreurs serveur ; `COMMAND_FAILED` est journalisé en base. |
| Supervision | Alerter sur : erreurs 5xx, latence > 2 s, échecs de connexion en rafale, sessions expirées anormales. |
| Rotation des secrets | `AUTH_SECRET` : rotation = déconnexion générale (acceptable hors heures d'ouverture). |
| Accès base | Rôles Neon séparés : application (DML) et migrations (DDL). |

## 6. Sécurité de production

- Pas de `NEXT_PUBLIC_` pour un secret.
- Pas de route d'initialisation publique : `db:create-owner` s'exécute en local/CI.
- Cookies `secure` + `httpOnly` + `sameSite=lax`, sessions serveur révocables.
- En-têtes : `robots: noindex, nofollow` sur l'application.
- Journal d'audit immuable : conserver la table en lecture seule applicative.

## 7. Retour arrière

1. Redéployer le commit précédent.
2. Si une migration est en cause : restaurer l'instantané Neon antérieur.
3. Vérifier les trois espaces, puis informer les utilisateurs.


## Provisionnement Neon (CLI)

```bash
npm i -g neon@latest            # ou : npx neon@latest …
neon init -y --org-id <org> --project-id <projet> --branch production \
  --services postgres,auth,ai-gateway,functions,realtime
neon deploy                     # applique neon.ts et écrit les variables dans .env.local
npm run db:migrate              # migrations Drizzle en connexion DIRECTE
npm run db:preflight            # vérifie connexion, schéma, migrations, données
npm run build && npm start
```

`neon init` écrit `neon.ts` (politique versionnée des services) et `.neon`
(lien local, ignoré par Git). `neon deploy` exige une authentification :

- `NEON_API_KEY` en variable d'environnement (secret de la plateforme), ou
- `echo "$KEY" | neon profile create DEFAULT --api-key -`, ou
- `neon login` depuis un poste avec navigateur (pas de session sans affichage).

### Choix de connexion (compétence `neon-postgres`)

| Usage | Chaîne |
|---|---|
| Runtime applicatif (Next.js sur Vercel) | `DATABASE_URL` **poolée** (`-pooler`), driver `pg` (node-postgres) |
| Migrations, `pg_dump`, maintenance | `DATABASE_URL_UNPOOLED` **directe** |

Sur Vercel, le pool `pg` est attaché au runtime via
`attachDatabasePool` (`@vercel/functions`) : les connexions sont réutilisées
entre requêtes et fermées à la mise en veille. Hors Vercel, ce branchement est
un no-op — le moteur embarqué PGlite reste utilisé en développement.

### Services Neon et application

| Service (`neon.ts`) | État dans l'application |
|---|---|
| `postgres` | **câblé** : Drizzle + `pg`, 3 migrations, preflight |
| `auth` | non câblé : l'authentification applicative (bcrypt, sessions serveur, RBAC) reste la source de vérité |
| `ai-gateway` | non câblé : aucune fonctionnalité IA dans l'ERP |
| `functions` | non câblé : la logique métier vit dans les services Next.js |
| `realtime` | non câblé : l'instantané ERP est rechargé par Server Actions |

Câbler `auth` reviendrait à remplacer le modèle d'authentification et de
permissions existant (tests B et RBAC) : décision produit à prendre, hors
périmètre d'un simple déploiement.
