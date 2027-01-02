# MASTER PROMPT — REFONTE ARCHITECTURALE INTÉGRALE DU SYSTÈME CARTONS
## POISSONNERIEPRO CI — Carton-First ERP Architecture

**Dépôt GitHub :** https://github.com/Colorado225/poisson_gest.git

**Nature de la mission :** refonte structurelle du modèle métier, de la base de données, des algorithmes de gestion des stocks, de la tarification, des ventes, des remises et des interfaces.

**Environnement technique existant :**
- Next.js 15
- React 19
- TypeScript
- Tailwind CSS
- Drizzle ORM
- PostgreSQL
- Zod
- Vitest
- PGlite
- Playwright

**Langue de l'application :** français.

**Devise :** FCFA (XOF).

---

# PARTIE 1 — MISSION ET OBJECTIF GÉNÉRAL

Tu interviens comme architecte logiciel senior, ingénieur backend, spécialiste PostgreSQL, concepteur d'algorithmes transactionnels et ingénieur frontend.

Ta mission consiste à transformer intégralement PoissonneriePro CI afin que le système fonctionne selon un modèle commercial exclusivement fondé sur la vente de cartons entiers de poissons.

La refonte concerne toute la chaîne :

Fournisseurs → Réceptions → Validation propriétaire → Entrepôt central → Inventaire → Commandes d'approvisionnement → Transferts → Réception boutique → Stock boutique → Tarification → Remises → Vente client → Encaissement → Historique → Analyses financières.

La logique commerciale doit être centralisée dans la base de données et les services métier du backend.

Le frontend ne doit jamais constituer la source de vérité des quantités, des prix, des remises ou des autorisations.

## 1.1. Règle métier fondamentale

Un poisson est commercialisé exclusivement sous forme de carton entier.

Il est strictement interdit de créer une vente correspondant à :
- Un poisson individuel.
- Une fraction de carton.
- Une quantité de kilogrammes vendue indépendamment d'un carton.
- Une ancienne unité commerciale issue du système précédent.

Le carton possède :
- Un identifiant physique unique.
- Une référence commerciale.
- Un type de poisson.
- Un poids net réel exprimé en grammes.
- Un fournisseur d'origine.
- Une réception d'origine.
- Un établissement de stockage courant.
- Un coût d'acquisition.
- Un tarif de vente déterminé par le poids réel et le tarif du type de poisson.
- Un éventuel programme de remise.
- Un statut logistique et commercial.

Un carton est indivisible.

La vente d'un carton entraîne sa sortie physique définitive du stock disponible de la boutique.

## 1.2. Suppression complète de l'ancien modèle commercial

Effectuer un inventaire exhaustif de toutes les occurrences et dépendances de l'ancien modèle.

Ne pas se limiter aux libellés visuels.

Examiner notamment :

- Les unités historiques dans les enums.
- Les champs `stockUnit`.
- Les anciennes fonctions de vente.
- Les tarifs historiques.
- Les anciennes conversions de quantité.
- Les composants POS.
- Les formulaires produits.
- Les statistiques.
- Les promotions.
- Les seuils de stock.
- Les réapprovisionnements.
- Les transferts.
- Les inventaires.
- Les tickets et exports.
- Les DTO, interfaces et types TypeScript.
- Les seeds.
- Les migrations SQL.
- Les tests.
- Les permissions.
- Les commandes serveur.

Supprimer de la logique active toute possibilité de vente dans les anciennes unités.

Le modèle commercial actif doit utiliser exclusivement `CARTON`.

Le kilogramme reste une unité de mesure physique et une base de calcul tarifaire, jamais une unité commerciale autonome.

Les champs historiques concernant les nombres de poissons contenus dans un carton ne doivent plus intervenir dans les calculs métier. Supprimer notamment les anciens attributs de comptage lorsqu'ils ne sont plus nécessaires.

**Attention à l'historique :** ne jamais effacer aveuglément les ventes, mouvements, factures ou journaux existants. Préserver les données historiques dans une couche d'archives en lecture seule, avec une migration documentée. Les migrations déjà appliquées ne doivent jamais être réécrites pour donner artificiellement l'impression que l'ancien modèle n'a jamais existé.

Après la bascule :
- aucune nouvelle opération historique ne doit être créée ;
- aucune ancienne interface commerciale ne doit être accessible ;
- aucun nouveau mouvement non-carton ne doit être accepté ;
- les anciennes données archivées restent consultables comme historique, sans pouvoir participer aux opérations courantes.

---

# PARTIE 2 — AUDIT TECHNIQUE OBLIGATOIRE AVANT MODIFICATION

Avant de modifier un fichier, effectuer une nouvelle analyse du HEAD réel de `main`.

Les éléments déjà identifiés dans le dépôt constituent des points de départ, pas une autorisation de supposer que tout le reste fonctionne.

## 2.1. Fichiers et modules prioritaires à examiner

### Schémas de données

- `src/server/db/schema/enums.ts`
- `src/server/db/schema/catalog.ts`
- `src/server/db/schema/stock.ts`
- `src/server/db/schema/procurement.ts`
- `src/server/db/schema/transfers.ts`
- `src/server/db/schema/sales.ts`
- `src/server/db/schema/promotions.ts`
- `src/server/db/schema/replenishment.ts`
- `src/server/db/schema/organization.ts`

### Services métier

- `src/server/services/catalog.service.ts`
- `src/server/services/pricing.service.ts`
- `src/server/services/kg-pricing.service.ts`
- `src/server/services/carton-catalog.service.ts`
- `src/server/services/carton-pricing.service.ts`
- `src/server/services/carton-stock.service.ts`
- `src/server/services/supplier-receipt.service.ts`
- `src/server/services/supplier-arrival.service.ts`
- `src/server/services/stock.service.ts`
- `src/server/services/stock-count.service.ts`
- `src/server/services/opening-stock.service.ts`
- `src/server/services/transfer.service.ts`
- `src/server/services/replenishment.service.ts`
- `src/server/services/sales.service.ts`
- `src/server/services/promotion.service.ts`
- `src/server/services/analytics.service.ts`
- `src/server/services/organization.service.ts`

### Infrastructure applicative

- `src/server/dal/snapshot.ts`
- `src/server/services/commands.ts`
- `src/server/actions/erp.actions.ts`
- `src/server/policies/permissions.ts`
- `src/lib/erp/types.ts`
- `src/lib/erp/store.tsx`
- `src/lib/erp/analytics.ts`
- `src/lib/erp/promotions.ts`
- `src/lib/money.ts`

### Interfaces frontend

- `src/features/owner/OwnerCatalogAndPrices.tsx`
- `src/features/owner/OwnerPromotions.tsx`
- `src/features/owner/OwnerSitesAndStocks.tsx`
- `src/features/owner/OwnerReplenishments.tsx`
- `src/features/owner/OwnerFinanceAndAdmin.tsx`
- `src/features/central/CentralViews.tsx`
- `src/features/seller/SellerPosView.tsx`
- `src/features/seller/SellerStockView.tsx`
- `src/features/seller/SellerSignalsView.tsx`
- `src/features/seller/SellerTransfersView.tsx`
- `src/features/seller/SellerViews.tsx`

### Tests existants à auditer et faire évoluer

