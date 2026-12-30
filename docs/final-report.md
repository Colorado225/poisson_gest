# Rapport final — PoissonneriePro CI

Ce document récapitule l'état final des fonctionnalités implémentées conformément au cahier des charges [`MAJ.md`](../MAJ.md), les garanties vérifiées automatiquement et les limites connues liées au mode de persistance local retenu.

## 1. Architecture et persistance

- **Application livrée** : SPA React 19 + TypeScript + Vite + Tailwind CSS v4 + Motion + Recharts + Zod + Vitest.
- **Persistance** : stockage local navigateur (`localStorage`, clé `poissonneriepro_ci_erp_v1`) avec export et restauration JSON validés (limite 15 Mo, schéma Zod strict, contrôle d'intégrité `OWNER` actif et rejet absolu de `CUT`).
- **Base distante** : Cloud SQL (PostgreSQL) a été explicitement refusé par l'utilisateur. Aucun driver PostgreSQL/ORM ni service externe de base de données n'est activé.

## 2. Fonctionnalités implémentées

### Gouvernance, rôles et sécurité métier
- Trois profils strictement séparés : **Propriétaire (`OWNER`)**, **Responsable central (`CENTRAL_MANAGER`)**, **Vendeurs (`SELLER`)** isolés par boutique (`SHOP_A` — Cocody, `SHOP_B` — Yopougon).
- Contrôles RBAC appliqués dans chaque service métier (et non seulement masqués dans l'interface) avec journal d'audit horodaté.
- Recherche rapide (`Ctrl+K`) filtrée selon le rôle et la boutique de l'utilisateur connecté.
- Thème clair / sombre complet (`@custom-variant dark`) et feuille de style d'impression dédiée (`@media print`) pour les reçus et bons de livraison.

### Catalogue, tarifs, stocks et traçabilité des lots
- **Règle absolue** : uniquement des produits entiers en unités `PIECE` ou `KG` (stockés en grammes entiers) et montants en FCFA entiers. Aucune unité ni stock de poisson découpé (`CUT`).
- Création, modification (unicité SKU, `stockUnit` verrouillé) et archivage doux des catégories et produits (`isActive`), historique des versions de conditionnement carton et historique tarifaire.
- Arrivages port enregistrant uniquement la quantité réelle constatée ; tout écart génère automatiquement une anomalie.
- Point journalier non destructif : le solde théorique reste intact tant que le propriétaire n'a pas validé l'ajustement.
- Traçabilité par lots avec allocation automatique **FEFO** (expiration la plus proche d'abord) puis **FIFO**.
- Journal des mouvements immuable filtrable par site et type, avec export CSV UTF-8 protégé contre l'injection de formules.

### Réapprovisionnement et bons de livraison
- Workflow complet : proposition du responsable central -> approbation / ajustement / refus du propriétaire -> expédition -> réception vendeur.
- Annulation propriétaire des demandes en attente ou approuvées non expédiées (libération du stock réservé et passage du transfert à `CANCELLED`).
- Blocage strict de toute expédition sans accord propriétaire, de toute sur-expédition et de toute sur-réception.
- Bons de livraison imprimables affichant les lots alloués, les quantités et les éventuels écarts de réception.

### Moteur de promotions à quota
- Promotions en `%` ou montant fixe FCFA ciblant un produit, plusieurs produits ou une catégorie entière, avec quotas distincts `PIECE` et `KG` par boutique.
- Blocage des chevauchements sur un même couple `(produit, boutique)`.
- Décrément atomique lors de la vente, passage automatique à `EXHAUSTED` à épuisement du quota, retour immédiat au prix normal, idempotence des ventes et restitution du quota en cas de remboursement.

### Point de vente, caisse et finances
- Point de vente boutique (Espèces / Mobile Money), protection d'idempotence, reçus consultables et imprimables depuis l'historique `Mes ventes récentes`.
- Sessions de caisse avec calcul du montant théorique espèces, décaissements documentés (`CASH_OUT` avec motif obligatoire, contrôle du solde et notification propriétaire), écart documenté à la clôture et verrouillage de session clôturée.
- Dépenses directes et charges communes réparties explicitement (`EQUAL` / `CUSTOM`), catégories de dépenses, échéancier de charges récurrentes (distinctes des dépenses payées).
- Tableau de bord et analyses propriétaire : filtres par période (`TODAY`/`7D`/`30D`/`ALL`) et boutique, comparaison Boutique A vs Boutique B, top catégories, ventilation charges directes vs communes, performance des promotions, produits à faible rotation, export CSV analyses.

### Messagerie interne et notifications
- Messagerie interne avec filtrage `Tous` / `Non lus`, statut de lecture et contrôle strict des destinataires par rôle (un vendeur ne peut pas diffuser d'annonce globale ni écrire directement à l'autre boutique).
- Notifications automatiques liées à des événements métier réels, filtrables (`Toutes` / `Non lues`) avec action `Tout marquer lu`.

## 3. Vérification automatisée

- **Suite de tests Vitest (`npm test`)** : 18 tests couvrant les scénarios A à M (voir [`docs/testing.md`](./testing.md)).
- **Vérification TypeScript (`npm run lint`)** : `tsc --noEmit` sans erreur.
- **Compilation production (`npm run build`)** : build Vite valide.

## 4. Limites restantes (passage en production multi-postes)

- **Synchronisation temps réel et persistance serveur** : les données étant conservées localement dans `localStorage`, chaque navigateur dispose de son propre état (export/import JSON pour transférer les données). Une mise en production multi-boutiques nécessitera un serveur backend, une base PostgreSQL et une authentification serveur (sessions/tokens sécurisés, mots de passe hachés).
- **Tests E2E navigateur** : les workflows métier sont vérifiés par tests unitaires/d'intégration Vitest ; aucune suite Playwright/Cypress automatisée n'est exécutée dans cet environnement.
- **Impression thermique matérielle** : l'impression repose sur `window.print()` et `@media print` (format navigateur/PDF standard) sans pilote ESC/POS natif.
- **Intégrations externes** : les paiements Mobile Money sont enregistrés comme mode de règlement interne sans passerelle API opérateur (Orange Money, MTN MoMo, Wave).
