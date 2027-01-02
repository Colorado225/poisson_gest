# PoissonneriePro CI

> **Refonte Carton-First en cours :** le [cahier des charges de référence](RefonteAlgoCarton.md) impose des cartons physiques entiers, pesés, tarifés au kilogramme par poisson, avec des remises ciblées. Il remplace la demande précédente de prix fixes par format. Consultez le [suivi des phases et résultats réels](docs/refonte-carton/SUIVI-IMPLEMENTATION.md). La branche n’est pas encore prête pour une bascule en production ; les descriptions et rapports antérieurs peuvent refléter les anciens modèles.

ERP de gestion d'une poissonnerie multi-établissements à Abidjan (Côte d'Ivoire) :
**un entrepôt central**, **deux boutiques de détail**, un propriétaire décisionnaire.

> Trois espaces, une seule source de vérité : PostgreSQL (Supabase en production,
> moteur embarqué PGlite en développement). Aucune donnée métier ne vit dans le
> navigateur.

---

## 1. Rôles

| Rôle | Espace | Périmètre |
|---|---|---|
| **Propriétaire** (`OWNER`) | `/proprietaire/*` | Seul décisionnaire : prix, promotions, approbations, charges, utilisateurs, finances. |
| **Responsable entrepôt** (`CENTRAL_MANAGER`) | `/entrepot/*` | Arrivages fournisseur, point journalier, propositions de réapprovisionnement, préparation et expédition. |
| **Vendeur** (`SELLER`) | `/boutique/*` | Ventes, caisse, réception des transferts, signalements — strictement dans sa boutique. |

Aucun réapprovisionnement n'a lieu sans **approbation préalable du propriétaire**.
Un vendeur ne peut jamais lire ni modifier les données de l'autre boutique.

Chaque espace dispose d'un **power-up mobile-first** (bouton flottant en bas à
droite) qui déploie les six tâches primordiales de l'interface et se referme dès
qu'une tâche est choisie — voir `docs/mobile-powerup.md`.

## 2. Stack

Next.js 15 (App Router, Server Actions) · TypeScript strict · Tailwind CSS v4 ·
Motion (`motion/react`) · Recharts · Lucide · Zod · Drizzle ORM + Drizzle Kit ·
PostgreSQL Supabase (ou PGlite en local) · bcryptjs · Vitest · Playwright.

## 3. Démarrage local

```bash
npm install
cp .env.example .env.local     # facultatif en local : sans DATABASE_URL, PGlite démarre
npm run dev                    # http://localhost:3000
```

Sans `DATABASE_URL`, l'application utilise **PGlite** (PostgreSQL WASM) dans
`.data/pglite`, applique automatiquement les migrations et installe un jeu de
démonstration. Les comptes de démonstration sont proposés en un clic sur
`/connexion` — **uniquement** sur ce moteur local.

Avec Supabase :

```bash
# .env.local
DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require"
DATABASE_URL_UNPOOLED="postgresql://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require"
AUTH_SECRET="<48 caractères aléatoires>"
APP_ENV=production

npm run db:migrate
OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... npm run db:create-owner
npm run build && npm start
```

## 4. Scripts

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur de développement (`0.0.0.0:3000`). |
| `npm run build` / `npm start` | Build et exécution de production. |
| `npm run lint` | `tsc --noEmit` (aucune erreur tolérée). |
| `npm test` | Suites Vitest A–H (PostgreSQL en mémoire, 49 tests). |
| `npm run e2e` | Playwright (nécessite `npx playwright install chromium`). |
| `npm run db:generate` | Génère une migration Drizzle. |
| `npm run db:migrate` | Applique les migrations sur la base cible. |
| `npm run db:seed` | Installe les données de démonstration (interdit en production). |
| `npm run db:create-owner` | Crée le premier propriétaire (aucun mot de passe en dépôt). |

## 5. Structure

```
src/app/                 Routes App Router (connexion, 3 espaces, compte, tickets, messages)
src/components/          Shell, navigation, primitives UI, shadcn, login
src/features/            Vues métier (propriétaire, entrepôt, vendeur, partagé)
src/lib/erp/             Types partagés, formatage, argent, store client
src/server/
  actions/               Server Actions (auth, commandes ERP)
  auth/                  Mots de passe, sessions, gardes de page
  dal/snapshot.ts        Instantané filtré par rôle et établissement
  db/                    Schéma Drizzle (11 modules), client, seed
  policies/              RBAC et contrôle d'établissement
  services/              Logique métier transactionnelle (18 services)
drizzle/                 Migrations SQL versionnées + journal
.github/workflows/       CI : types, tests, build, parcours Playwright
scripts/                 migrate / seed-demo / create-owner
tests/                   Vitest (A–N) + helpers PGlite
e2e/                     Playwright (authentification, 3 espaces)
docs/                    Documentation complète (voir index ci-dessous)
```

## 6. Documentation

| Document | Contenu |
|---|---|
| [architecture.md](docs/architecture.md) | Couches, flux de données, décisions techniques. |
| [database-schema.md](docs/database-schema.md) | 56 tables, énumérations, contraintes, index. |
| [migrations.md](docs/migrations.md) | Cycle des migrations Drizzle, journal, garde-fous SQL. |
| [migration-report.md](docs/migration-report.md) | Reprise de l'ancien prototype (localStorage) vers PostgreSQL. |
| [roles-and-permissions.md](docs/roles-and-permissions.md) | Matrice RBAC et portée par établissement. |
| [business-rules.md](docs/business-rules.md) | Règles impératives et points d'application. |
| [stock-management.md](docs/stock-management.md) | Lots, FEFO/FIFO, arrivages, point journalier, anomalies. |
| [replenishment-workflow.md](docs/replenishment-workflow.md) | Chaîne alerte → proposition → approbation → réception. |
| [promotion-engine.md](docs/promotion-engine.md) | Quotas par produit, unité et boutique. |
| [financial-rules.md](docs/financial-rules.md) | CA, COGS, marge, charges, résultat, KPI, documents de vente et mentions fiscales. |
| [backup-and-restore.md](docs/backup-and-restore.md) | Sauvegardes Supabase, `pg_dump`, restauration testée. |
| [deployment.md](docs/deployment.md) | Mise en production Vercel + Supabase, checklist. |
| [testing.md](docs/testing.md) | Suites A–N, e2e, couverture des exigences. |
| [monitoring.md](docs/monitoring.md) | Supervision : indicateurs, sources, limites. |
| [printing-and-sharing.md](docs/printing-and-sharing.md) | Impression ESC/POS, formats 58/80/A4, lien de ticket signé. |
| [final-report.md](docs/final-report.md) | Bilan d'implémentation et limites restantes. |

## 7. Règles non négociables (résumé)

- Aucun poisson découpé : unités **PIECE** et **KG** uniquement, jamais de `CUT`.
- Poids stockés en **grammes entiers**, montants en **FCFA entiers**.
- Le carton n'est pas un produit : conditionnements versionnés, jamais rétroactifs.
- Les transferts internes ne sont **jamais** du chiffre d'affaires.
- KG et PIECE ne sont **jamais** mélangés dans un classement.
- Journal des mouvements **immuable** (triggers PostgreSQL) ; corrections = écritures inverses.
- Clés d'idempotence et transactions sur toutes les opérations sensibles.
- Notifications et messages **n'autorisent aucune** opération métier.