- `tests/ad-carton-physical-kg.test.ts`
- `tests/aa-carton-cutover.test.ts`
- `tests/t-carton-sale.test.ts`
- `tests/s-carton-stock.test.ts`
- `tests/u-supplier-receipts.test.ts`
- `tests/r-carton-pricing.test.ts`
- `tests/y-supplier-costing.test.ts`
- `tests/z-purchases-analytics.test.ts`
- `tests/a-business-rules.test.ts`
- `tests/e-sales-cash.test.ts`

Identifier précisément :
1. Les composants encore compatibles avec la nouvelle architecture.
2. Les composants à corriger.
3. Les composants à supprimer.
4. Les dépendances qui nécessitent une migration.
5. Les risques d'incohérence de stock ou de données financières.

Ne pas réécrire arbitrairement les modules déjà opérationnels.

---

# PARTIE 3 — NOUVELLE ARCHITECTURE MÉTIER

## 3.1. Les trois niveaux opérationnels

L'application possède trois catégories d'établissements et de responsabilités.

### A. Propriétaire — OWNER

Le propriétaire détient l'autorité métier et commerciale.

Il peut :

- Configurer les types de poissons.
- Définir les tarifs au kilogramme par type de poisson.
- Consulter les stocks de tous les établissements.
- Valider les réceptions fournisseurs.
- Consulter les bordereaux.
- Effectuer ou autoriser les inventaires.
- Commander les approvisionnements.
- Approuver les transferts vers les boutiques.
- Définir les remises sur des cartons physiques précis.
- Affecter les cartons remisés à une boutique.
- Superviser les ventes.
- Valider les remboursements.
- Superviser les résultats financiers.

### B. Responsable central — CENTRAL_MANAGER

Le responsable central travaille uniquement dans l'entrepôt central.

Il peut :

- Enregistrer les réceptions fournisseurs.
- Joindre les bordereaux.
- Déclarer le poids réel des cartons.
- Consulter l'inventaire central.
- Préparer les demandes d'approvisionnement.
- Préparer les transferts approuvés.
- Suivre les expéditions.
- Suivre les réceptions boutiques.

Il ne peut pas modifier le tarif commercial du poisson ni appliquer une remise commerciale.

Il ne peut pas valider lui-même une réception fournisseur nécessitant l'approbation du propriétaire.

### C. Vendeur — SELLER

Le vendeur travaille exclusivement dans sa boutique.

Il peut :

- Consulter les cartons reçus.
- Consulter le poids de chaque carton.
- Consulter les prix calculés.
- Identifier les cartons faisant l'objet d'une remise.
- Enregistrer des ventes de cartons entiers.
- Encaisser.
- Consulter ses ventes.
- Consulter son stock.
- Signaler un besoin d'approvisionnement.

Il ne peut pas :
- Modifier les tarifs.
- Modifier le poids des cartons.
- Modifier une remise.
- Déplacer un carton vers une autre boutique.
- Accéder aux stocks privés d'une autre boutique.
- Réaliser une vente sur un carton absent de son établissement.

---

# PARTIE 4 — NOUVEAU MODÈLE DE DONNÉES

## 4.1. Catalogue des poissons

La table `products` devient le catalogue central des types de poissons commercialisés.

Exemples :

- Tilapia.
- Maquereau.
- Thon.
- Sardine.
- Capitaine.
- Silure.
- Autres espèces configurables.

Chaque produit possède notamment :

- `id`
- `organization_id`
- `category_id`
- `sku`
- `name`
- `description`
- `image_url`
- `is_active`
- `created_at`
- `updated_at`

Supprimer les dépendances commerciales aux anciennes unités canoniques et aux anciens poids moyens par poisson.

Les seuils et quantités de stock doivent désormais être exprimés en cartons entiers.

## 4.2. Tarifs des poissons

Conserver un système versionné de tarifs par type de poisson.

La table existante `product_kg_price_versions` constitue une base réutilisable après vérification de ses contraintes.

Chaque version doit contenir :

- `id`
- `organization_id`
- `product_id`
- `price_per_kg_fcfa`
- `currency`
- `reason`
- `effective_from`
- `effective_to`
- `created_by`
- `created_at`

Règles obligatoires :

- Un seul tarif applicable à un instant donné pour un poisson.
- Seul OWNER peut créer ou modifier un tarif.
- Toute modification crée une nouvelle version.
- Les versions précédentes sont conservées.
- Une vente passée ne doit jamais être recalculée avec un nouveau tarif.
- Le backend vérifie systématiquement le tarif applicable à la date de la vente.

Le prix fixé par kilogramme est la référence commerciale unique de ce poisson.

Il ne faut plus utiliser un ancien prix fixe par format comme solution de repli.

## 4.3. Formats de cartons

Examiner `product_packaging_variants`.

Conserver uniquement ce qui apporte une valeur réelle au fonctionnement des cartons : référence du conditionnement, désignation commerciale et poids nominal indicatif lorsque celui-ci est utile à la réception.

Un format nominal n'est jamais une pesée réelle.

Un format ne doit plus posséder un ancien prix commercial autonome venant concurrencer le tarif au kilogramme.

Retirer les anciens champs de comptage des poissons par carton et leurs règles de validation.

Un carton physique de 15 kg et un carton physique de 20 kg peuvent appartenir au même type de poisson sans nécessiter deux tarifs indépendants.

## 4.4. Carton physique — entité centrale

La table `inventory_cartons` devient l'objet fondamental de la gestion des stocks.

La structure doit contenir ou conserver les propriétés suivantes :

- `id`
- `organization_id`
- `product_id`
- `packaging_variant_id` nullable
- `carton_reference`
- `supplier_receipt_id`
- `supplier_receipt_line_id`
- `inventory_lot_id`
- `net_weight_grams`
- `current_site_id`
- `status`
- `received_at`
- `sold_at`
- `sale_id`
- `created_at`
- `updated_at`

Ajouter les champs de fiabilité nécessaires :

- `weight_source` : `MEASURED` ou `LEGACY_ESTIMATED`.
- `weight_verified_at`
- `weight_verified_by`

Un poids réel doit provenir d'une pesée effective ou d'une vérification physique documentée.

Les cartons issus d'anciennes migrations dont le poids a été estimé à partir d'une moyenne ou d'un format nominal ne doivent pas être considérés automatiquement comme pesés.

Ils doivent être identifiés comme non vérifiés et soumis à une pesée avant leur première vente dans le nouveau système.

Aucun poids fictif ne doit être créé.

### Statuts physiques

Employer une machine à états cohérente :

- `IN_STOCK`
- `RESERVED`
- `IN_TRANSIT`
- `SOLD`
- `RETURNED`
- `DAMAGED`

Valider les transitions côté serveur et dans la base de données lorsque cela est pertinent.

Un carton vendu ne peut jamais être revendu.

Un carton endommagé ne peut pas être sélectionné dans le POS.

Un carton réservé ou en transit n'est pas disponible commercialement.

---

# PARTIE 5 — ALGORITHME CENTRAL DE TARIFICATION

C'est l'un des composants les plus importants de toute l'application.

## 5.1. Principe

Le propriétaire ne définit qu'un tarif commercial par kilogramme pour chaque type de poisson.

Le système utilise le poids réel de chaque carton pour déterminer automatiquement son prix.

Formule :

`Prix carton = Arrondi((Poids réel en grammes × Prix/kg en FCFA) / 1000)`

Toutes les valeurs de poids sont stockées en grammes entiers.

Tous les montants financiers sont stockés en entiers FCFA.

Ne jamais utiliser des flottants comme source de vérité financière.

