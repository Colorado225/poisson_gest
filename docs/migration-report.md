# Rapport de migration — prototype localStorage → PostgreSQL

## 1. Point de départ

Le dépôt contenait un prototype **Vite + React** dont l'état métier vivait
intégralement dans `localStorage` (`poissonneriepro_ci_erp_v1`). Les services
étaient des fonctions pures `state → ServiceResult<state>`, testables mais sans
persistance serveur, sans authentification réelle, sans transaction et sans
contrôle d'accès : un utilisateur pouvait modifier le stock en éditant le
navigateur.

## 2. Ce qui a été conservé

| Élément | Décision | Justification |
|---|---|---|
| Modèle de données (`src/lib/erp/types.ts`) | Conservé comme **DTO d'affichage** | Vocabulaire métier déjà aligné sur MAJ.md (PIECE/KG, FCFA entiers, lots). |
| Vues métier (`src/features/owner|central|seller|shared`) | Conservées comme **couche de présentation** | Richesse fonctionnelle (POS, tableaux, formulaires) réutilisable sans réécriture. |
| Formatage, CSV, thème, primitives UI | Conservés | Indépendants de la persistance. |
| Images produits | Déplacées vers `public/images/` | Servies par Next.js (immutables, cache long). |

## 3. Ce qui a été refusé / supprimé

| Élément | Raison |
|---|---|
| `localStorage` comme source de vérité | Interdit par MAJ.md : pas de transaction, pas de RBAC, pas d'audit fiable. |
| `signInAsUser` / `signInByEmail` (changement de rôle par menu) | Remplacé par une authentification email + mot de passe et des sessions serveur. |
| Sauvegarde/restauration JSON (upload client) | Remplacée par les sauvegardes PostgreSQL (Supabase / `pg_dump`) ; un import client est un vecteur d'injection et un moyen de contourner l'audit. |
| Données de poisson découpé (`CUT`, filets, darnes) | MAJ.md interdit tout SKU de découpe : aucune conversion n'a été tentée, ces enregistrements ne sont pas repris. |
| `src/index.css` dupliqué | Fusionné dans `src/app/globals.css` (source unique de styles). |

## 4. Correspondance des données

| Prototype (localStorage) | Cible PostgreSQL | Traitement |
|---|---|---|
| `organization` | `organizations` | Reprise 1:1 (PoissonneriePro CI, Abidjan, FCFA). |
| `sites[]` | `sites` | Codes conservés : `CENTRAL`, `SHOP_A`, `SHOP_B`. |
| `users[]` | `users` | Rôles repris ; mots de passe **regénérés** (les hachages locaux n'existaient pas). |
| `categories[]`, `products[]` | `product_categories`, `products` | Unités `PIECE`/`KG` uniquement ; SKU normalisés. |
| `priceHistory[]` | `product_price_versions` | Poids convertis en grammes entiers, prix en FCFA entiers. |
| `packagingHistory[]` | `product_packaging_versions` | Versions avec `effective_from`/`effective_to` (aucune rétroactivité). |
| `lots[]` | `inventory_lots` | `qty` → `received_qty`/`available_qty_grams` ; `parent_lot_id` reconstruit pour les transferts. |
| `movements[]` | `stock_movements` | Type et `business_ref` conservés ; écritures rendues immuables. |
| `sales[]` + lignes | `sales`, `sale_lines`, `sale_allocations`, `payments` | Photo de prix conservée ; COGS recalculé depuis les lots. |
| `cashSessions[]` | `cash_sessions`, `cash_movements` | Écart de clôture conservé tel quel. |
| `promotions[]` | `promotions`, `promotion_targets`, `promotion_quota_allocations`, `promotion_usages` | Quotas séparés par unité et par boutique. |
| `expenses[]` | `expenses`, `expense_allocations` | Ventilation explicite conservée. |
| `auditLogs[]` | `audit_logs` | Journal immuable ; acteurs remappés sur les comptes serveur. |

## 5. Contrôles de cohérence appliqués

1. `stock_balances.available_qty` = somme des `inventory_lots.available_qty` du site.
2. Chaque `stock_movements` de type `SALE` possède une `business_ref` égale à la
   référence de vente et une quantité strictement positive.
3. Aucune quantité négative : contraintes `CHECK` en base + `applyBalanceDelta`.
4. Quotas promotionnels : `initial = consumed + remaining` vérifié par contrainte.
5. Unités : aucune valeur hors `PIECE`/`KG` (contrainte `products_unit_allowed`).
6. Totaux de vente : `net_total = subtotal_normal − discount_total`, COGS = lots consommés.

## 6. Données de démonstration

Le jeu de démonstration (`src/server/db/seed.ts`) reproduit un historique de
4 jours : 3 arrivages du port, 8 transferts approuvés, 16 ventes, 8 sessions de
caisse (dont une clôturée avec écart), 1 promotion à quota et des charges
ventilées. Il est réservé au développement (`APP_ENV !== production`).

## 7. Risques résiduels

- Les données historiques du prototype n'existaient que dans un navigateur :
  aucune copie serveur n'a été fournie, la reprise s'est donc appuyée sur la
  structure et les règles, non sur des volumes réels.
- Les anciens mots de passe n'étant pas hachés côté serveur, chaque utilisateur
  doit recevoir un mot de passe temporaire (procédure `db:create-owner` +
  gestion des utilisateurs).
