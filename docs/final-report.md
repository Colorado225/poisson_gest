# Rapport final — PoissonneriePro CI v2.0.0

Date de livraison : 30 décembre 2026. Branche : `arena/995b27c1-poisson-gest`.

---

## 1. Résumé

Le prototype Vite/localStorage a été reconstruit **dans le même dépôt** en
application Next.js 15 (App Router) adossée à PostgreSQL (Supabase en production,
PGlite en développement et en test). Les trois espaces (propriétaire, entrepôt,
vendeur) sont opérationnels, protégés par une authentification serveur et un
RBAC vérifié côté serveur. Toutes les règles impératives de `MAJ.md` sont
implémentées et couvertes par des tests automatisés.

| Indicateur | Résultat |
|---|---|
| Compilation TypeScript stricte | 0 erreur (`npm run lint`) |
| Tests Vitest | 15 fichiers, 84 tests, 100 % verts (`npm test`) |
| CI | GitHub Actions : types, tests, build, Playwright (`.github/workflows/ci.yml`) |
| Tables PostgreSQL | 56 (+30 énumérations), 2 migrations versionnées |
| Services métier | 18 modules + 36 commandes typées |
| Pages protégées | 26 pages rôle + connexion + compte + tickets + messages + notifications |
| Gardes de rôle | vérifiés (redirections 307 conformes) |

## 2. Phases MAJ.md — état

| Phase | Livré | Preuves |
|---|---|---|
| 0. Audit + reprise | Audit du prototype, conservation des vues, refus du JSON local et du changement de rôle | [migration-report.md](migration-report.md) |
| 1. Socle Next.js | App Router, TS strict, Tailwind v4, Motion, alias `@/*`, `next.config` (packages serveur externes) | `src/app`, `next.config.ts` |
| 2. Schéma + migrations | 56 tables, enums, contraintes `CHECK`, index d'unicité, triggers d'immuabilité | `drizzle/0000`, `drizzle/0001` |
| 3. Authentification | bcrypt, sessions serveur opaques, `session_version`, rate limit, gardes de page, amorçage propriétaire protégé | `src/server/auth/*`, tests B |
| 4. Catalogue et prix | Catégories, produits (PIECE/KG), conditionnements versionnés, prix historisés, seuils | `catalog.service`, `pricing.service`, tests A1/A2 |
| 5. Arrivages et lots | Arrivages port, lots, coûts, FEFO/FIFO, parenté des lots | `port-receipt.service`, `stock.service`, tests C1/C2/D5 |
| 6. Stocks et point journalier | Soldes, mouvements immuables, comptages, anomalies, approbation d'ajustement | `stock-count.service`, tests C3/G |
| 7. Réapprovisionnement | Alerte → proposition → approbation propriétaire → préparation → expédition (partielle incluse, réservation soldée) → réception partielle | `replenishment.service`, `transfer.service`, tests D (dont D4bis) |
| 8. Ventes et caisse | POS, prix serveur, quotas, COGS, idempotence, sessions de caisse, écarts, remboursements | `sales.service`, `cash.service`, tests E |
| 9. Promotions | Moteur à quota par produit/unité/boutique, épuisement automatique, restitution | `promotion.service`, tests E1/E3/E4 |
| 10. Charges et marges | Catégories, charges récurrentes avec règlement d'échéance (prévision jamais comptée avant paiement), ventilation 4 méthodes, résultat opérationnel | `expense.service`, `analytics.service`, tests F et I |
| 11. Tableaux de bord KPI | CA, COGS, marge, charges, résultat, valeur de stock, écoulement, couverture, classements séparés | `analytics.service`, `/proprietaire/rapports` |
| 12. Messagerie et notifications | Conversations par périmètre, notifications métier, lecture par utilisateur | `messaging.service`, `notification.service`, `/messages`, `/notifications` |
| 13. UI premium | Shell responsive, Motion (`MotionConfig reducedMotion`), primitives, thème clair/sombre, shadcn | `components/layout`, `components/ui` |
| 14. Documents de vente | Ticket 58/80 mm et facture simplifiée A4 imprimables, numéro = référence de vente, montants figés, accès par boutique | `ticket.service`, `/tickets/[id]`, tests J |
| 15. Mentions fiscales | NCC, RCCM, raison sociale, téléphone, adresse, mention de pied et taux de TVA configurables par le propriétaire ; ventilation TVA extraite du TTC ; « Document non fiscal » sans NCC | `organization.service`, `Paramètres`, tests K |
| 16. Impression et partage | Flux ESC/POS 58/80 mm (Web Serial), translittération CP437, lien de ticket signé 7 jours | `escpos.ts`, `/tickets/[id]`, tests L |
| 17. Exports serveur | CSV paginés côté serveur (ventes, charges, stocks, audit), bornés et triés de façon déterministe | `export.service`, `Paramètres`, tests M |
| 18. Supervision | `/proprietaire/supervision` : latence réelle, sessions actives, commandes en échec, connexions refusées, limitations de débit, incidents triés | `monitoring.service`, tests N |
| 19. Tests et documentation | Suites A–N, e2e, 16 documents, rapport de migration | `tests/`, `e2e/`, `docs/` |