## 5.2. Exemple de configuration

Le propriétaire ouvre Catalogue → Tarifs des poissons.

Il sélectionne :

**Tilapia**

Tarif : 750 FCFA/kg.

Pour un carton de 15 000 grammes :

`15 000 × 750 / 1 000 = 11 250 FCFA`

Pour un carton de 20 000 grammes :

`20 000 × 750 / 1 000 = 15 000 FCFA`

Pour un autre type de poisson :

**Maquereau**

Tarif : 300 FCFA/kg.

Pour un carton de 25 000 grammes :

`25 000 × 300 / 1 000 = 7 500 FCFA`

Ces exemples servent aux tests, pas à la configuration automatique de la production.

## 5.3. Fonction métier centralisée

Créer une fonction pure et testable, par exemple :

`calculateCartonBasePrice(weightGrams, pricePerKgFcfa)`

Elle doit :

1. Vérifier que le poids est un entier strictement positif.
2. Vérifier que le tarif est un entier strictement positif.
3. Effectuer la multiplication en arithmétique sûre.
4. Diviser par 1 000.
5. Appliquer un arrondi déterministe au FCFA.
6. Vérifier les limites numériques.
7. Retourner le prix final entier.

Refuser toute donnée invalide.

Prévoir une protection contre les dépassements numériques.

## 5.4. Vente de plusieurs cartons

Si une vente contient trois cartons :

- Carton A : 15 kg.
- Carton B : 20 kg.
- Carton C : 18 kg.

Et que le tarif est de 750 FCFA/kg :

Calculer individuellement le montant normal de chaque carton, puis sommer les montants arrondis.

`Total vente = Prix carton A + Prix carton B + Prix carton C`

Ne pas recalculer ensuite un montant global différent en appliquant un second arrondi au poids agrégé.

Cette méthode permet de conserver la correspondance entre le montant payé et chaque carton physique.

## 5.5. Versionnement des tarifs

Lorsqu'un propriétaire passe le tarif du tilapia de 750 à 800 FCFA/kg :

- Fermer la version tarifaire précédente.
- Enregistrer une nouvelle version.
- Notifier les boutiques.
- Actualiser les prix calculés des cartons disponibles.
- Conserver les montants historiques des ventes déjà encaissées.

Les prix de vente déjà enregistrés restent immuables.

---

# PARTIE 6 — NOUVEAU FORMULAIRE PROPRIÉTAIRE DE CONFIGURATION DES TARIFS

Créer une interface claire dans l'espace propriétaire.

Page : `/proprietaire/prix`

La page doit présenter une section unique intitulée :

**Tarification des poissons par kilogramme**

Pour chaque produit :

- Nom du poisson.
- Catégorie.
- Tarif actuel par kilogramme.
- Date d'entrée en vigueur.
- Dernière modification.
- Historique.
- Action Modifier le tarif.

Lors de la modification :

1. Sélectionner le poisson.
2. Saisir le nouveau tarif FCFA/kg.
3. Saisir éventuellement un motif.
4. Prévisualiser des exemples de prix calculés pour plusieurs poids.
5. Confirmer la publication.

L'aperçu doit montrer, par exemple :

| Poids du carton | Tarif/kg | Prix calculé |
|---|---:|---:|
| 15 kg | 750 | 11 250 FCFA |
| 18 kg | 750 | 13 500 FCFA |
| 20 kg | 750 | 15 000 FCFA |
| 25 kg | 750 | 18 750 FCFA |

Ces exemples sont calculés dynamiquement depuis la valeur saisie.

Ne jamais enregistrer ces aperçus comme des tarifs fixes par format.

Lorsqu'un tarif est absent, afficher clairement :

`Tarif non configuré — vente impossible.`

Le propriétaire doit obligatoirement publier un tarif avant d'autoriser la vente du poisson concerné.

---

# PARTIE 7 — CIRCUIT FOURNISSEURS ET RÉCEPTION À L'ENTREPÔT CENTRAL

## 7.1. Création d'une réception

Le responsable central choisit :

- Fournisseur.
- Date de livraison.
- Référence du bordereau.
- Document justificatif.
- Type de poisson.
- Nombre de cartons reçus.
- Poids réel de chaque carton.
- Coût d'achat par carton.
- Observations.

La saisie doit être organisée par type de poisson.

Chaque carton doit être individualisé.

Exemple :

Réception REC-2027-000001.

Fournisseur : Pêcherie A.

| Référence | Poisson | Poids réel | Coût d'achat |
|---|---|---:|---:|
| CRT-001 | Tilapia | 15 kg | 9 000 FCFA |
| CRT-002 | Tilapia | 18 kg | 10 000 FCFA |
| CRT-003 | Maquereau | 25 kg | 12 000 FCFA |

Créer une référence physique unique pour chaque carton.

Ne jamais considérer une simple quantité agrégée comme un remplacement de l'identité physique du carton.

## 7.2. Validation par le propriétaire

À l'enregistrement, la réception prend le statut :

`PENDING_OWNER_VALIDATION`

Aucun stock disponible ne doit être créé avant validation.

Le propriétaire consulte :

- Le fournisseur.
- Le bordereau.
- Les quantités.
- Les poids.
- Les coûts.
- Les éventuelles anomalies.

À la validation :

Dans une seule transaction PostgreSQL :

1. Vérifier les droits du propriétaire.
2. Verrouiller la réception.
3. Vérifier son statut.
4. Revalider les produits et les cartons.
5. Créer les lots d'inventaire.
6. Créer les cartons physiques.
7. Enregistrer leurs poids réels.
8. Calculer les coûts.
9. Augmenter les soldes de l'entrepôt central.
10. Créer les mouvements de stock.
11. Enregistrer l'événement de validation.
12. Enregistrer l'audit.
13. Envoyer une notification.

Si une étape échoue, annuler toute la transaction.

Une réception validée ne doit pas pouvoir être validée une deuxième fois.

Un refus ne crée aucun stock.

## 7.3. Gestion documentaire

Réutiliser le système existant de documents fournisseurs et de bordereaux.

Conserver :
- Le document original.
- La date de réception.
- Le fournisseur.
- L'identifiant de réception.
- Le valideur.
- L'historique des événements.

Ne pas casser les fonctions de PDF et les pièces justificatives existantes.

---

# PARTIE 8 — INVENTAIRE CENTRAL ET STOCK PHYSIQUE

L'entrepôt central est le lieu de conservation et de distribution des cartons.

L'inventaire doit distinguer :

- Le nombre de cartons disponibles.
- Le poids réel total disponible.
- Le nombre de cartons réservés.
- Le nombre de cartons en transit.
- Le nombre de cartons endommagés.
- Le nombre de cartons vendus.

Ces informations ne doivent jamais être déduites les unes des autres par approximation.

## 8.1. Règles

Un carton est une ligne identifiable.

Le poids réel provient de `inventory_cartons.net_weight_grams`.

Le stock agrégé peut être conservé dans `stock_balances`, mais il constitue une projection transactionnellement maintenue de l'état physique.

Créer ou renforcer un service centralisé de synthèse :

`getCartonStockSummary()`

Il doit fournir :

- Nombre de cartons.
- Poids total.
- Valeur commerciale théorique.
- Coût d'acquisition total.
- Répartition par type de poisson.
- Répartition par établissement.
- Répartition par statut.
- Répartition par date de réception.

Les montants théoriques ne doivent jamais être confondus avec le chiffre d'affaires encaissé.

