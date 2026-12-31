# Tests et vérifications

## 1. Suites automatisées (Vitest)

Exécution : `npm test` (PostgreSQL en mémoire via PGlite, migrations appliquées,
jeu de démonstration chargé pour chaque fichier).

| Suite | Fichier | Couverture |
|---|---|---|
| **A — Règles métier** | `tests/a-business-rules.test.ts` | Unités PIECE/KG sans découpe, non-rétroactivité du conditionnement, cloisonnement boutique, RBAC (charges, finance, promotions), messages sans effet métier, montants entiers. |
| **B — Authentification** | `tests/b-auth-security.test.ts` | bcrypt, robustesse, propriétaire unique, création de comptes, limitation de tentatives, démo désactivée hors moteur local, révocation de sessions, rotation de mot de passe. |
| **C — Stocks et lots** | `tests/c-stock-lots.test.ts` | Quantité physique seule en stock, écart d'arrivage, FEFO puis FIFO, point journalier non destructif, décision propriétaire, mouvement d'ajustement. |
| **D — Chaîne de réapprovisionnement** | `tests/d-workflow.test.ts` | Aucun transfert avant approbation, auto-approbation refusée, réservation central libérée à l'expédition, expédition partielle sans réservation orpheline, réception partielle, anomalie, clôture, traçabilité des lots. |
| **E — Ventes et caisse** | `tests/e-sales-cash.test.ts` | Prix + quota + COGS, idempotence, épuisement de promotion, remboursement, écart de clôture, vente sans caisse refusée. |
| **F — Finances** | `tests/f-analytics.test.ts` | CA = somme des lignes, transferts hors CA, résultat opérationnel, séparation KG/PIECE, impact d'une vente. |
| **G — Journal et idempotence** | `tests/g-journal.test.ts` | Mouvements immuables (triggers), audit inaltérable, unicité de clé d'idempotence, journalisation des décisions. |
| **I — Charges récurrentes** | `tests/i-recurring-expenses.test.ts` | Prévision non comptée avant règlement, dépense validée + ventilation, audit, double règlement refusé (y compris via le formulaire), refus non-propriétaire, cycle suivant exigible, montant nul refusé. |
| **J — Tickets de caisse** | `tests/j-tickets.test.ts` | Ticket du vendeur depuis sa boutique, montants figés et cohérents, refus d'une autre boutique, propriétaire autorisé et entrepôt refusé, identifiant inconnu, tarif modifié sans effet, vente remboursée encore imprimable. |
| **K — Mentions fiscales** | `tests/k-fiscal-mentions.test.ts` | Enregistrement audité par le propriétaire seul, extraction de TVA TTC=`HT`+`TVA`, validation NCC/RCCM/téléphone/taux, document « non fiscal » sans NCC. |
| **L — Impression et partage** | `tests/l-thermal-print.test.ts` | Flux ESC/POS (init, cadrage 32/48 colonnes, coupe, tiroir), translittération CP437, mentions de remboursement, jeton de partage signé (valide, expiré, falsifié, autre vente), cloisonnement conservé. |
| **M — Exports paginés** | `tests/m-exports.test.ts` | Couverture exacte du volume sans doublon, page au-delà de la fin, valeurs réelles (stocks/charges), refus des rôles non habilités, pagination bornée, CSV sûr (BOM, séparateur, guillemets, formules neutralisées). |
| **N — Supervision** | `tests/n-monitoring.test.ts` | Accès propriétaire seul, fenêtres temporelles, tri et borne des incidents, limitations actives comptées, sessions/latence réelles, connexion refusée journalisée sans désactivation. |
| **H — Commandes et périmètre** | `tests/h-commands.test.ts` | Exécution via `runCommand`, commande inconnue refusée, permissions côté serveur, instantané filtré par établissement. |
| **AF — Power-up mobile** | `tests/af-mobile-powerup.test.ts` | Catalogue par espace (5–6 tâches), routes réelles, aucun doublon, libellés courts, infobulles, aucun module d'un autre espace, action de référence en tête. |
| **Format / argent** | `tests/format-money.test.ts` | FCFA entiers, grammes, lignes PIECE/KG, plafonnement des remises, COGS, divisions par zéro. |