## 3. Détail fonctionnel

### Propriétaire (`/proprietaire/*`, 12 pages)
Tableau de bord, établissements, catalogue, prix & conditionnements, promotions,
approvisionnements (approbation/refus, annulation), stocks, charges, caisses,
rapports, utilisateurs, paramètres & gouvernance des données.

### Entrepôt central (`/entrepot/*`, 6 pages)
Tableau de bord, arrivages du port, stocks, point journalier + anomalies,
demandes (proposition de réapprovisionnement), transferts (préparation, expédition).

### Vendeur (`/boutique/*`, 5 pages)
Vente (POS), caisse (ouverture, décaissements, clôture, écart), stock boutique,
réceptions de transferts (partielles incluses), signalements.

### Charges récurrentes (nouveau)
Programmation d'une charge (loyer, électricité, salaires), bouton **« Régler
l'échéance »** avec montant réellement payé et moyen de paiement, comptabilisation
immédiate, ventilation, avancement automatique de l'échéance et protection
contre le double règlement.

### Supervision d'exploitation (nouveau)
Console propriétaire `/proprietaire/supervision` : santé de la base (moteur +
latence mesurée), sessions actives, comptes actifs, commandes en échec,
connexions refusées, identifiants sous limitation et liste horodatée des
incidents. Les échecs de connexion sont désormais journalisés (`LOGIN_FAILED`)
sans jamais révéler l'existence d'un compte ni désactiver automatiquement.

### Exports serveur paginés (nouveau)
Depuis `Paramètres` : export CSV des **ventes**, **charges**, **stocks** et du
**journal d'audit**, assemblé page par page par le serveur (`exportPage`) avec
tri déterministe et plafond explicite — la taille de l'instantané chargé ne
borne plus les exports. Réservé au propriétaire (`FINANCE_VIEW`).

### Impression thermique et partage (nouveau)
Depuis `/tickets/[id]` : impression **ESC/POS** directe vers une imprimante
thermique USB (58/80 mm, coupe, tiroir-caisse optionnel), impression navigateur
et **lien de partage signé** valable 7 jours (HMAC, comparaison en temps
constant, aucun droit supplémentaire). Le mode partagé est en lecture seule.

### Mentions fiscales (nouveau)
Le propriétaire renseigne dans **Paramètres** la raison sociale, le NCC, le RCCM,
le téléphone, l'adresse, la mention de pied et le taux de TVA appliqué aux prix
TTC. Chaque enregistrement est validé (format NCC `1959311M`, RCCM
`CI-ABJ-2021-B-04217`, téléphone, taux 0–30) et journalisé
(`ORG_SETTINGS_UPDATED`). Les tickets affichent ces mentions, la ventilation
`Montant HT` / `TVA incluse`, et basculent en « Document non fiscal » si le NCC
est retiré.

### Ticket de caisse et facture simplifiée (nouveau)
`/tickets/[id]` rend un document hors coquille applicative : ticket 80 mm par
défaut, **facture A4** avec `?format=a4`, feuille de style d'impression dédiée
(`@page`), en-tête établissement, lignes avec remises de promotion, totaux
contrôlés, moyen de paiement, vendeur et mention « Vente remboursée » le cas
échéant. Accessible depuis « Imprimer le ticket » au POS, l'historique des
ventes du vendeur et le journal des ventes du propriétaire.