## 8.2. Inventaire physique

Lors d'un inventaire :

- L'utilisateur sélectionne le type de poisson.
- Il consulte les cartons enregistrés.
- Il vérifie leur présence.
- Il confirme leur référence et leur poids.
- Il signale les écarts.

Une correction doit créer un mouvement d'ajustement audité.

Ne jamais écraser silencieusement le poids ou le stock historique.

Les différences entre stock physique et stock informatique sont soumises aux autorisations définies.

---

# PARTIE 9 — APPROVISIONNEMENT ET TRANSFERTS VERS LES BOUTIQUES

Le propriétaire doit garder le contrôle des approvisionnements.

Le responsable central peut préparer une proposition, mais le transfert commercial vers une boutique doit être autorisé par le propriétaire.

## 9.1. Demande d'approvisionnement

Une demande indique :

- Boutique destinataire.
- Type de poisson.
- Nombre de cartons souhaités.
- Cartons éventuellement identifiés.
- Niveau d'urgence.
- Motif.

L'interface propriétaire présente les besoins des boutiques et le stock disponible au central.

## 9.2. Approbation

Le propriétaire :

1. Consulte la demande.
2. Consulte le stock physique du central.
3. Sélectionne les cartons disponibles.
4. Confirme la quantité.
5. Valide l'approvisionnement.

La sélection doit porter sur les identifiants physiques des cartons, jamais sur une conversion abstraite de poids.

## 9.3. Expédition

L'expédition doit être atomique.

Dans une transaction :

1. Verrouiller les cartons sélectionnés.
2. Vérifier leur statut.
3. Vérifier leur emplacement.
4. Vérifier qu'ils appartiennent à l'organisation.
5. Vérifier leur disponibilité.
6. Vérifier leur poids.
7. Les réserver si nécessaire.
8. Les passer en `IN_TRANSIT`.
9. Enregistrer leur transfert.
10. Enregistrer les mouvements de stock.
11. Actualiser les soldes en quantité et en poids.
12. Enregistrer les événements.
13. Notifier la boutique.

Chaque carton conserve son identifiant, sa référence, son poids réel et ses données d'origine.

## 9.4. Réception boutique

Le vendeur ou responsable de boutique consulte le transfert.

Il doit confirmer la réception physique.

La réception permet de vérifier :
- Les références.
- Le nombre de cartons.
- Le type de poisson.
- Les éventuelles anomalies.
- Le poids conservé.

Les cartons reçus deviennent `IN_STOCK` dans la boutique.

Les quantités non reçues restent identifiées comme anomalies en transit et sont soumises au propriétaire.

Un transfert ne doit jamais augmenter artificiellement le stock disponible de deux établissements simultanément.

La même opération ne peut être reçue deux fois.

---

# PARTIE 10 — SYSTÈME DE REMISES SUR CARTONS PHYSIQUES

C'est le deuxième grand moteur commercial de la nouvelle architecture.

La remise ne doit plus fonctionner comme une promotion générale par produit ou par catégorie.

Elle doit être attachée à des cartons physiques sélectionnés individuellement.

## 10.1. Objectif

Le propriétaire souhaite écouler certains cartons spécifiques.

Exemple :

Deux cartons de maquereau de 25 kg se trouvent dans la boutique B.

Il veut accorder une remise de 10 % sur ces deux cartons uniquement.

Il ouvre :

**Propriétaire → Stocks → Maquereau → Boutique B**

Il sélectionne les deux cartons.

Il clique sur :

`Appliquer une remise`

Il choisit :

- Pourcentage.
- Ou montant fixe par carton.
- Motif.
- Date de début.
- Date de fin facultative.

Il confirme.

Le système enregistre la remise et actualise immédiatement les informations commerciales de la boutique B.

Les autres cartons de maquereau ne sont pas affectés.

La boutique A n'est pas affectée.

## 10.2. Deux situations d'affectation

### Situation A — Cartons déjà présents dans une boutique

Si les cartons sélectionnés appartiennent à la boutique B :

- Le propriétaire applique la remise.
- `target_site_id` correspond à la boutique B.
- Les vendeurs de B voient immédiatement le prix remisé.
- Les autres établissements ne voient pas cette offre comme applicable.

### Situation B — Cartons encore dans l'entrepôt central

Si le propriétaire sélectionne des cartons situés dans l'entrepôt central, il doit obligatoirement choisir la boutique destinataire.

La remise est alors préaffectée à ces cartons et à cette boutique.

La remise ne devient commercialement applicable que lorsque les cartons atteignent la boutique cible.

Le système doit empêcher leur transfert vers une autre boutique sans modification explicite de l'affectation autorisée par le propriétaire.

La remise et son historique suivent toujours l'identifiant physique du carton.

## 10.3. Modèle de données des remises

Créer un modèle dédié, par exemple :

### `carton_discount_batches`

Cette table représente une opération de remise créée par le propriétaire.

Champs recommandés :

- `id`
- `organization_id`
- `name`
- `reason`
- `discount_type`
- `discount_value`
- `source_site_id`
- `target_site_id`
- `starts_at`
- `ends_at`
- `status`
- `created_by`
- `created_at`
- `updated_at`

Types de remise :

- `PERCENTAGE`
- `FIXED_AMOUNT`

Statuts :

- `DRAFT`
- `ACTIVE`
- `PENDING_DESTINATION`
- `PARTIALLY_CONSUMED`
- `CONSUMED`
- `STOPPED`
- `EXPIRED`

### `carton_discount_assignments`

Cette table lie une remise aux cartons physiques concernés.

Champs recommandés :

- `id`
- `organization_id`
- `discount_batch_id`
- `inventory_carton_id`
- `target_site_id`
- `status`
- `applied_at`
- `consumed_at`
- `cancelled_at`
- `created_at`

Ajouter les contraintes et index nécessaires pour garantir qu'un carton ne possède jamais deux remises actives incompatibles.

Une remise peut porter sur plusieurs cartons, mais chaque affectation doit être traçable individuellement.

## 10.4. Algorithme de remise

Calculer d'abord le prix normal du carton.

`prix_normal = round(poids_grammes × tarif_kg / 1000)`

Pour une remise en pourcentage :

`remise = round(prix_normal × pourcentage / 100)`

Pour une remise fixe :

`remise = min(montant_fixe_par_carton, prix_normal)`

Puis :

`prix_final = prix_normal - remise`

Le résultat doit toujours être supérieur ou égal à zéro.

Le montant fixe doit être explicitement présenté comme un montant de remise par carton. Ne pas le confondre avec un montant global à répartir sur plusieurs cartons.

## 10.5. Exemple

Maquereau : 300 FCFA/kg.

Carton physique : 25 kg.

Prix normal :

`25 × 300 = 7 500 FCFA`

Remise : 10 %.

`7 500 × 10 / 100 = 750 FCFA`

Prix final :

`7 500 - 750 = 6 750 FCFA`

Le prix du carton B dans la boutique cible passe automatiquement à 6 750 FCFA.

Le prix du carton A reste inchangé.

## 10.6. Validation d'une remise

Lors de la création :

1. Vérifier que l'acteur est OWNER.
2. Verrouiller les cartons.
3. Vérifier leur appartenance à l'organisation.
4. Vérifier qu'ils ne sont ni vendus, ni endommagés, ni réservés de manière incompatible.
5. Vérifier que leur poids est vérifié.
6. Vérifier que le tarif normal est disponible.
7. Vérifier la boutique cible.
8. Vérifier l'absence d'une autre remise active incompatible.
9. Enregistrer la remise et ses affectations.
10. Enregistrer les événements d'audit.
11. Notifier les boutiques concernées.