**Total : 34 fichiers / 246 tests verts** (`npm test`) — ce tableau détaille les suites
historiques ; les suites cartons/kilogrammes (`q` à `ad`) et vocabulaire fournisseur (`ae`)
sont décrites dans `docs/carton-physical-kg.md` et `docs/database-schema.md`.

## 2. Couverture des exigences MAJ.md (A → G)

| Exigence MAJ.md | Tests |
|---|---|
| A. Permissions et rôles | A3, A4, A5, A6, B5, H3, H4 |
| B. Approbation avant réapprovisionnement | D1, D2, D3 |
| C. Stocks, lots, point journalier | C1, C2, C3, A2 |
| D. Promotions à quota | E1, E3, A5 |
| E. Caisse et écarts | E5, B8 |
| F. Finances et indicateurs | F1, F2, F3, F4, E1, I1 |
| G. Immutabilité et idempotence | G1–G5, E2, E4 |

## 3. Tests de bout en bout (Playwright)

`e2e/auth.spec.ts`, `e2e/owner.spec.ts`, `e2e/seller.spec.ts` — 9 scénarios :
redirection des pages protégées, connexion par mot de passe, connexion démo,
indicateurs du tableau de bord, navigation, garde de rôle, vente et ticket, caisse.

Prérequis : `npx playwright install chromium`, puis `npm run e2e`.

> Dans l'environnement de développement utilisé pour cette livraison, aucun
> navigateur Playwright n'est installé (téléchargement indisponible) : les
> scénarios sont écrits et listés (`npx playwright test --list`) mais n'ont pas
> été exécutés ici. Les parcours correspondants ont été vérifiés manuellement
> par requêtes HTTP authentifiées (toutes les pages des trois espaces
> répondent 200, les gardes renvoient les redirections attendues).

## 4. Vérifications statiques

```bash
npm run lint   # tsc --noEmit : 0 erreur
```

## 5. Vérification manuelle rapide

| Étape | Attendu |
|---|---|
| `/` sans session | redirection `/connexion` |
| Connexion propriétaire | `/proprietaire/dashboard` |
| Vendeur → `/proprietaire/dashboard` | redirection `/boutique/vente` |
| `/proprietaire/approvisionnements` | demandes en attente, boutons approuver/refuser |
| `/boutique/vente` | POS, panier, encaissement (caisse ouverte) |
| `/compte` | identité, sessions actives, changement de mot de passe |
| `/tickets/[id]` | ticket 58 mm / 80 mm / facture A4 (`?format=58`, `?format=a4`), mentions fiscales et ventilation TVA ; accès par session **ou** lien signé `?share=…` |
| `/messages` | conversations filtrées par rôle |
| `/notifications` | alertes de stock, écarts, approbations |

## 6. Données de test

Le seed crée un historique de 4 jours (arrivages, transferts approuvés, ventes,
sessions de caisse clôturées dont une avec écart, promotion Tilapia −15 % en
Boutique B, charges ventilées). Les tests ajoutent leurs propres données dans
une base en mémoire jetable : aucun état résiduel entre deux exécutions.

## Intégration continue (GitHub Actions)

`.github/workflows/ci.yml`, déclenché sur `push` (branches `main` et `arena/**`),
`pull_request` vers `main` et manuellement (`workflow_dispatch`) :

| Job | Contenu | Prérequis |
|---|---|---|
| `quality` | `npx tsc --noEmit` puis `npx vitest run` (15 fichiers, 84 tests, PGlite en mémoire) | aucun service externe |
| `build` | `npm run build` puis vérification de `.next/BUILD_ID` | `AUTH_SECRET` de test |
| `e2e` | `npx playwright install --with-deps chromium` puis `npx playwright test` (15 scénarios) | `SEED_DEMO_DATA=true` |

Notes d'implémentation :

- Les tests Vitest n'ont besoin d'aucune base : PGlite s'exécute dans le runner.
- Le job `build` tourne sans `DATABASE_URL` (pages dynamiques) : il vérifie la
  compilation, pas la connexion à une base.
- Le job `e2e` lance le serveur par le `webServer` Playwright (`npm run dev`) :
  les comptes de démonstration ne sont proposés qu'en mode **non-production**
  (`isDemoMode()`), un `npm start` de production les masquerait.
- `AUTH_SECRET` est fourni par le workflow pour que les sessions soient signées
  dès la première requête (aucun secret réel n'est exposé).
- Les traces Playwright sont conservées 7 jours en artefact en cas d'échec.
