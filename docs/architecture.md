# Architecture

## 1. Vue d'ensemble

```
Navigateur
  │  (RSC + Server Actions)
  ▼
Next.js App Router ──► src/app/(erp)/layout.tsx  ── requirePageActor()
  │                       └─ buildSnapshot(actor) ── ErpProvider ── WorkspaceShell
  │
  ├── Server Actions ── src/server/actions/erp.actions.ts
  │        └─ runCommand(actor, command) ── src/server/services/commands.ts
  │                 └─ 18 services métier (transaction par opération)
  │
  └── DAL ── src/server/dal/snapshot.ts ── instantané filtré (rôle + établissement)
                    │
                    ▼
           Drizzle ORM ── PostgreSQL Supabase (prod) / PGlite (dev, tests)
```

Trois principes structurent le code :

1. **Le serveur est l'unique autorité.** Prix, promotions, quotas, stocks et
   permissions sont calculés dans les services ; le client ne fait qu'afficher
   et proposer une intention.
2. **Un instantané, pas un état client.** Le navigateur reçoit `ErpDatabaseState`
   (DAL) filtré par rôle et par établissement. Après chaque mutation, un nouvel
   instantané est renvoyé : aucun cache métier côté client.
3. **Toute mutation est une commande.** 34 commandes typées (Zod) ;

## 2. Couches

| Couche | Fichiers | Responsabilité |
|---|---|---|
| Routes | `src/app/**/page.tsx`, `layout.tsx` | Découpage par rôle, chargement de l'instantané, rendu. |
| Gardes | `src/server/auth/guards.ts` | `requirePageActor`, `redirectIfAuthenticated`, redirection vers l'espace légitime. |
| Actions | `src/server/actions/{auth,erp}.actions.ts` | Validation d'entrée, appel des services, `revalidatePath`, messages d'erreur en français. |
| Commandes | `src/server/services/commands.ts` | Contrat unique client → serveur (`runCommand`). |
| Services | `src/server/services/*.service.ts` | Règles métier, transactions, journal d'audit, notifications. |
| Policies | `src/server/policies/permissions.ts` | RBAC (`ROLE_PERMISSIONS`), `assertPermission`, `assertSiteAccess`. |
| DAL | `src/server/dal/snapshot.ts` | Lecture optimisée et **filtrage par périmètre**. |
| Persistance | `src/server/db/**` | Schéma Drizzle, client double pilote, seed de démonstration. |

## 3. Double pilote de base de données

`src/server/db/client.ts` expose un type unique `Database`
(`NodePgDatabase<typeof schema>`, `casing: 'snake_case'`) :

- `DATABASE_URL` présent → `pg.Pool` (Supabase, TLS via `sslmode=require`), pool partagé, singleton.
- Sinon → **PGlite** dans `.data/pglite`, migrations appliquées au démarrage,
  seed automatique sauf si `SEED_DEMO_DATA=false`.

Le SQL est strictement le même des deux côtés : les tests Vitest tournent sur
PGlite en mémoire avec le même schéma que la production.

## 4. Authentification et sessions

- Hachage bcrypt (coût 12), politique de robustesse (≥ 10 caractères, lettre + chiffre).
- Session **serveur opaque** : jeton 32 octets, stocké haché (SHA-256) dans
  `user_sessions`, cookie `pp_session` `httpOnly` + `sameSite=lax`, TTL 12 h.
- Révocation : `sessionVersion` incrémenté au changement de mot de passe,
  sessions fermées à la désactivation d'un compte.
- Limitation de débit persistée : 8 tentatives / 15 min / email (`rate_limit_hits`).
- Messages d'erreur uniformes : aucune énumération de comptes.
- `AUTH_SECRET` (≥ 32 caractères) requis ; en local embarqué, un secret est
  généré une fois dans `.data/auth-secret` (jamais versionné).

## 5. Rendu et navigation

- Les pages sont des Server Components : elles résolvent l'acteur, chargent
  l'instantané et montent `ErpProvider` (client).
- `ViewHost` mappe 25 clés de vue vers les composants métier historiques
  (`src/features/**`) : ces vues sont devenues une **couche de présentation**
  branchée sur les Server Actions.
- `src/lib/navigation.ts` centralise `NAV_HREF`, `navKeyFromPath` et
  `defaultNavForRole` : une seule source de vérité pour les routes.
- `AppShell` ne propose plus de changement de rôle : la déconnexion passe par
  `signOutAction` (destruction de session serveur).

## 6. Flux d'une mutation

1. L'utilisateur agit dans une vue → appel d'une fonction du store
   (`createSale`, `decideReplenishment`, …).
2. Le store envoie `{ type, input }` à `executeCommand` (Server Action).
3. `executeCommand` relit l'acteur en base (`requireActor`) — jamais depuis le client.
4. `runCommand` valide la commande (Zod) puis appelle le service.
5. Le service ouvre une transaction, vérifie les permissions, applique la règle,
   écrit le mouvement/la ligne, l'audit et les notifications.
6. Succès → `buildSnapshot(actor)` + `revalidatePath('/', 'layout')` ;
   échec → message métier en français, journalisé en `COMMAND_FAILED`.

## 7. Décisions notables

| Décision | Motif |
|---|---|
| Reprise des vues existantes comme couche de présentation | Conserver une UI métier déjà riche tout en remplaçant la source de vérité (localStorage) par PostgreSQL. |
| PGlite pour le développement et les tests | Aucun serveur PostgreSQL disponible dans l'environnement ; SQL identique à Supabase. |
| Journal immuable par triggers | Empêche toute réécriture de l'historique, même en cas d'erreur applicative. |
| Instantané plutôt que cache client | Élimine les états divergents entre deux postes (deux boutiques, un entrepôt). |
| `MotionConfig reducedMotion="user"` | Respecte les préférences d'accessibilité. |