L'ensemble doit être transactionnel.

## 10.7. Consommation de la remise

Pendant la vente :

- Le POS identifie le carton.
- Le serveur retrouve sa remise.
- Il vérifie le statut et la période.
- Il vérifie la boutique cible.
- Il calcule le prix normal.
- Il calcule la remise.
- Il calcule le prix final.
- Il consomme l'affectation de remise dans la même transaction que la vente.

Un carton ne doit jamais bénéficier deux fois de la même remise.

Après vente, la remise reste historiquement traçable mais n'est plus disponible.

En cas d'annulation ou de remboursement conforme, ne restaurer une affectation que selon les règles explicites du processus de retour.

## 10.8. Mise à jour automatique du frontend

La remise doit apparaître dans :

- Le stock propriétaire.
- La fiche du carton.
- Le stock de la boutique cible.
- Le POS.
- Le ticket.
- Les détails de vente.
- Les analyses des remises accordées.

Le vendeur ne peut jamais saisir ou modifier le prix remisé.

Le serveur reste seul responsable du calcul final.

Mettre à jour les données du frontend à partir des données persistées du serveur, via le snapshot existant ou une invalidation contrôlée du cache.

Ne pas faire dépendre l'application d'une modification locale de React uniquement.

---

# PARTIE 11 — NOUVEAU POINT DE VENTE (POS)

Le POS doit être exclusivement consacré à la vente des cartons.

Réutiliser les composants visuels utiles du POS existant, mais supprimer l'ancien parcours commercial.

## 11.1. Affichage des cartons

Présenter les cartons disponibles par type de poisson.

Exemple :

**Tilapia**

Tarif de référence : 750 FCFA/kg.

| Référence | Poids réel | Prix normal | Remise | Prix final |
|---|---:|---:|---:|---:|
| CRT-001 | 15 kg | 11 250 | 0 | 11 250 |
| CRT-002 | 18 kg | 13 500 | 10 % | 12 150 |
| CRT-003 | 20 kg | 15 000 | 0 | 15 000 |

Chaque carton possède une carte sélectionnable.

Afficher clairement :

- Sa référence.
- Son type de poisson.
- Son poids réel.
- Son prix normal.
- Sa remise éventuelle.
- Son prix final.
- Son état de disponibilité.

## 11.2. Constitution du panier

Le vendeur peut :

- Sélectionner un carton.
- Sélectionner plusieurs cartons.
- Retirer un carton du panier.
- Voir le sous-total.
- Voir le total des remises.
- Voir le montant net à payer.

Le panier ne contient que des identifiants de cartons physiques.

Il ne doit jamais accepter une saisie libre de poids ou de prix.

## 11.3. Encaissement

Conserver les moyens de paiement existants :

- Espèces.
- Mobile Money.

Avant validation :

Le backend contrôle que :
- La caisse est ouverte.
- La boutique correspond au vendeur.
- Chaque carton existe.
- Chaque carton appartient à la boutique.
- Chaque carton est disponible.
- Chaque carton possède un poids validé.
- Chaque carton possède un tarif applicable.
- Chaque remise est toujours valable.
- Les totaux sont recalculés par le serveur.

Dans une transaction atomique :

1. Verrouiller la session de caisse.
2. Verrouiller tous les cartons.
3. Recalculer tous les prix.
4. Recalculer les remises.
5. Vérifier les disponibilités.
6. Créer la vente.
7. Créer les lignes.
8. Créer les allocations carton → vente.
9. Marquer les cartons vendus.
10. Enregistrer les mouvements.
11. Mettre à jour les lots et les soldes.
12. Enregistrer le paiement.
13. Enregistrer le mouvement de caisse.
14. Mettre à jour les totaux financiers.
15. Consommer les remises.
16. Générer les événements.
17. Enregistrer l'audit.

En cas d'échec, annuler la totalité.

L'idempotence existante doit être conservée.

Une requête répétée ne doit jamais créer deux ventes ni deux encaissements.

## 11.4. Ticket de vente

Le ticket doit présenter :

- Référence de vente.
- Date et heure.
- Boutique.
- Vendeur.
- Type de poisson.
- Référence de chaque carton.
- Poids réel de chaque carton.
- Tarif/kg appliqué.
- Prix normal.
- Remise éventuelle.
- Prix final.
- Total encaissé.
- Moyen de paiement.

Conserver les fonctions d'impression thermique, PDF et partage.

---

# PARTIE 12 — BASE DE DONNÉES : INVARIANTS À IMPOSER

Le modèle relationnel doit garantir autant que possible les règles métier indépendamment du frontend.

Prévoir notamment :

1. Référence physique unique par carton et par organisation.
2. Poids strictement positif.
3. Vente uniquement de cartons entiers.
4. Un carton ne peut pas avoir deux ventes actives.
5. Un carton ne peut pas être vendu depuis deux boutiques.
6. Un carton doit appartenir à l'organisation de la vente.
7. Un carton doit être disponible dans la boutique vendeuse.
8. Un tarif applicable doit exister.
9. Une remise ne peut s'appliquer qu'à un carton ciblé.
10. Une remise ne peut être consommée deux fois.
11. Une réception ne peut être validée deux fois.
12. Un transfert ne peut être expédié ou reçu deux fois.
13. Les stocks ne peuvent pas devenir négatifs.
14. Les montants financiers ne peuvent pas être négatifs.
15. Les journaux financiers et mouvements historiques doivent rester traçables.

Utiliser :
- Contraintes `CHECK`.
- Clés étrangères adaptées.
- Index uniques.
- Index partiels.
- Verrouillages transactionnels.
- Transactions PostgreSQL.
- Clés d'idempotence.
- Journaux d'événements immuables.

Quand une contrainte ne peut pas être exprimée directement dans un `CHECK`, utiliser une stratégie transactionnelle ou un mécanisme PostgreSQL approprié.

Éviter les contraintes artificiellement complexes qui nuiraient aux performances ou empêcheraient une migration sécurisée.

---

# PARTIE 13 — MIGRATION DEPUIS L'ARCHITECTURE EXISTANTE

Le dépôt contient déjà plusieurs évolutions cartons, notamment les migrations jusqu'à `0023` et la migration `0022_carton_physical_kg.sql`.

Ne pas créer une deuxième architecture en parallèle sans nécessité.

Réutiliser les tables et services qui satisfont déjà les objectifs.

## 13.1. Migrations

Préparer les nouvelles migrations après la dernière migration effectivement présente et appliquée.

Vérifier impérativement :
- `drizzle/meta/_journal.json`
- Les snapshots Drizzle existants.
- Les migrations SQL.
- Le schéma réel de la base cible.
- L'état des migrations réellement appliquées en production.

Ne pas supposer que le numéro présent dans le dépôt prouve qu'une migration a été exécutée en production.

Produire une migration additive et contrôlée pour :
- Le modèle des remises par carton.
- La provenance du poids réel.
- Le durcissement des contraintes carton.
- La suppression des chemins commerciaux historiques.
- L'archivage des anciennes données commerciales.
- Le nouveau modèle de stock et de transfert si nécessaire.

Ne jamais réinitialiser la base de production pour faciliter la refonte.

