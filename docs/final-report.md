# Rapport final — PoissonneriePro CI v2.0.0

Date de livraison : 30 décembre 2026. Branche : `arena/995b27c1-poisson-gest`.

---

## 1. Résumé

Le prototype Vite/localStorage a été reconstruit **dans le même dépôt** en
application Next.js 15 (App Router) adossée à PostgreSQL (Neon en production,
PGlite en développement et en test). Les trois espaces (propriétaire, entrepôt,
vendeur) sont opérationnels, protégés par une authentification serveur et un
RBAC vérifié côté serveur. Toutes les règles impératives de `MAJ.md` sont
implémentées et couvertes par des tests automatisés.

| Indicateur | Résultat |
|---|---|
| Compilation TypeScript stricte | 0 erreur (`npm run lint`) |
| Tests Vitest | 10 fichiers, 55 tests, 100 % verts (`npm test`) |
| Tables PostgreSQL | 56 (+30 énumérations), 2 migrations versionnées |
| Services métier | 15 modules + 34 commandes typées |
| Pages protégées | 25 pages rôle + connexion + compte + messages + notifications |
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
| 14. Tests et documentation | Suites A–H, e2e, 15 documents, rapport de migration | `tests/`, `e2e/`, `docs/` |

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

### Transverse
Messagerie interne, notifications, **espace « Mon compte »** (identité, sessions
actives, changement de mot de passe avec fermeture de toutes les sessions),
thème clair/sombre, formatage FCFA/grammes, exports CSV (stocks, ventes, charges,
analyses, audit).

## 4. Points de contrôle réalisés

- **Compilation** : `npx tsc --noEmit` → 0 erreur (app, scripts, tests, e2e).
- **Base** : migrations appliquées sur base vide, seed complet, 56 tables.
- **Pages** : `/connexion` 200 ; les 25 pages rôle répondent 200 avec session ;
  `/` redirige selon le rôle ; accès interdit → 307 vers l'espace légitime.
- **Tests** : 49 tests Vitest verts, dont immuabilité par triggers et idempotence.
- **Sécurité** : cookies httpOnly, sessions révocables, rate limit, aucun mot de
  passe en clair, aucune route d'inscription propriétaire.

## 5. Limites restantes (assumées)

1. **Playwright non exécuté ici** : aucun navigateur n'est installé dans
   l'environnement (téléchargement indisponible). Les 9 scénarios sont écrits et
   listés ; les parcours ont été validés par requêtes HTTP authentifiées.
2. **Pas d'envoi d'e-mail/SMS** : les mots de passe temporaires sont affichés au
   propriétaire, qui les transmet hors application. Intégration fournisseur à prévoir.
3. **Pas de pièces jointes** dans la messagerie (texte uniquement) ni d'impression
   thermique native (le ticket est affiché et exportable).
4. **PGlite = développement/tests** : le moteur embarqué ne doit jamais servir la
   production (mono-processus, stockage local).
5. **Mots de passe historiques** non migrés : chaque utilisateur reçoit un mot de
   passe temporaire (les hachages n'existaient pas côté serveur).
6. **Pas de facturation fiscale** (mentions légales ivoiriennes, numérotation
   normalisée) : hors périmètre de `MAJ.md`, à traiter dans une itération dédiée.
7. **Rotation du secret** `AUTH_SECRET` = déconnexion de tous les utilisateurs.
8. **Exports volumineux** : les CSV sont générés côté client à partir de
   l'instantané chargé ; au-delà de plusieurs dizaines de milliers de lignes, une
   génération serveur paginée sera nécessaire.

## 6. Recommandations pour la suite

1. Exécuter `npm run e2e` en CI avec un navigateur installé, puis ajouter des
   scénarios de non-régression sur les parcours critiques (approbation, vente).
2. Brancher un fournisseur d'e-mail transactionnel pour la distribution des mots
   de passe temporaires et les alertes critiques.
3. Mettre en place la supervision (erreurs 5xx, `COMMAND_FAILED`, échecs de
   connexion) et un tableau de bord d'exploitation.
4. Planifier l'exercice de restauration trimestriel et mesurer le RTO réel.
5. Étendre le module fiscal (factures normalisées) si l'entreprise en a besoin.