### Transverse
Messagerie interne, notifications, **espace « Mon compte »** (identité, sessions
actives, changement de mot de passe avec fermeture de toutes les sessions),
thème clair/sombre, formatage FCFA/grammes, exports CSV (stocks, ventes, charges,
analyses, audit).

## 4. Points de contrôle réalisés

- **Compilation** : `npx tsc --noEmit` → 0 erreur (app, scripts, tests, e2e).
- **Base** : migrations appliquées sur base vide, seed complet, 56 tables.
- **Pages** : `/connexion` 200 ; les 26 pages rôle répondent 200 avec session ;
  `/proprietaire/supervision` 200 (propriétaire) et 307 vers `/boutique/vente`
  pour un vendeur ;
  `/` redirige selon le rôle ; accès interdit → 307 vers l'espace légitime.
- **Tickets** : `/tickets/[id]` 200 (propriétaire et vendeur de la boutique),
  404 pour l'entrepôt et pour une vente d'une autre boutique ; `?format=a4` et
  `?format=58` 200, mentions NCC/RCCM et ventilation TVA rendues
  (15 000 FCFA TTC → 12 712 HT + 2 288 TVA).
- **Tests** : 84 tests Vitest verts, dont immuabilité par triggers, idempotence,
  cloisonnement des tickets et prévision/paiement des charges.
- **Sécurité** : cookies httpOnly, sessions révocables, rate limit, aucun mot de
  passe en clair, aucune route d'inscription propriétaire.

## 5. Limites restantes (assumées)

1. **Playwright non exécuté dans ce sandbox** : aucun navigateur ne peut y être
   téléchargé. Les 15 scénarios sont écrits, listés, et désormais joués par le
   workflow GitHub Actions (`chromium` + `--with-deps`) ; les parcours ont aussi
   été validés ici par requêtes HTTP authentifiées.
2. **Pas d'envoi d'e-mail/SMS** : les mots de passe temporaires sont affichés au
   propriétaire, qui les transmet hors application. Intégration fournisseur à prévoir.
3. **Pas de pièces jointes** dans la messagerie (texte uniquement). L'impression
   directe ESC/POS exige un poste **Chrome/Edge desktop** avec autorisation du
   port série ; ailleurs, la boîte de dialogue du navigateur reste utilisable.
   Le partage se fait par lien signé copié, pas par envoi automatique
   e-mail/SMS (aucun fournisseur transactionnel branché).
4. **PGlite = développement/tests** : le moteur embarqué ne doit jamais servir la
   production (mono-processus, stockage local).
5. **Mots de passe historiques** non migrés : chaque utilisateur reçoit un mot de
   passe temporaire (les hachages n'existaient pas côté serveur).
6. **Facturation normalisée DGI** : les mentions (NCC, RCCM, TVA extraite du TTC)
   sont désormais configurables et imprimées, mais la numérotation reste la
   référence de vente — pas de certification e-facture ni de déclaration
   automatisée, qui exigent un raccordement à la DGI.
7. **Rotation du secret** `AUTH_SECRET` = déconnexion de tous les utilisateurs.
8. **Exports volumineux** : désormais générés **côté serveur par pages
   bornées** (500 lignes par défaut, 2 000 maximum, plafond de 20 000 lignes par
   export). Au-delà, il faudra un export asynchrone (fichier stocké + lien de
   téléchargement), la mémoire du navigateur restant la limite.

## 6. Recommandations pour la suite

1. ~~Exécuter `npm run e2e` en CI avec un navigateur installé~~ → workflow
   `.github/workflows/ci.yml` livré (types, tests, build, Playwright). Reste à
   observer les premiers résultats côté GitHub et à ajouter des scénarios de
   non-régression sur les parcours critiques (approbation, vente).
2. Brancher un fournisseur d'e-mail transactionnel pour la distribution des mots
   de passe temporaires et les alertes critiques.
3. ~~Mettre en place la supervision (`COMMAND_FAILED`, échecs de connexion) et un
   tableau de bord d'exploitation.~~ → livré (`/proprietaire/supervision`) ;
   reste l'alerting sortant et la collecte des 5xx de la plateforme.
4. Planifier l'exercice de restauration trimestriel et mesurer le RTO réel.
5. Brancher un fournisseur e-mail/SMS transactionnel pour envoyer le lien de
   ticket directement depuis l'application (aujourd'hui copié manuellement).
5. Étendre le module fiscal (factures normalisées) si l'entreprise en a besoin.