## 13.2. Bascule définitive

La bascule ne doit pas dépendre d'une activation manuelle du POS carton pour chaque boutique.

Le nouveau modèle s'applique à toutes les boutiques.

Supprimer progressivement :
- Le commutateur historique d'activation par boutique.
- L'ancien POS de secours.
- L'ancien service de vente.
- Les possibilités de retour aux anciennes ventes.
- Les anciennes fonctions de tarification concurrentes.

Si des éléments historiques restent nécessaires pour consulter les opérations passées, les isoler dans une couche d'archive en lecture seule.

Aucune opération commerciale nouvelle ne doit pouvoir passer par cette couche.

## 13.3. Contrôle des données avant bascule

Avant de retirer les anciennes tables et colonnes :

- Identifier les stocks existants.
- Identifier les lots existants.
- Identifier les cartons physiques déjà créés.
- Distinguer poids réels et poids estimés.
- Réconcilier les quantités.
- Identifier les ventes historiques.
- Vérifier les transferts en cours.
- Vérifier les remises existantes.
- Vérifier les références étrangères.

Produire un rapport de pré-migration.

Si un stock ancien ne peut pas être réconcilié avec certitude, le signaler et bloquer sa commercialisation jusqu'à régularisation.

Ne jamais inventer un poids pour réussir artificiellement le backfill.

---

# PARTIE 14 — REFONTE DES TYPES ET COMMANDES SERVEUR

## 14.1. Types TypeScript

Remplacer le modèle multi-unités par un modèle commercial exclusivement carton.

Définir des types explicites pour :

- `Product`
- `InventoryCarton`
- `CartonStockSummary`
- `ProductKgPriceVersion`
- `CartonDiscountBatch`
- `CartonDiscountAssignment`
- `SupplierReceipt`
- `StockTransfer`
- `CartonSale`
- `SaleCartonAllocation`
- `CartonMovement`

Créer un type de quantité commerciale exclusivement carton.

Le poids reste exprimé dans un champ distinct en grammes.

Ne pas utiliser un même nombre pour représenter alternativement un poids ou une quantité de cartons.

## 14.2. Commandes métier

Examiner `src/server/services/commands.ts`.

Créer ou adapter les commandes nécessaires, par exemple :

- `CREATE_PRODUCT`
- `UPDATE_PRODUCT`
- `SET_PRODUCT_KG_PRICE`
- `RECORD_SUPPLIER_RECEIPT`
- `VALIDATE_SUPPLIER_RECEIPT`
- `REJECT_SUPPLIER_RECEIPT`
- `CREATE_STOCK_COUNT`
- `VALIDATE_STOCK_COUNT`
- `CREATE_REPLENISHMENT_REQUEST`
- `APPROVE_REPLENISHMENT`
- `DISPATCH_TRANSFER`
- `RECEIVE_TRANSFER`
- `ASSIGN_CARTON_DISCOUNT`
- `CANCEL_CARTON_DISCOUNT`
- `CREATE_CARTON_SALE`
- `REFUND_CARTON_SALE`

Ne pas exposer des fonctions génériques capables de contourner les validations métier.

Chaque commande doit utiliser :
- Un schéma Zod strict.
- Une vérification de permission.
- Une validation de l'organisation.
- Une validation du site.
- Une transaction adaptée.
- Une journalisation.

Ne jamais faire confiance aux prix calculés par le client.

---

# PARTIE 15 — NOUVEAU SNAPSHOT ET SYNCHRONISATION FRONTEND

Examiner `src/server/dal/snapshot.ts`.

Ce fichier est central : il doit refléter le nouveau modèle sans exposer les anciennes données opérationnelles aux interfaces actives.

Le propriétaire doit recevoir :
- Catalogue des poissons.
- Tarifs/kg.
- Historique des tarifs.
- Inventaire central.
- Inventaires des boutiques.
- Cartons physiques.
- Remises.
- Affectations de remises.
- Transferts.
- Réceptions fournisseurs.
- Analyses financières.

Le responsable central doit recevoir :
- Son inventaire.
- Les cartons disponibles au central.
- Les réceptions.
- Les bordereaux autorisés.
- Les demandes d'approvisionnement.
- Les transferts.

Le vendeur doit recevoir :
- Les cartons de sa boutique.
- Les tarifs applicables.
- Les remises affectées à sa boutique.
- Les transferts destinés à sa boutique.
- Les ventes autorisées.
- Les données de caisse autorisées.

La restriction doit être imposée côté serveur avant la transmission des données.

Un vendeur ne doit jamais recevoir l'inventaire confidentiel d'une autre boutique.

Ne pas compter sur le filtrage visuel de React pour protéger les informations.

---

# PARTIE 16 — REFONTE DES ÉCRANS

Conserver l'identité visuelle professionnelle de PoissonneriePro CI.

Ne pas créer des écrans surchargés.

L'application doit rester fluide sur mobile, tablette et ordinateur.

## 16.1. Catalogue propriétaire

Simplifier la création d'un poisson :

- Nom.
- Catégorie.
- Référence.
- Image.
- Description.
- Statut.

Le tarif/kg est configuré dans le module tarifaire.

Ne plus demander des anciens champs commerciaux inutiles.

## 16.2. Écran de tarification

Une carte par poisson.

Afficher clairement le tarif FCFA/kg, la date d'effet et l'historique.

Prévisualiser automatiquement le montant de cartons de différents poids.

## 16.3. Écran inventaire central

Créer une interface avec filtres :

- Type de poisson.
- Référence du carton.
- Plage de poids.
- Fournisseur.
- Date de réception.
- Statut.

Afficher le nombre de cartons, le poids réel total, la valeur commerciale calculée et le coût d'acquisition.

Ajouter une action permettant de sélectionner plusieurs cartons et d'appliquer une remise.

## 16.4. Écran des remises

Page ou section propriétaire :

**Gestion des remises par carton**

Organiser l'écran en trois éléments :

1. Filtres par établissement et type de poisson.
2. Liste sélectionnable des cartons physiques.
3. Panneau d'application de la remise.

L'utilisateur doit immédiatement comprendre quels cartons sont ciblés et dans quelle boutique le prix remisé sera applicable.

Afficher un aperçu avant confirmation.

Créer une liste d'historique des opérations de remise.

## 16.5. Écran boutique

Présenter les cartons réellement disponibles.

Afficher les cartons remisés de manière visible, sans confusion avec les autres cartons.

Un clic sur un carton permet de consulter :
- Son poids réel.
- Son prix normal.
- Sa remise.
- Son prix final.

## 16.6. POS

Créer une interface orientée sélection de cartons, panier et encaissement.

Éliminer les anciens panneaux de saisie de poids commercial.

La vente doit être intuitive : sélectionner des cartons, consulter le total, choisir le paiement, encaisser.

---

# PARTIE 17 — AUTOMATISATION ET COHÉRENCE DES FLUX

L'objectif est d'éviter les interventions manuelles inutiles.

Mettre en place les automatismes suivants :

| Événement | Action automatique |
|---|---|
| Réception validée | Création des cartons et actualisation du stock central |
| Tarif modifié | Actualisation des montants calculés |
| Transfert approuvé | Réservation des cartons concernés |
| Transfert expédié | Passage en transit |
| Transfert reçu | Actualisation du stock boutique |
| Remise validée | Création des affectations et notification de la boutique |
| Carton vendu | Sortie du stock et consommation de sa remise |
| Vente encaissée | Actualisation de la caisse et de l'historique |
| Remboursement validé | Opération inverse autorisée et tracée |
| Stock bas | Notification du propriétaire et du central |
| Carton endommagé | Blocage immédiat de la vente |

Toutes ces opérations doivent utiliser le même modèle de données.

Il faut éviter les logiques dupliquées entre POS, dashboard et services métier.

Créer des services métier réutilisables, des fonctions de calcul pures et des opérations transactionnelles clairement délimitées.

---

# PARTIE 18 — COÛTS, MARGES ET ANALYSES FINANCIÈRES

Le nouveau modèle ne doit pas seulement permettre de vendre.

Il doit assurer un calcul fiable de la rentabilité.

Pour chaque carton vendu, conserver :

- Le prix/kg appliqué.
- La version tarifaire.
- Le poids réel.
- Le prix normal calculé.
- La remise réellement accordée.
- Le prix final.
- Le coût d'acquisition.
- La marge brute.

Formule :

`Marge brute carton = Prix final encaissé - Coût d'acquisition du carton`

La valorisation des stocks doit reposer sur les coûts réels des lots.

Ne pas calculer la marge en utilisant le prix d'achat théorique ou une moyenne arbitraire lorsque le lot réel est connu.

Les tableaux de bord doivent permettre de connaître :

- Nombre de cartons vendus.
- Poids vendu.
- Chiffre d'affaires.
- Total des remises.
- Coût des cartons vendus.
- Marge brute.
- Résultat par type de poisson.
- Résultat par boutique.
- Rotation des stocks.
- Cartons les plus anciens.
- Cartons remisés encore disponibles.
- Valeur commerciale théorique du stock.

Ne jamais assimiler la valeur théorique du stock au chiffre d'affaires.

Les remboursements doivent être distingués des ventes et des encaissements.

---

# PARTIE 19 — SÉCURITÉ ET INTÉGRITÉ TRANSACTIONNELLE

La sécurité métier est prioritaire.

Vérifier toutes les permissions dans les services serveur.

Les contrôles de sécurité doivent couvrir :

- `organization_id`.
- `site_id`.
- Utilisateur actif.
- Rôle.
- Attribution du site.
- Identité du carton.
- Statut physique.
- Autorité tarifaire.
- Autorité de remise.
- Identité de la caisse.

Un identifiant transmis par le navigateur ne constitue jamais une autorisation.

Utiliser des verrous `FOR UPDATE` lorsque plusieurs utilisateurs peuvent agir sur les mêmes cartons.

Ordre de verrouillage déterministe pour réduire les deadlocks.

Les opérations sensibles doivent être idempotentes.

Ne pas utiliser de simple comparaison frontend pour déterminer qu'un carton est disponible.

Ne pas permettre qu'un utilisateur puisse vendre un carton déjà sélectionné par un autre vendeur.

Ne pas mettre à jour des stocks par addition ou soustraction côté client.

Toutes les modifications de stock doivent passer par les services métier centralisés.

---

# PARTIE 20 — TESTS OBLIGATOIRES

Étendre les suites Vitest, PGlite et Playwright existantes.

Les tests doivent vérifier les comportements métier réels, pas seulement la présence des composants.

## 20.1. Tests de tarification

- 15 kg × 750 FCFA/kg = 11 250 FCFA.
- 20 kg × 750 FCFA/kg = 15 000 FCFA.
- 25 kg × 300 FCFA/kg = 7 500 FCFA.
- Plusieurs cartons de poids différents.
- Arrondis déterministes.
- Tarif absent.
- Tarif nul.
- Tarif négatif.
- Poids invalide.
- Nouveau tarif sans modification des ventes historiques.

## 20.2. Tests réception

- Réception enregistrée mais non validée : aucun stock créé.
- Réception validée : cartons créés.
- Chaque carton reçoit un identifiant unique.
- Chaque carton possède son poids réel.
- Réception répétée : aucune duplication.
- Réception refusée : aucun stock créé.
- Bordereau conservé.
- Utilisateur non autorisé : refus.

## 20.3. Tests transferts

- Expédition des cartons sélectionnés.
- Conservation de leur poids.
- Conservation du fournisseur d'origine.
- Passage en transit.
- Réception boutique.
- Double réception refusée.
- Mauvaise boutique refusée.
- Transfert partiel correctement géré.
- Quantité impossible refusée.
- Stock jamais négatif.

## 20.4. Tests remises

- Remise fixe.
- Remise en pourcentage.
- Remise sur un seul carton.
- Remise sur plusieurs cartons.
- Remise sur les cartons d'une seule boutique.
- Remise préaffectée depuis l'entrepôt central.
- Refus d'affectation à la mauvaise boutique.
- Refus de deux remises incompatibles.
- Remise expirée.
- Remise annulée.
- Remise consommée une seule fois.
- Remise qui suit le carton pendant un transfert autorisé.
- Prix normal et prix final correctement enregistrés.
- Un carton voisin non sélectionné reste au prix normal.

## 20.5. Tests POS

- Vente d'un carton.
- Vente de plusieurs cartons.
- Carton absent.
- Carton endommagé.
- Carton déjà vendu.
- Carton réservé.
- Carton appartenant à une autre boutique.
- Tarif manquant.
- Remise modifiée avant encaissement.
- Double soumission.
- Caisse fermée.
- Paiement en espèces.
- Paiement Mobile Money.
- Stock et caisse cohérents après vente.

## 20.6. Tests de sécurité

Vérifier explicitement que :

- Boutique A ne peut pas consulter les cartons de B.
- Boutique A ne peut pas vendre les cartons de B.
- Boutique A ne peut pas utiliser une remise réservée à B.
- Un responsable central ne peut pas publier un tarif.
- Un responsable central ne peut pas appliquer une remise.
- Un vendeur ne peut pas créer une remise.
- Un vendeur ne peut pas modifier le poids d'un carton.
- Un identifiant d'une autre organisation est toujours refusé.

## 20.7. Tests de non-régression

Conserver et adapter les tests concernant :
- Authentification.
- Gestion des rôles.
- Fournisseurs.
- Documents.
- Comptes fournisseurs.
- Caisse.
- Dépenses.
- Messages.
- Notifications.
- Audit.
- PDF.
- Impression thermique.
- Exports.

Ne supprimer un test existant que lorsque son scénario est devenu réellement obsolète et qu'un test correspondant du nouveau modèle existe.

---

# PARTIE 21 — ORDRE D'EXÉCUTION DE LA REFACTURATION

Ne pas réaliser toute la refonte dans un seul changement massif.

Organiser le travail en phases indépendantes et validées.

## PHASE 0 — Audit et baseline

Livrables :
- Cartographie des modules.
- Recherche exhaustive des anciennes unités et dépendances.
- État des migrations.
- État des données.
- Liste des composants à conserver.
- Liste des fichiers à modifier.
- Baseline des tests.
- Risques identifiés.

Aucune modification métier avant cette étape.

## PHASE 1 — Nouveau modèle de données

- Évolution des schémas.
- Contraintes.
- Cartons physiques.
- Provenance des poids.
- Tarifs versionnés.
- Modèle des remises.
- Archivage historique.
- Migration SQL.

Valider les migrations sur une base de test.

## PHASE 2 — Tarification et calculs

- Fonction centrale de calcul.
- Gestion des versions tarifaires.
- Interface propriétaire.
- Tests de calcul.
- Exposition au snapshot.

Aucun prix saisi par le vendeur.

## PHASE 3 — Réceptions et inventaire

- Réception fournisseur.
- Validation propriétaire.
- Individualisation des cartons.
- Gestion des poids.
- Traçabilité des lots.
- Inventaire central.
- Réconciliation physique.

## PHASE 4 — Approvisionnement et transferts

- Commandes boutique.
- Approbation propriétaire.
- Sélection physique.
- Expédition.
- Réception.
- Gestion des anomalies.
- Mise à jour des agrégats.

## PHASE 5 — Moteur de remises par carton

- Modèle de données.
- Services de création.
- Affectation physique.
- Affectation à la boutique.
- Annulation.
- Expiration.
- Notifications.
- Intégration POS.

## PHASE 6 — POS et encaissement

- Suppression des anciens modes.
- Sélection de cartons.
- Panier.
- Calcul serveur.
- Validation des remises.
- Encaissement.
- Ticket.
- Idempotence.

## PHASE 7 — Finance et reporting

- Coûts de revient.
- Marges.
- Chiffre d'affaires.
- Remises.
- Historique.
- Analyses par produit et boutique.

## PHASE 8 — Suppression définitive des anciens parcours

- Suppression des chemins de vente historiques actifs.
- Suppression des anciens types commerciaux actifs.
- Suppression des anciennes interfaces.
- Suppression des anciennes commandes.
- Retrait des bascules par boutique.
- Nettoyage des types, validations et utilitaires.
- Archivage final.
- Vérification des références restantes.

## PHASE 9 — Validation finale

Exécuter :

`npm run lint`

`npm test`

`npm run build`

`npm run e2e`

Exécuter également les contrôles de base de données et les tests de migration.

Ne pas déclarer le travail terminé si les migrations, les tests ou le build échouent.

---

# PARTIE 22 — CRITÈRES D'ACCEPTATION FINAUX

La refonte est considérée comme achevée uniquement lorsque les conditions suivantes sont réunies.

### Modèle commercial

- Le carton est l'unique unité commerciale.
- Le carton est indivisible.
- Aucun POS ne permet une ancienne vente.
- Le kilogramme est uniquement un facteur de calcul.
- Chaque carton possède une identité physique propre.

### Tarification

- Le propriétaire définit le tarif/kg par poisson.
- Le prix de chaque carton est calculé avec son poids réel.
- Aucun prix de vente fixe par format ne vient concurrencer ce tarif.
- Les anciennes ventes gardent leurs instantanés financiers.

### Logistique

- Les fournisseurs livrent des cartons.
- L'entrepôt central reçoit et inventorie les cartons.
- Le propriétaire valide les réceptions.
- Les transferts déplacent des cartons physiques identifiés.
- Les boutiques reçoivent les cartons réellement expédiés.

### Remises

- Le propriétaire sélectionne des cartons précis.
- Il applique une remise fixe par carton ou en pourcentage.
- Il définit la boutique cible.
- Une remise ne touche jamais un carton non sélectionné.
- Une remise est automatiquement visible dans la boutique autorisée.
- Le POS recalcule et valide la remise côté serveur.

### Ventes

- Le vendeur sélectionne les cartons disponibles.
- Le système recalcule les prix.
- La vente, le stock et la caisse sont synchronisés.
- Les doublons sont empêchés.
- Chaque vente conserve ses preuves physiques et financières.

### Sécurité

- Chaque rôle possède uniquement ses droits.
- Les boutiques sont strictement isolées.
- Aucun contrôle de prix ou de disponibilité ne dépend uniquement du frontend.
- Toutes les opérations critiques sont transactionnelles.

### Qualité

- Migrations documentées.
- Données historiques conservées.
- Aucune donnée de production supprimée arbitrairement.
- Tests métier complets.
- TypeScript validé.
- Build de production réussi.
- Parcours E2E validés.

---

# PARTIE 23 — RÈGLES DE TRAVAIL IMPÉRATIVES POUR L'AGENT IA

Tu dois travailler directement sur le code existant.

Ne produis pas simplement une architecture théorique.

Tu dois réellement :
- Explorer le dépôt.
- Lire les fichiers concernés.
- Comprendre les dépendances.
- Modifier les services.
- Créer les migrations.
- Mettre à jour les types.
- Mettre à jour les interfaces.
- Ajouter les tests.
- Exécuter les commandes de validation.
- Corriger les régressions.

Respecter les principes suivants :

1. Ne pas reconstruire arbitrairement toute l'application.
2. Ne pas remplacer un service fonctionnel sans justification.
3. Ne pas introduire une deuxième source de vérité pour les stocks.
4. Ne pas dupliquer les formules de calcul.
5. Ne pas faire confiance aux données financières du frontend.
6. Ne pas contourner les permissions.
7. Ne pas supprimer les historiques nécessaires.
8. Ne pas utiliser de valeurs fictives en production.
9. Ne pas faire de migration destructive sans plan de sauvegarde et de retour arrière.
10. Ne pas laisser deux systèmes de vente actifs après la bascule.
11. Ne pas déclarer une phase terminée tant que ses critères d'acceptation ne sont pas satisfaits.

À chaque phase :

- Présenter les fichiers examinés.
- Expliquer les changements.
- Identifier les nouvelles migrations.
- Présenter les tests ajoutés.
- Présenter les résultats réels des tests.
- Documenter les points non résolus.

Ne jamais affirmer qu'une commande ou un test a réussi sans l'avoir exécuté.

## LIVRABLE FINAL ATTENDU

À la fin de la mission, produire :

**1. Rapport d'architecture**
- Architecture avant/après.
- Modèle relationnel final.
- Diagramme des flux opérationnels.
- Diagramme des états du carton.
- Algorithmes tarifaires et promotionnels.

**2. Rapport de migration**
- Migrations créées.
- Données archivées.
- Données réconciliées.
- Anomalies découvertes.
- Procédure de déploiement.

**3. Rapport technique**
- Liste des fichiers modifiés.
- Liste des fichiers supprimés.
- Services créés.
- Commandes créées.
- Types actualisés.
- Interfaces actualisées.

**4. Rapport de validation**
- Résultats TypeScript.
- Résultats Vitest.
- Résultats du build.
- Résultats Playwright.
- Tests de permissions.
- Tests de concurrence.
- Tests de cohérence des stocks.

**5. État final de l'application**
Démontrer le fonctionnement complet du parcours :

Fournisseur → Réception → Validation propriétaire → Stock central → Transfert autorisé → Réception boutique → Remise ciblée éventuelle → Vente carton → Encaissement → Historique → Calcul de marge.

---

## DIRECTIVE FINALE

L'objectif n'est pas de créer une simple interface de vente de cartons.

L'objectif est de faire de PoissonneriePro CI un véritable ERP de gestion commerciale et logistique des cartons de poissons, avec une cohérence absolue entre la réalité physique, les données PostgreSQL, les règles tarifaires, les remises, les boutiques et la comptabilité.

La base de données doit empêcher les opérations métier invalides.

Le backend doit centraliser les algorithmes et les autorisations.

Le frontend doit rendre les opérations simples, rapides et compréhensibles.

Le système doit automatiser tous les enchaînements possibles sans permettre qu'un automatisme contourne une validation propriétaire obligatoire.

**Priorité absolue : intégrité physique des cartons, exactitude financière, traçabilité complète et absence de régression.**
