# MASTER PROMPT — POISSONNERIEPRO CI
## Reconstruction intégrale d'un ERP professionnel de gestion de poissonnerie

**Architecture : Next.js + TypeScript + Tailwind CSS + shadcn/ui + Motion + Supabase PostgreSQL + Drizzle ORM**

**Dépôt GitHub :** `https://github.com/Colorado225/Poissonnerie_gestion.git`

---

# PARTIE 1 — IDENTITÉ DU PROJET ET MISSION

## 1.1 Présentation du projet

Tu interviens comme architecte logiciel senior, ingénieur full-stack, concepteur de systèmes ERP et spécialiste des systèmes de gestion de stocks, de ventes et de distribution.

Ta mission est de reconstruire intégralement **PoissonneriePro CI**, une application destinée à administrer une entreprise de poissonnerie organisée autour :

- D'un propriétaire.
- D'un entrepôt central.
- D'une boutique A.
- D'une boutique B.

L'entrepôt central approvisionne exclusivement les deux boutiques en marchandises.

Chaque boutique fonctionne de manière indépendante dans son activité commerciale quotidienne, mais dépend de l'entrepôt central pour son approvisionnement.

Le propriétaire conserve l'autorité décisionnelle sur l'ensemble de l'entreprise.

Le système doit lui permettre de coordonner les établissements, de contrôler les prix, de valider les réapprovisionnements, de définir les promotions, de suivre les dépenses et d'analyser les performances commerciales et financières.

L'objectif est de construire un véritable outil professionnel de pilotage d'entreprise, adapté à l'exploitation quotidienne d'une poissonnerie en Côte d'Ivoire.

## 1.2 Objectif de la reconstruction

Il ne faut pas simplement moderniser l'ancien frontend.

Il faut reconstruire le projet avec :

- Une architecture moderne et maintenable.
- Une nouvelle organisation du code.
- Une base de données Supabase (PostgreSQL) comme source unique de vérité.
- Une logique métier claire.
- Une séparation stricte des rôles.
- Un système de validation des opérations sensibles.
- Un moteur de promotions automatique.
- Une gestion centralisée des prix.
- Un suivi précis des mouvements de marchandises.
- Une gestion des charges par établissement.
- Des tableaux de bord de pilotage.
- Une interface premium, responsive et animée.

L'ancien dépôt doit être audité avant reconstruction. Les fonctionnalités métier utiles et les données historiques doivent être conservées lorsque leur valeur est confirmée.

Ne conserve pas les incohérences de l'ancienne architecture simplement pour éviter de réécrire le code.

---

# PARTIE 2 — ORGANISATION MÉTIER ET HIÉRARCHIE

## 2.1 Organisation de l'entreprise

L'entreprise possède trois établissements opérationnels :

| Établissement | Fonction |
|---|---|
| Entrepôt central | Réception, conservation, gestion et distribution des marchandises |
| Boutique A | Vente au détail |
| Boutique B | Vente au détail |

Les deux boutiques sont alimentées uniquement par l'entrepôt central.

Il existe une hiérarchie fonctionnelle précise :

```text
PROPRIÉTAIRE
    |
    | Autorité générale et décision finale
    |
    +-------------------------------+
    |                               |
RESPONSABLE CENTRAL                 |
    |                               |
    | Supervision opérationnelle    |
    |                               |
    +---------------+---------------+
                    |
          +---------+---------+
          |                   |
      BOUTIQUE A           BOUTIQUE B
       Vendeurs             Vendeurs
```

Il n'existe pas de rôle autonome de gérant de boutique dans le périmètre fonctionnel initial.

Les utilisateurs des boutiques sont des vendeurs.

## 2.2 Rôle OWNER — Propriétaire

Le propriétaire est l'administrateur principal et l'unique autorité décisionnelle de l'entreprise.

Il possède un accès total.

Il est le seul à pouvoir :

1. Créer et gérer les catégories de poissons.
2. Créer et gérer les produits.
3. Définir les pièces contenues dans chaque carton.
4. Définir les unités de gestion.
5. Fixer les prix.
6. Modifier les prix.
7. Créer et arrêter des promotions.
8. Définir les seuils de stock.
9. Autoriser les réapprovisionnements.
10. Définir les budgets et les charges.
11. Enregistrer et valider les dépenses.
12. Consulter les performances globales.
13. Consulter les marges.
14. Contrôler les caisses.
15. Consulter l'ensemble des mouvements de marchandises.
16. Gérer les utilisateurs et leurs permissions.
17. Superviser les messages et les notifications.
18. Consulter les historiques et les journaux d'audit.

Le propriétaire doit disposer d'un tableau de bord consolidé avec une possibilité d'approfondir chaque indicateur.

Aucune opération relevant exclusivement de son autorité ne doit pouvoir être exécutée par un autre rôle.

## 2.3 Rôle CENTRAL_MANAGER — Responsable de l'entrepôt central

Le responsable central est le principal collaborateur opérationnel du propriétaire.

Il supervise les opérations de l'entrepôt et coordonne les besoins des deux boutiques.

Il peut :

- Consulter le stock central.
- Enregistrer les arrivages de poissons en provenance du fournisseur.
- Enregistrer les réceptions physiques.
- Enregistrer les quantités de cartons.
- Effectuer le point journalier du stock central.
- Consulter les besoins des boutiques.
- Recevoir les alertes de stock bas.
- Vérifier la disponibilité au central.
- Proposer des quantités de réapprovisionnement.
- Préparer les livraisons autorisées.
- Enregistrer les expéditions.
- Suivre les réceptions des boutiques.
- Consulter les anomalies de transfert.
- Communiquer avec le propriétaire et les vendeurs.
- Consulter les informations opérationnelles nécessaires à son rôle.

Il ne peut jamais :

- Modifier les prix.
- Créer une promotion.
- Modifier les paramètres des cartons.
- Modifier le catalogue.
- Autoriser une demande de réapprovisionnement.
- Expédier une quantité supérieure à celle approuvée.
- Déclarer arbitrairement un ajustement définitif de stock.
- Gérer les dépenses du propriétaire.
- Accéder aux paramètres administratifs réservés au propriétaire.

**Il prépare, propose, coordonne et exécute les décisions autorisées. Il ne remplace jamais le propriétaire.**

## 2.4 Rôle SELLER — Vendeur

Chaque vendeur est rattaché à une seule boutique.

Le vendeur possède un accès très limité, conçu pour les opérations quotidiennes.

Il peut :

- Se connecter.
- Voir son établissement.
- Consulter les produits commercialisables.
- Consulter les prix applicables.
- Consulter les promotions actives.
- Enregistrer les ventes.
- Enregistrer les paiements.
- Ouvrir sa caisse.
- Fermer sa caisse.
- Consulter ses opérations.
- Consulter le stock de sa boutique en lecture seule.
- Signaler une rupture ou un manque de produit.
- Consulter ses notifications.
- Recevoir les consignes du propriétaire.

Il ne peut jamais :

- Modifier un prix.
- Créer une remise.
- Modifier le stock.
- Modifier le conditionnement.
- Créer un approvisionnement.
- Expédier un transfert.
- Valider un inventaire.
- Enregistrer une dépense.
- Consulter les marges.
- Consulter les charges.
- Modifier les paramètres de l'entreprise.
- Voir les ventes ou les caisses de l'autre boutique.

Le vendeur doit avoir une interface concentrée sur la vente et la caisse.

---

# PARTIE 3 — ARCHITECTURE TECHNIQUE OBLIGATOIRE

## 3.1 Stack technique

Utiliser exclusivement la stack suivante comme fondation :

| Couche | Technologie |
|---|---|
| Framework | Next.js App Router |
| Langage | TypeScript strict |
| Interface | React via Next.js |
| CSS | Tailwind CSS |
| Composants | shadcn/ui |
| Animations | Motion for React |
| Package animation | `motion` |
| Base de données | Supabase PostgreSQL |
| ORM | Drizzle ORM |
| Migrations | Drizzle Kit |
| Validation | Zod |
| Formulaires | React Hook Form |
| Tableaux | TanStack Table lorsque pertinent |
| Graphiques | Recharts |
| Icônes | Lucide React |
| Tests unitaires | Vitest |
| Tests navigateur | Playwright |

Utiliser des versions stables, compatibles et documentées au moment de l'installation.

Ne pas installer plusieurs bibliothèques qui remplissent exactement la même fonction.

## 3.2 Next.js App Router

Construire l'application avec App Router.

Règles :

- Server Components par défaut.
- Client Components uniquement pour les interfaces interactives.
- Accès aux données uniquement côté serveur.
- Accès à la base jamais exposé au navigateur.
- Logique métier dans une couche serveur dédiée.
- Validation Zod pour toutes les entrées.
- Autorisation côté serveur pour chaque mutation.
- DTO pour les données transmises au frontend.
- Gestion cohérente des erreurs.
- Revalidation des données après chaque mutation appropriée.

Choisir une stratégie d'accès aux données cohérente et l'appliquer à tout le projet.

Utiliser une couche DAL (Data Access Layer) comme point de contrôle des accès aux données.

Ne pas placer la logique métier dans les composants React.

## 3.3 Base de données Supabase

Supabase PostgreSQL est la source unique de vérité.

Créer des environnements distincts :

- Développement.
- Préproduction ou test.
- Production.

Variables d'environnement :

```env
DATABASE_URL=
DATABASE_URL_UNPOOLED=
AUTH_SECRET=
APP_URL=
```

`DATABASE_URL` correspond à une connexion adaptée au fonctionnement applicatif et au pooling.

`DATABASE_URL_UNPOOLED` est réservée aux opérations qui nécessitent une connexion directe, notamment certaines opérations de migration ou de maintenance.

Ne jamais stocker des secrets dans le code source.

Utiliser Drizzle ORM pour le schéma et les accès aux données.

Créer des migrations versionnées et reproductibles.

Les opérations qui impliquent plusieurs modifications métier doivent être transactionnelles.

Choisir un driver compatible avec les transactions interactives nécessaires aux opérations de stock, de caisse et de transferts. Ne pas utiliser un mode de connexion ne prenant pas en charge les transactions nécessaires (le pooler Supabase en mode transaction convient à l'application serverless).

## 3.4 Authentification

Mettre en place une authentification adaptée à Next.js et à PostgreSQL.

Avant de remplacer l'authentification éventuellement présente dans le dépôt, auditer la solution existante.

Choisir une solution maintenue et documentée, ou conserver le fournisseur existant s'il est fonctionnel et compatible avec la nouvelle architecture.

Ne jamais développer un système cryptographique d'authentification maison.

Créer un système de sessions sécurisé.

Les contrôles suivants doivent être réalisés côté serveur :

- Identité de l'utilisateur.
- Organisation.
- Rôle.
- Établissement autorisé.
- Permission requise.
- État du compte.

---

# PARTIE 4 — RÈGLES MÉTIER FONDAMENTALES

Ces règles sont prioritaires sur toute ancienne implémentation.

## 4.1 Règle absolue : aucun stock de poissons découpés

Les seuls produits opérationnels du catalogue sont les poissons d'origine.

Les poissons découpés ne doivent jamais devenir un stock, une référence commerciale ou une catégorie indépendante.

Il est interdit de créer :

- Un SKU de poisson découpé.
- Une unité `CUT`.
- Un stock de poissons découpés.
- Une quantité découpée dans un inventaire.
- Une ligne de transfert de poisson découpé.
- Une transformation de stock entier en stock découpé.
- Un modèle de vente autonome pour les poissons découpés.

Les unités reconnues sont :

- `KG`.
- `PIECE`.

Chaque produit doit avoir une unité de stock de référence définie par le propriétaire.

Une vente est effectuée dans une unité autorisée, avec une règle de décrémentation physique exacte.

Ne jamais convertir automatiquement un nombre de pièces en kilogrammes sans mesure réelle et règle validée.

Si certains produits doivent pouvoir être vendus selon deux unités, ne l'implémenter que si le contrôle du double décrément et de la traçabilité physique est parfaitement défini et testé.

Les anciennes données relatives à la découpe doivent être conservées en archive historique non opérationnelle lorsqu'elles sont nécessaires. Elles ne doivent jamais être converties automatiquement en stock disponible.

## 4.2 Un carton n'est pas un produit

Le carton est une unité de conditionnement et de logistique.

Le produit réel reste le poisson d'origine.

Le propriétaire configure le conditionnement de chaque produit.

Exemple :

| Produit | Pièces théoriques par carton |
|---|---:|
| Tilapia | 10 |
| Maquereau | 8 |
| Thon | 4 |

Ces nombres sont des exemples de démonstration, pas des tarifs ou des paramètres imposés.

Créer un modèle de configuration du conditionnement :

- Produit concerné.
- Nombre théorique de pièces par carton.
- Date d'effet.
- Statut.
- Auteur de la modification.
- Historique des anciennes versions.

Une modification ne doit jamais modifier rétroactivement les anciennes opérations.

## 4.3 Unité de suivi des stocks

Chaque produit possède une unité de référence :

- `PIECE`.
- `KG`.

Si le produit est suivi à la pièce, les ventes et sorties doivent être contrôlées à la pièce.

Si le produit est suivi au kilogramme, les ventes et sorties doivent être contrôlées au poids réel.

Pour les produits vendus au poids, la présence d'un nombre de poissons par carton peut rester une information logistique indicative, mais elle ne remplace jamais le poids mesuré.

Tous les poids critiques doivent être stockés en grammes entiers.

Les quantités financières doivent être calculées en unités monétaires entières ou avec une représentation décimale sûre.

## 4.4 Tarifs

Le propriétaire est l'unique autorité tarifaire.

Il définit :

- Le prix de vente unitaire.
- Le prix au kilogramme.
- Le prix à la pièce.
- Les périodes d'application.
- Les éventuelles évolutions de prix.

Créer un historique des prix.

Une nouvelle version de prix ne doit jamais modifier les ventes déjà enregistrées.

Chaque ligne de vente doit mémoriser le prix réellement appliqué au moment de la vente.

## 4.5 Point central

L'entrepôt central :

- Reçoit les marchandises depuis le fournisseur.
- Enregistre les quantités réellement reçues.
- Conserve les marchandises.
- Effectue un point journalier des stocks.
- Distribue les marchandises aux boutiques après autorisation.

L'entrepôt central n'a pas de vente au consommateur.

Il n'a pas de caisse commerciale.

Le fonctionnement courant ne prévoit pas de gestion normale des avaries au central.

Si le point journalier révèle un écart, le système doit créer une anomalie à expliquer et soumettre au propriétaire. Le responsable central ne peut pas corriger librement le stock.

---

# PARTIE 5 — CATALOGUE ADMINISTRÉ PAR LE PROPRIÉTAIRE

Créer le module `Catalogue`.

## 5.1 Catégories de poissons

Chaque catégorie possède :

- Identifiant.
- Nom.
- Description.
- Statut.
- Ordre d'affichage.
- Date de création.
- Auteur.

Le propriétaire peut créer, modifier, désactiver et consulter les catégories.

La suppression physique d'une catégorie référencée dans l'historique est interdite.

## 5.2 Produits

Chaque produit contient :

- Identifiant.
- Nom commercial.
- Catégorie.
- Description.
- Référence interne.
- Unité de stock.
- Unité de vente autorisée.
- Configuration du conditionnement.
- Prix applicable.
- Statut.
- Seuil d'alerte configurable.
- Date de création.

Créer les versions de conditionnement et de prix dans des tables séparées.

## 5.3 Catalogue partagé

L'entrepôt et les boutiques utilisent le même référentiel.

Le catalogue est commun, mais les données de disponibilité sont propres à chaque établissement.

Le vendeur ne peut pas modifier le catalogue.

---

# PARTIE 6 — RÉCEPTION DES MARCHANDISES AU PORT

Créer le module `Arrivages`.

## 6.1 Workflow

Le responsable central enregistre l'arrivée d'un approvisionnement.

Il saisit :

- Référence de réception.
- Provenance.
- Fournisseur éventuel.
- Date de réception.
- Produit.
- Nombre de cartons.
- Nombre théorique de pièces par carton.
- Nombre de pièces réellement constatées.
- Poids mesuré lorsque pertinent.
- Informations de coût disponibles.
- Observations.

Le système récupère automatiquement la configuration du conditionnement applicable à la date de l'opération.

## 6.2 Écart entre attendu et reçu

Exemple :

| Information | Valeur |
|---|---:|
| Cartons attendus | 10 |
| Pièces par carton | 8 |
| Pièces théoriques | 80 |
| Pièces constatées | 78 |
| Écart | -2 |

Le système doit distinguer quantité théorique et quantité physique.

Il ne doit jamais créer artificiellement les deux pièces manquantes.

Un écart de réception doit être visible dans un rapport de réception et conservé dans l'historique.

## 6.3 Constitution des lots

Chaque réception validée crée des lots traçables.

Un lot contient :

- Produit.
- Référence de réception.
- Date.
- Quantité reçue.
- Quantité disponible.
- Coût d'achat connu.
- Coût de revient calculé ou en attente.
- Informations de conservation disponibles.
- Statut.

Les lots doivent conserver leur origine jusqu'à la vente finale.

La sortie des produits doit suivre FEFO lorsque les dates de conservation sont disponibles, sinon FIFO.

---

# PARTIE 7 — STOCKS ET POINT JOURNALIER

## 7.1 Stock central

Créer un tableau opérationnel qui montre :

- Produit.
- Quantité disponible.
- Quantité théorique.
- Quantité en transit.
- Quantité réservée aux transferts approuvés lorsque nécessaire.
- Dernier point journalier.
- Dernière réception.
- Dernière sortie.
- Seuil d'alerte.

Le responsable central effectue un point journalier.

## 7.2 Point journalier

Le point journalier doit comporter :

1. Date.
2. Produit.
3. Stock théorique calculé.
4. Quantité physiquement constatée.
5. Écart.
6. Commentaire.
7. Auteur.
8. Statut de validation.

Un écart ne modifie jamais directement le stock disponible.

Si un écart existe :

- Créer une anomalie.
- Alerter le propriétaire.
- Conserver l'état théorique.
- Demander une explication.
- Attendre une décision autorisée.
- Créer un mouvement correctif uniquement après validation.

## 7.3 Stocks des boutiques

Chaque boutique possède son propre stock.

Le stock est alimenté par les transferts reçus de l'entrepôt central.

Il est diminué par les ventes effectivement validées.

Les pertes ou incidents éventuels doivent passer par une déclaration et une validation autorisée.

Les vendeurs ne peuvent jamais saisir directement une nouvelle quantité en stock.

## 7.4 Journal de mouvements

Tous les mouvements doivent être traçables :

- `SUPPLIER_ARRIVAL`.
- `TRANSFER_DISPATCH`.
- `TRANSFER_RECEIPT`.
- `SALE`.
- `RETURN_ACCEPTED`.
- `INVENTORY_ADJUSTMENT_APPROVED`.

Chaque mouvement contient :

- Identifiant.
- Produit.
- Lot.
- Établissement source.
- Établissement destination si applicable.
- Quantité.
- Unité.
- Type.
- Date.
- Auteur.
- Référence métier.
- Justificatif éventuel.

Le journal est immuable du point de vue métier.

Toute correction passe par une opération compensatoire documentée.

---

# PARTIE 8 — ALERTES ET RÉAPPROVISIONNEMENTS

Ce module constitue le cœur de la coordination entre les trois établissements.

## 8.1 Seuils d'alerte

Le propriétaire configure un seuil d'alerte pour chaque produit et chaque boutique.

Exemple :

| Produit | Boutique A | Boutique B |
|---|---:|---:|
| Tilapia | 15 pièces | 20 pièces |
| Maquereau | 10 pièces | 12 pièces |

Lorsque le stock disponible atteint le seuil d'alerte, le système déclenche une notification.

Le seuil ne doit pas provoquer un transfert automatique.

Il déclenche uniquement un besoin de réapprovisionnement.

## 8.2 Détection des besoins

Le système détecte :

- Stock sous le seuil.
- Rupture totale.
- Stock susceptible d'être insuffisant au regard des ventes récentes.
- Signalement manuel du vendeur.
- Produit indisponible dans une boutique.

Une seule alerte active doit être regroupée par établissement et produit pour éviter les notifications répétitives.

## 8.3 Signalement d'un vendeur

Le vendeur peut signaler :

- Un produit presque épuisé.
- Un produit totalement épuisé.
- Un besoin urgent.
- Une quantité demandée à titre indicatif.

Ce signalement ne crée pas de transfert.

## 8.4 Proposition du responsable central

Le responsable central reçoit les alertes.

Il peut :

- Consulter le stock de la boutique.
- Consulter le stock central.
- Vérifier les demandes.
- Proposer une quantité.
- Ajouter une observation.
- Soumettre la demande au propriétaire.

## 8.5 Approbation du propriétaire

Le propriétaire consulte les demandes.

Il peut :

- Approuver la quantité proposée.
- Modifier la quantité avant approbation.
- Refuser la demande.
- Demander des précisions.
- Annuler une demande non exécutée.

Chaque décision doit être enregistrée.

Le responsable central ne peut pas approuver sa propre demande.

**Aucun réapprovisionnement de boutique ne doit être exécuté sans une approbation préalable du propriétaire.**

## 8.6 Statuts du workflow

```text
ALERT_CREATED
      |
      v
NEED_REVIEW
      |
      v
PROPOSED_BY_CENTRAL
      |
      v
PENDING_OWNER_APPROVAL
      |
      +--------------------+
      |                    |
      v                    v
APPROVED               REJECTED
      |
      v
PREPARING
      |
      v
DISPATCHED
      |
      v
PARTIALLY_RECEIVED / RECEIVED
      |
      v
COMPLETED
```

Prévoir aussi :

- `CANCELLED`.
- `DISCREPANCY`.
- `EXPIRED` pour les demandes non exécutées selon une politique documentée.

Une demande refusée ne peut pas diminuer le stock central.

Une demande approuvée ne devient pas une vente.

## 8.7 Transfert physique

À l'expédition :

- Le stock disponible du central est débité.
- Les quantités sont affectées à la zone en transit.
- Le transfert conserve les lots d'origine.

À la réception :

- Le vendeur ou l'utilisateur autorisé confirme les quantités physiques reçues.
- Les écarts sont documentés.
- Le stock de la boutique est augmenté uniquement de la quantité confirmée.
- La quantité manquante reste une anomalie en transit à résoudre.

La confirmation de réception par un vendeur ne lui donne aucun droit de modifier les stocks par ailleurs.

Une quantité reçue supérieure à la quantité approuvée doit être bloquée et soumise au propriétaire.

---

# PARTIE 9 — SYSTÈME DE PRIX ET PROMOTIONS

Le système de promotions doit être développé comme un moteur métier, pas comme une simple fonctionnalité de messagerie.

## 9.1 Gestion des prix

Le propriétaire définit le tarif normal de chaque produit.

Créer un historique :

- Produit.
- Prix.
- Unité.
- Date de début.
- Date de fin éventuelle.
- Auteur.
- Motif éventuel.

Les vendeurs consultent les prix applicables mais ne les modifient jamais.

## 9.2 Création des promotions

Le propriétaire peut créer une promotion sur :

- Un produit.
- Plusieurs produits.
- Une catégorie entière.

Chaque promotion possède une ou plusieurs boutiques cibles.

Champs obligatoires :

- Nom.
- Description.
- Type de remise.
- Pourcentage ou montant.
- Produits ou catégories concernés.
- Boutiques ciblées.
- Date de début.
- Date de fin facultative.
- Quantité promotionnelle autorisée.
- Unité.
- Inclusion ou non des réapprovisionnements futurs.
- Statut.

Types de remise :

- `PERCENTAGE`.
- `FIXED_AMOUNT`.

Le système calcule le prix final.

Ne jamais laisser le vendeur calculer ou saisir le pourcentage.

## 9.3 Exemple opérationnel

Le propriétaire lance une promotion :

- Produit : Tilapia.
- Boutique : B.
- Prix normal : 5 000 FCFA.
- Remise : 15 %.
- Quantité promotionnelle : 30 pièces.
- Fin : lorsque la quantité est écoulée.

Calcul :

```text
Prix normal : 5 000 FCFA
Remise : 15 %

Montant de la remise : 750 FCFA
Prix final : 4 250 FCFA
```

## 9.4 Promotion limitée par quantité

Lors de l'activation, le système enregistre la quantité promotionnelle autorisée.

Exemple :

```text
Quantité initiale : 30
Quantité vendue : 0
Quantité restante : 30
```

Après une vente de 8 pièces :

```text
Quantité initiale : 30
Quantité vendue : 8
Quantité restante : 22
```

Lorsque la quantité restante atteint zéro, la promotion passe automatiquement à :

`EXHAUSTED`.

Le prix normal s'applique de nouveau.

Pour les produits suivis au kilogramme, le compteur de promotion doit utiliser les grammes ou le kilogramme dans une représentation précise, et non un nombre de pièces.

## 9.5 Périmètre des stocks promotionnels

Par défaut, une promotion concerne uniquement le stock éligible présent dans la boutique au lancement.

Les nouveaux stocks provenant de l'entrepôt central ne sont pas automatiquement intégrés.

Le propriétaire peut activer explicitement l'option d'inclusion des futurs approvisionnements.

Une promotion de catégorie doit conserver une allocation distincte par produit pour éviter de mélanger les kilogrammes et les pièces.

## 9.6 Calcul et consommation atomiques

Lors d'une vente promotionnelle :

1. Identifier la promotion applicable.
2. Vérifier qu'elle est active.
3. Vérifier le produit et la boutique.
4. Vérifier les dates.
5. Vérifier la quantité restante.
6. Calculer le prix promotionnel.
7. Enregistrer la vente.
8. Décrémenter le stock.
9. Consommer le quota promotionnel.
10. Enregistrer l'utilisation de la promotion.

Toutes ces opérations doivent être transactionnelles.

Deux ventes simultanées ne doivent jamais consommer plus que la quantité promotionnelle autorisée.

Les promotions ne sont pas cumulables par défaut.

En cas de chevauchement entre deux promotions incompatibles, bloquer leur activation ou appliquer une règle de priorité explicitement administrée.

## 9.7 Annulation et remboursement

L'utilisation d'une promotion doit être traçable.

En cas d'annulation ou de retour conforme :

- Enregistrer l'opération inverse.
- Restaurer le stock si le retour physique est accepté.
- Recalculer le quota de promotion selon son statut et la politique définie.
- Conserver l'historique initial de vente.

Une vente déjà validée ne doit jamais être modifiée silencieusement.

## 9.8 Notifications

Après activation :

- La boutique concernée reçoit une notification.
- Le vendeur voit le produit en promotion.
- Le prix normal apparaît.
- Le pourcentage de remise apparaît.
- Le prix final apparaît.
- La quantité promotionnelle restante est consultable si cette information est utile.

Les messages internes annoncent les promotions mais ne déterminent jamais les prix.

Le moteur de promotions reste la source de vérité.

---

# PARTIE 10 — VENTES ET CAISSE

## 10.1 Interface de vente

Créer une interface simple et rapide.

Le vendeur doit pouvoir :

1. Sélectionner un produit.
2. Consulter son prix.
3. Saisir la quantité.
4. Voir le prix promotionnel si applicable.
5. Voir le total.
6. Enregistrer le moyen de paiement.
7. Valider la vente.
8. Éditer ou consulter le reçu.

Les prix proviennent du système central.

Le vendeur ne peut pas les modifier.

## 10.2 Validation d'une vente

Une vente validée déclenche :

- Création de la vente.
- Création des lignes.
- Attribution des lots.
- Décrémentation du stock.
- Consommation éventuelle du quota promotionnel.
- Enregistrement du paiement.
- Enregistrement du mouvement de stock.
- Mise à jour des indicateurs.

Ces opérations sont atomiques.

Une vente ne peut jamais provoquer un stock négatif.

Une même requête ne doit pas créer deux ventes lorsqu'elle est soumise plusieurs fois.

## 10.3 Moyens de paiement

Prévoir :

- `CASH`.
- `MOBILE_MONEY`.

Prévoir la possibilité d'ajouter d'autres moyens de paiement ultérieurement.

Les paiements doivent être rattachés à une vente et à une session de caisse lorsque cela s'applique.

## 10.4 Ouverture de caisse

Le vendeur ouvre sa caisse en saisissant :

- Montant initial.
- Date et heure.
- Identifiant du vendeur.
- Boutique.
- Observation éventuelle.

Un vendeur ne doit pas pouvoir ouvrir plusieurs sessions incompatibles simultanément selon la politique de caisse.

## 10.5 Clôture de caisse

À la fin de sa période de travail, le vendeur :

- Consulte les ventes enregistrées.
- Consulte les encaissements.
- Saisit le montant réellement compté.
- Soumet la clôture.

Le système calcule :

```text
Montant théorique =
Fond initial
+ Encaissements espèces
- Décaissements autorisés
```

Il compare ensuite le montant réel et le montant théorique.

Toute différence doit être documentée.

Le propriétaire voit toutes les clôtures et tous les écarts.

Le vendeur ne peut pas modifier une caisse clôturée.

Une rectification passe par une opération tracée et autorisée.

---

# PARTIE 11 — CHARGES ET DÉPENSES

Le module financier des charges est accessible uniquement au propriétaire.

## 11.1 Catégories de charges

Prévoir des catégories configurables :

- Loyer.
- Électricité.
- Gaz.
- Eau.
- Internet.
- Salaires.
- Transport.
- Entretien.
- Manutention.
- Autres charges.

Les catégories sont administrables par le propriétaire.

## 11.2 Charges par établissement

Une charge est associée à :

- Entrepôt central.
- Boutique A.
- Boutique B.
- Entreprise entière.

Exemple :

| Charge | Entrepôt central | Boutique A | Boutique B |
|---|---:|---:|---:|
| Loyer | Montant configuré | Montant configuré | Montant configuré |
| Électricité | Montant configuré | Montant configuré | Montant configuré |
| Gaz | Montant configuré | Montant configuré | Montant configuré |

Les montants sont renseignés par le propriétaire.

Aucune donnée de charge ne doit être inventée.

## 11.3 Charges récurrentes

Prévoir :

- Mensuel.
- Trimestriel.
- Annuel.
- Hebdomadaire.
- Ponctuel.

Une charge récurrente doit distinguer :

- Montant prévu.
- Montant réellement enregistré.
- Date d'échéance.
- Date de paiement.
- Statut.

Ne pas considérer automatiquement une charge prévue comme payée.

## 11.4 Dépense réelle

Chaque dépense contient :

- Établissement.
- Catégorie.
- Montant en FCFA.
- Date.
- Désignation.
- Moyen de paiement.
- Justificatif éventuel.
- Statut.
- Auteur.
- Historique.

Les vendeurs et le responsable central n'ont pas le droit de valider les dépenses dans le périmètre initial.

## 11.5 Charges communes

Le propriétaire peut enregistrer une charge commune.

Il doit choisir explicitement la méthode de répartition lorsqu'une ventilation par boutique est nécessaire.

Ne jamais répartir arbitrairement les charges.

Le rapport doit distinguer les charges directement affectées des charges communes.

---

# PARTIE 12 — KPI ET ANALYSE DE PERFORMANCE

Le dashboard propriétaire doit permettre de comprendre les ventes, la consommation et la rotation des marchandises.

## 12.1 KPI généraux

Afficher :

- Chiffre d'affaires total.
- Ventes de la journée.
- Ventes hebdomadaires.
- Ventes mensuelles.
- Nombre de ventes.
- Quantités vendues.
- Répartition par établissement.
- Stock disponible.
- Réapprovisionnements en attente.
- Promotions actives.
- Dépenses enregistrées.
- Charges programmées.
- Marge commerciale calculée.
- Résultat opérationnel estimé.

Chaque indicateur doit avoir une définition métier et une période explicite.

## 12.2 Performance par boutique

Pour chaque boutique, afficher :

- Chiffre d'affaires.
- Nombre de ventes.
- Quantités vendues par produit.
- Produits les plus vendus.
- Produits les moins vendus.
- Stocks disponibles.
- Ruptures de stock.
- Promotions actives.
- Encaissements.
- Écarts de caisse.
- Dépenses imputées.
- Marge commerciale.

Le propriétaire doit pouvoir comparer les deux boutiques.

Le responsable central peut consulter uniquement les données opérationnelles utiles à la distribution, sans accéder aux informations financières sensibles non autorisées.

## 12.3 Meilleurs produits

Créer des classements :

- Top produits par quantité vendue.
- Top produits par chiffre d'affaires.
- Top catégories.
- Produits en baisse de demande.
- Produits sans vente.
- Produits à faible rotation.

Ne jamais comparer des kilogrammes avec des pièces dans un seul classement de quantités.

## 12.4 Taux d'écoulement

Utiliser une formule cohérente avec l'unité du produit :

```text
Taux d'écoulement =
Quantité nette vendue / Quantité disponible à la vente sur la période
× 100
```

La quantité disponible à la vente doit tenir compte :

- Du stock d'ouverture.
- Des réceptions ou transferts entrants.
- Des retours acceptés.
- Des transferts sortants.
- Des éventuelles pertes validées.

Documenter précisément la formule utilisée.

## 12.5 Rotation et couverture

Calculer :

```text
Couverture de stock =
Stock disponible / Vente moyenne journalière
```

Lorsque la moyenne de ventes est nulle, afficher une valeur non calculable, et non une division par zéro.

Identifier :

- Stock élevé avec faible rotation.
- Produit sans vente depuis une période définie.
- Produit à risque de rupture.
- Produit présentant une demande croissante.

## 12.6 Performance des promotions

Mesurer :

- Nombre de promotions actives.
- Quantité promotionnelle initiale.
- Quantité vendue sous promotion.
- Quantité restante.
- Chiffre d'affaires promotionnel.
- Remise accordée.
- Écoulement avant et pendant promotion.
- Promotions épuisées.
- Performances par boutique.

Le but est d'aider le propriétaire à décider où lancer les prochaines campagnes.

## 12.7 Résultat financier

Distinguer strictement :

**Chiffre d'affaires net :** ventes facturées moins remises et annulations applicables.

**Coût des marchandises vendues :** coût d'acquisition affecté aux quantités vendues selon les lots sources.

**Marge brute commerciale :**

```text
Marge brute = Chiffre d'affaires net - Coût des marchandises vendues
```

**Résultat opérationnel estimé :**

```text
Résultat opérationnel =
Marge brute - Charges opérationnelles affectées
```

Les transferts de stock entre l'entrepôt et les boutiques ne constituent pas du chiffre d'affaires.

Ne jamais comptabiliser deux fois les marchandises lors du transfert interne.

Ne pas confondre encaissements et chiffre d'affaires.

Ne pas appeler bénéfice net une estimation qui ne prend pas en compte toutes les données nécessaires.

---

# PARTIE 13 — MESSAGERIE ET NOTIFICATIONS

Créer un système de communication interne.

## 13.1 Messagerie

Prévoir :

- Messages du propriétaire vers le responsable central.
- Messages du propriétaire vers une boutique.
- Messages du responsable central vers les boutiques.
- Messages individuels selon permissions.
- Annonces globales.
- Historique.
- Statut de lecture.
- Notifications.

## 13.2 Notifications automatiques

Créer les événements de notification suivants :

- Stock sous seuil.
- Rupture de produit.
- Nouveau signalement vendeur.
- Nouvelle demande de réapprovisionnement.
- Demande à approuver.
- Demande approuvée.
- Demande refusée.
- Préparation du transfert.
- Expédition.
- Réception.
- Écart de livraison.
- Promotion activée.
- Promotion presque épuisée.
- Promotion terminée.
- Clôture de caisse.
- Écart de caisse.
- Charge à échéance.

## 13.3 Règle importante

Une notification n'est jamais une opération métier.

Un message demandant de livrer 10 cartons n'autorise pas à diminuer le stock.

La seule autorisation valable provient du workflow de réapprovisionnement enregistré en base de données.

---

# PARTIE 14 — MODÈLE DE DONNÉES SUPABASE / DRIZZLE

Construire un schéma relationnel PostgreSQL normalisé et documenté.

La liste suivante constitue le modèle de référence à examiner et à implémenter.

Ne pas créer des tables artificielles, mais ne pas réduire les entités au point de mélanger des responsabilités métier différentes.

## 14.1 Organisation et accès

Tables :

- `organizations`
- `users`
- `memberships`
- `sites`
- `site_user_assignments`
- `audit_logs`
- `user_sessions` si géré par l'authentification choisie.

`sites` possède un type :

- `CENTRAL_WAREHOUSE`
- `SHOP`

Le périmètre initial comprend un entrepôt central et deux boutiques.

Prévoir une contrainte garantissant l'unicité du site central par organisation lorsque cette règle est applicable.

Chaque vendeur est associé à une boutique.

Le responsable central est associé à l'entrepôt central.

Le propriétaire accède à toute l'organisation.

Le propriétaire crée les établissements depuis l'écran « Établissements » : type (`CENTRAL_WAREHOUSE` ou `SHOP`), nom, code fonctionnel unique dans l'organisation (convention `CENTRAL`, `SHOP_A`, `SHOP_B`…) et localisation optionnelle. Un seul entrepôt central est autorisé par organisation. Il crée ensuite le compte du responsable de chaque établissement — responsable central pour l'entrepôt, vendeur rattaché à la boutique — avec un mot de passe temporaire affiché une seule fois. Le serveur refuse toute création d'établissement par un rôle non autorisé et tout rattachement incohérent entre le rôle et le type d'établissement.

La dépendance va de l'établissement vers le compte (un responsable exige un établissement de rattachement) : la création peut donc inclure, dans la même opération atomique, le compte du responsable — rôle déduit du type d'établissement côté serveur, mot de passe temporaire généré automatiquement et affiché une seule fois ; en cas d'échec sur le responsable, l'établissement n'est pas créé. À défaut, l'établissement est créé sans responsable et signalé comme tel jusqu'à la création du compte.

## 14.2 Catalogue

Tables :

- `product_categories`
- `products`
- `product_packaging_versions`
- `product_price_versions`
- `product_stock_thresholds`

Champs essentiels de `products` :

```text
id
organization_id
category_id
sku
name
description
stock_unit
is_active
created_at
updated_at
```

`stock_unit` est `KG` ou `PIECE`.

`product_packaging_versions` conserve :

```text
id
product_id
pieces_per_carton
effective_from
effective_to
created_by
created_at
```

`product_price_versions` conserve :

```text
id
product_id
unit
price_amount
currency
effective_from
effective_to
created_by
created_at
```

Les tarifs sont conservés en FCFA.

## 14.3 Approvisionnements et lots

Tables :

- `suppliers`
- `supplier_arrivals`
- `supplier_arrival_lines`
- `inventory_lots`
- `lot_cost_components`

Les réceptions doivent conserver la version du conditionnement utilisée au moment de la réception.

Les lots conservent leur provenance, coût et quantité source.

## 14.4 Gestion des stocks

Tables :

- `stock_balances`
- `stock_movements`
- `stock_counts`
- `stock_count_lines`
- `stock_anomalies`
- `inventory_adjustment_approvals`

`stock_balances` est un solde matérialisé maintenu de façon transactionnelle.

`stock_movements` constitue le journal de référence.

Ne pas accepter les modifications manuelles de solde en dehors des services métier autorisés.

## 14.5 Réapprovisionnements

Tables :

- `replenishment_alerts`
- `replenishment_requests`
- `replenishment_request_lines`
- `replenishment_approvals`
- `replenishment_events`

Une demande doit conserver :

- Boutique concernée.
- Produit.
- Quantité proposée.
- Quantité autorisée.
- Motif.
- Auteur de la proposition.
- Décision du propriétaire.
- Date de décision.
- Historique des événements.

## 14.6 Transferts

Tables :

- `stock_transfers`
- `stock_transfer_lines`
- `stock_transfer_events`
- `stock_transfer_discrepancies`

Chaque ligne conserve le lot source, l'unité, la quantité approuvée, expédiée et réceptionnée.

Prévoir les réceptions partielles.

## 14.7 Ventes et paiements

Tables :

- `sales`
- `sale_lines`
- `sale_allocations`
- `payments`
- `refunds`

Chaque ligne de vente conserve un instantané :

- Produit.
- Désignation commerciale.
- Prix normal.
- Remise.
- Prix final.
- Quantité.
- Unité.
- Montant total.

` sale_allocations ` conserve les lots consommés.

## 14.8 Promotions

Tables :

- `promotions`
- `promotion_targets`
- `promotion_quota_allocations`
- `promotion_usages`
- `promotion_events`

Une promotion peut viser une catégorie ou des produits, et une ou plusieurs boutiques.

La quantité allouée est gérée par produit et par unité.

## 14.9 Caisse

Tables :

- `cash_sessions`
- `cash_movements`
- `cash_closures`

Prévoir les fonds d'ouverture, les paiements, les montants attendus, les montants comptés et les écarts.

## 14.10 Charges

Tables :

- `expense_categories`
- `recurring_expense_templates`
- `expenses`
- `expense_allocations`
- `expense_attachments`

Permettre les charges directes et les charges communes réparties explicitement.

## 14.11 Communication

Tables :

- `conversations`
- `conversation_members`
- `messages`
- `message_attachments`
- `notifications`
- `notification_reads`

## 14.12 Concurrence et intégrité

Tables ou mécanismes :

- `idempotency_keys`
- `outbox_events` si nécessaire
- `audit_logs`

Contraintes obligatoires :

- Clés étrangères.
- Index.
- Unicités.
- Contraintes de cohérence.
- Vérification du périmètre de l'organisation.
- Montants non négatifs lorsqu'applicable.
- Quantités non négatives.
- Historique des changements.
- Gestion des opérations simultanées.

Chaque relation inter-organisation doit être contrôlée côté serveur et, lorsque possible, par les contraintes de la base.

---

# PARTIE 15 — SERVICES MÉTIER ET ACTIONS SERVEUR

Ne pas mettre la logique métier directement dans les pages.

Créer des services indépendants.

Services recommandés :

```text
auth.service.ts
authorization.service.ts
catalog.service.ts
pricing.service.ts
packaging.service.ts
supplier-arrival.service.ts
stock.service.ts
stock-count.service.ts
replenishment.service.ts
transfer.service.ts
promotion.service.ts
sales.service.ts
cash.service.ts
expense.service.ts
analytics.service.ts
notification.service.ts
messaging.service.ts
audit.service.ts
```

Chaque service doit avoir :

- Validation des entrées.
- Contrôle de permission.
- Vérification des règles métier.
- Transaction lorsque nécessaire.
- Gestion des erreurs.
- Journalisation.
- Résultat typé.

Utiliser des transactions PostgreSQL pour les opérations suivantes :

1. Validation d'une réception.
2. Création des lots.
3. Expédition d'un transfert.
4. Réception d'un transfert.
5. Validation d'une vente.
6. Consommation d'une promotion.
7. Encaissement.
8. Clôture de caisse.
9. Ajustement de stock.
10. Validation d'un remboursement.

Protéger les ressources contre les opérations concurrentes.

Utiliser des clés d'idempotence sur les actions sensibles susceptibles d'être soumises plusieurs fois.

---

# PARTIE 16 — DESIGN SYSTEM PREMIUM

La nouvelle interface doit être moderne, haut de gamme et immédiatement professionnelle.

Il ne faut pas créer un dashboard générique sans identité.

## 16.1 Direction artistique

Créer une identité visuelle inspirée de l'univers marin et des applications SaaS premium.

Palette :

- Bleu marine profond.
- Bleu océan.
- Turquoise.
- Cyan.
- Blanc cassé.
- Gris froid.
- Ambre pour les avertissements.
- Rouge pour les erreurs.
- Vert pour les validations.

Prévoir :

- Mode clair.
- Mode sombre.
- Tokens de couleurs.
- Tokens d'espacement.
- Tokens de bordures.
- Tokens d'ombres.
- Tokens d'animation.

## 16.2 Système de profondeur

L'interface doit utiliser des cartes à forte profondeur visuelle.

Exigences :

- Bordures visibles et raffinées.
- Ombres prononcées.
- Ombres multicouches.
- Légère surélévation au survol.
- Contraste entre arrière-plan et surface.
- Cartes KPI premium.
- Éléments actifs avec bordure lumineuse subtile.
- Modales avec séparation nette.
- Menus et drawers avec profondeur.

Exemple de valeurs de conception :

```css
--card-radius: 18px;
--card-border: 1px solid rgba(100, 116, 139, 0.22);

--shadow-card:
  0 8px 16px rgba(15, 23, 42, 0.08),
  0 20px 45px rgba(15, 23, 42, 0.10);

--shadow-card-hover:
  0 12px 25px rgba(15, 23, 42, 0.12),
  0 25px 55px rgba(15, 23, 42, 0.16);
```

Adapter les couleurs et les ombres au thème.

Ne pas mettre une ombre excessive sur les petits éléments qui doivent rester faciles à lire.

## 16.3 Layout principal

Créer un layout ERP avec :

### Sidebar

- Logo PoissonneriePro CI.
- Vue générale.
- Entrepôt.
- Boutique A et Boutique B selon rôle.
- Réapprovisionnements.
- Catalogue.
- Ventes.
- Promotions.
- Caisse.
- Charges.
- Rapports.
- Messagerie.
- Paramètres.

La navigation doit être filtrée selon le rôle.

### Topbar

- Titre de page.
- Breadcrumb.
- Sélecteur de période si pertinent.
- Notifications.
- Recherche.
- Utilisateur connecté.
- Sélecteur d'établissement pour le propriétaire.

### Contenu

- KPI.
- Graphiques.
- Tableaux.
- Filtres.
- Actions contextuelles.
- Historique.
- États vides.
- Skeletons.
- Alertes.

## 16.4 Expérience propriétaire

L'administration doit permettre de passer rapidement de la vue globale à une vue détaillée.

Créer notamment :

- Dashboard consolidé.
- Fiche de l'entrepôt.
- Fiche boutique A.
- Fiche boutique B.
- Gestion du catalogue.
- Gestion des prix.
- Gestion des promotions.
- Approbation des réapprovisionnements.
- Suivi des caisses.
- Charges et dépenses.
- Analyses commerciales.

## 16.5 Expérience responsable central

Interface centrée sur :

- Arrivages.
- Stocks.
- Point journalier.
- Alertes.
- Demandes des boutiques.
- Préparation des réapprovisionnements approuvés.
- Expéditions.
- Réceptions en attente.
- Anomalies.

## 16.6 Expérience vendeur

Interface mobile-first.

Navigation simple :

- Nouvelle vente.
- Caisse.
- Stock disponible.
- Signaler un manque.
- Notifications.

Les actions essentielles doivent être accessibles rapidement.

Le vendeur ne doit pas être confronté à des graphiques financiers complexes ni aux paramètres administratifs.

---

# PARTIE 17 — ANIMATIONS MOTION

Utiliser Motion for React avec le package `motion`.

L'import dans les composants concernés doit utiliser l'API actuelle documentée, par exemple :

```tsx
import { motion, AnimatePresence } from "motion/react";
```

Centraliser les variantes dans une bibliothèque commune.

## 17.1 Cartes

Au survol :

```tsx
whileHover={{
  scale: 1.02,
  y: -4,
  boxShadow: "var(--shadow-card-hover)",
  transition: {
    duration: 0.18,
    ease: "easeOut"
  }
}}
```

Au clic :

```tsx
whileTap={{
  scale: 0.985
}}
```

## 17.2 Boutons

Ajouter :

- Survol.
- Pression.
- Transition de couleur.
- État de chargement.
- État de validation.
- Désactivation.

## 17.3 Modales

Utiliser `AnimatePresence`.

Ajouter :

- Apparition de l'overlay.
- Entrée du panneau.
- Sortie fluide.
- Gestion du focus.
- Fermeture au clavier.

## 17.4 Transitions de pages

Prévoir des transitions légères et non bloquantes.

Les animations ne doivent pas ralentir la navigation ou les opérations de vente.

## 17.5 Durées

| Interaction | Durée |
|---|---:|
| Hover | 120–180 ms |
| Tap | 100–150 ms |
| Ouverture de menu | 150–220 ms |
| Modale | 180–300 ms |
| Apparition de carte | 200–300 ms |
| Transition de page | 200–300 ms |

Utiliser des effets spring lorsque cela apporte une meilleure sensation d'interaction.

Respecter `prefers-reduced-motion`.

Ne pas animer plusieurs centaines de lignes de tableau simultanément.

Utiliser autant que possible transform et opacity.

---

# PARTIE 18 — STRUCTURE DU PROJET

Construire une structure maintenable.

Proposition :

```text
src/
├── app/
│   ├── (auth)/
│   │   ├── connexion/
│   │   └── inscription/
│   │
│   ├── (owner)/
│   │   ├── dashboard/
│   │   ├── etablissements/
│   │   ├── catalogue/
│   │   ├── prix/
│   │   ├── promotions/
│   │   ├── approvisionnements/
│   │   ├── stocks/
│   │   ├── charges/
│   │   ├── caisses/
│   │   ├── rapports/
│   │   ├── utilisateurs/
│   │   └── parametres/
│   │
│   ├── (central)/
│   │   ├── dashboard/
│   │   ├── arrivages/
│   │   ├── stocks/
│   │   ├── inventaire/
│   │   ├── demandes/
│   │   ├── transferts/
│   │   └── notifications/
│   │
│   ├── (seller)/
│   │   ├── vente/
│   │   ├── caisse/
│   │   ├── stock/
│   │   ├── signalements/
│   │   └── notifications/
│   │
│   └── api/
│
├── components/
│   ├── ui/
│   ├── layout/
│   ├── navigation/
│   ├── dashboard/
│   ├── charts/
│   ├── tables/
│   ├── forms/
│   └── motion/
│
├── features/
│   ├── auth/
│   ├── organization/
│   ├── catalog/
│   ├── pricing/
│   ├── receipts/
│   ├── stock/
│   ├── replenishment/
│   ├── transfers/
│   ├── promotions/
│   ├── sales/
│   ├── cash/
│   ├── expenses/
│   ├── analytics/
│   └── messaging/
│
├── server/
│   ├── dal/
│   ├── services/
│   ├── actions/
│   ├── repositories/
│   └── policies/
│
├── lib/
│   ├── db/
│   ├── auth/
│   ├── validation/
│   ├── money/
│   ├── dates/
│   └── utils/
│
├── hooks/
├── types/
└── config/

drizzle/
tests/
e2e/
docs/
```

Ne pas créer des fichiers gigantesques contenant plusieurs domaines métier.

---

# PARTIE 19 — SÉCURITÉ ET CONTRÔLES D'ACCÈS

Mettre en place un système RBAC strict.

Toute requête sensible doit vérifier :

1. Session valide.
2. Utilisateur actif.
3. Organisation.
4. Rôle.
5. Établissement.
6. Permission.
7. Ressource ciblée.

Les routes, Server Actions et services doivent appliquer les mêmes règles.

Ne jamais considérer le masquage d'un bouton comme une mesure de sécurité.

Un vendeur ne doit pas pouvoir appeler directement une action de modification de prix.

Le responsable central ne doit pas pouvoir appeler directement l'action d'approbation d'un réapprovisionnement.

Le propriétaire doit conserver la vue globale.

Prévoir :

- Validation Zod.
- Protection CSRF selon la stratégie d'authentification.
- Protection contre les injections.
- Contrôle des fichiers joints.
- Accès privé aux pièces jointes.
- Limitation de débit sur les opérations exposées.
- Journal d'audit.
- Gestion des erreurs sans exposer les secrets.
- Séparation stricte des environnements.

---

# PARTIE 20 — MIGRATION DE L'ANCIEN PROJET

Ne pas supprimer brutalement les éléments de l'ancien dépôt.

## 20.1 Audit initial

Avant de reconstruire :

- Lire l'ensemble du code.
- Inventorier les fonctionnalités.
- Analyser les anciens modèles.
- Analyser les mouvements de stock.
- Identifier les données historiques.
- Identifier les migrations existantes.
- Identifier les fonctionnalités à conserver.
- Identifier les fonctionnalités devenues inutiles.

Classer chaque élément :

- À conserver.
- À reconstruire.
- À corriger.
- À abandonner.
- À archiver.

## 20.2 Sauvegarde

Créer une sauvegarde des données avant toute modification importante.

Conserver une copie de référence de l'ancien projet.

Créer une branche dédiée à la refonte.

Ne pas écraser les données réelles.

## 20.3 Migration vers Supabase

Préparer un processus d'import :

1. Extraction.
2. Nettoyage contrôlé.
3. Mapping.
4. Import.
5. Vérification.
6. Rapport de migration.

Vérifier particulièrement :

- Produits.
- Catégories.
- Réceptions.
- Lots.
- Stocks.
- Mouvements.
- Ventes.
- Paiements.
- Transferts.
- Utilisateurs.
- Historique des promotions si disponible.

Les anciens éléments de découpe doivent être archivés hors du modèle opérationnel.

Ne jamais leur attribuer un stock actif.

Ne jamais transformer des anciennes quantités de découpe en poids de poissons entiers.

Toute divergence doit être signalée.

---

# PARTIE 21 — PLAN D'IMPLÉMENTATION OBLIGATOIRE

Tu dois mener la reconstruction jusqu'à une application fonctionnelle et testable.

Ne te contente pas de produire un rapport ou des maquettes.

Ne t'arrête pas après la création du squelette Next.js.

Travaille par phases, mais exécute effectivement les phases dans l'ordre sans attendre une nouvelle demande de l'utilisateur entre chaque phase.

Si une information externe manque, utilise une valeur de configuration non destructive et documente-la plutôt que d'inventer des données de production.

## PHASE 0 — AUDIT ET PRÉPARATION

Actions :

- Analyser le dépôt.
- Vérifier la branche principale.
- Inventorier les fonctions existantes.
- Identifier les modèles utiles.
- Examiner les données historiques.
- Créer une branche de reconstruction.
- Préparer le plan technique.
- Identifier les éléments à migrer.

Livrables :

- Rapport d'audit.
- Architecture cible.
- Mapping métier.
- Plan de migration.
- Liste des risques.

Critère de validation : aucune donnée historique utile ne doit être supprimée sans procédure documentée.

## PHASE 1 — INITIALISATION TECHNIQUE

Actions :

- Installer Next.js App Router.
- Configurer TypeScript strict.
- Configurer Tailwind.
- Installer shadcn/ui.
- Installer Motion.
- Configurer Supabase.
- Configurer Drizzle.
- Configurer Zod.
- Configurer les tests.
- Créer les layouts.

Critère : application compilable, connexion Supabase fonctionnelle et première migration exécutée sur l'environnement de développement.

## PHASE 2 — AUTHENTIFICATION ET RÔLES

Actions :

- Connexion.
- Déconnexion.
- Gestion des sessions.
- Rôles.
- Permissions.
- Affectations aux établissements.
- Protection des pages.
- Protection des actions serveur.
- Audit.

Critère : un vendeur ne peut pas utiliser les fonctions propriétaire ou entrepôt, même par appel direct.

## PHASE 3 — STRUCTURE ET CATALOGUE

Actions :

- Organisation.
- Sites.
- Entrepôt central.
- Boutiques A et B.
- Catégories.
- Produits.
- Unités.
- Conditionnement.
- Historique des paramètres.
- Tarifs.

Critère : toute la configuration est administrée par le propriétaire et partagée par les établissements.

## PHASE 4 — ARRIVAGES ET STOCK CENTRAL

Actions :

- Enregistrement des arrivages.
- Quantités théoriques.
- Quantités réelles.
- Mesure des poids.
- Contrôle des écarts.
- Création des lots.
- Valorisation.
- Point journalier.
- Anomalies.

Critère : les quantités réelles sont seules intégrées dans le stock.

## PHASE 5 — ALERTES ET APPROBATIONS

Actions :

- Seuils par produit et boutique.
- Détection de rupture.
- Alertes.
- Signalements vendeurs.
- Propositions du central.
- Approbation propriétaire.
- Refus.
- Historique.

Critère : aucune demande de réapprovisionnement ne peut être exécutée avant autorisation.

## PHASE 6 — TRANSFERTS

Actions :

- Préparation.
- Allocation de lots.
- Expédition.
- Mise en transit.
- Réception totale ou partielle.
- Contrôle.
- Anomalies.
- Clôture.

Critère : les stocks central, transit et boutiques sont cohérents.

## PHASE 7 — VENTES ET CAISSE

Actions :

- Interface de vente.
- Prix centralisés.
- Vente en unités autorisées.
- Décrémentation des lots.
- Paiement.
- Ouverture de caisse.
- Clôture.
- Écart.
- Reçu.
- Annulation et remboursement tracés.

Critère : aucune vente ne provoque de stock négatif ou de double débit.

## PHASE 8 — PROMOTIONS

Actions :

- Création.
- Ciblage boutique.
- Ciblage produit ou catégorie.
- Remise en pourcentage.
- Remise fixe.
- Quantité limitée.
- Calcul automatique.
- Historique.
- Notifications.
- Clôture à épuisement.

Critère : aucune vente ne peut dépasser le quota promotionnel.

## PHASE 9 — CHARGES ET FINANCES

Actions :

- Catégories de charges.
- Charges récurrentes.
- Dépenses réelles.
- Affectation à un site.
- Charges communes.
- Analyse.
- Marge.
- Résultat opérationnel estimé.

Critère : les transferts internes ne sont pas considérés comme des ventes ou des dépenses commerciales.

## PHASE 10 — KPI ET DASHBOARDS

Actions :

- Dashboard propriétaire.
- Dashboard central.
- Dashboard vendeur.
- Performance des boutiques.
- Produits les plus consommés.
- Produits peu consommés.
- Produits sans vente.
- Taux d'écoulement.
- Couverture de stock.
- Performance promotionnelle.
- Charges.
- Marge.

Critère : tous les indicateurs sont calculés depuis les données métier réelles.

## PHASE 11 — MESSAGERIE ET NOTIFICATIONS

Actions :

- Messages.
- Annonces.
- Notifications.
- Alertes automatiques.
- Statuts de lecture.
- Gestion des accès.

Critère : les notifications reflètent des événements réellement enregistrés.

## PHASE 12 — DESIGN PREMIUM

Actions :

- Design system.
- Layout.
- Sidebar.
- Topbar.
- Cartes KPI.
- Tableaux.
- Formulaires.
- Dialogues.
- Graphiques.
- Animations.
- Mode sombre.
- Responsive.
- Accessibilité.

Critère : cohérence visuelle et expérience différente selon les rôles.

## PHASE 13 — TESTS ET SÉCURISATION

Actions :

- Tests métier.
- Tests transactionnels.
- Tests de permissions.
- Tests de concurrence.
- Tests Playwright.
- Vérification des calculs.
- Vérification du schéma.
- Corrections.

Critère : tous les tests critiques passent.

## PHASE 14 — MIGRATION ET PRODUCTION

Actions :

- Migration des données validées.
- Contrôle des soldes.
- Sauvegarde.
- Restauration testée.
- Gestion des variables d'environnement.
- Logs.
- Surveillance.
- Déploiement documenté.
- Guide d'utilisation.

Critère : application prête à être déployée sans données ou identifiants fictifs.

---

# PARTIE 22 — TESTS DE NON-RÉGRESSION OBLIGATOIRES

Créer des tests spécifiques pour les règles les plus importantes.

## Test A — Permissions

- Un vendeur ne peut pas modifier un prix.
- Un vendeur ne peut pas créer une promotion.
- Un vendeur ne peut pas modifier un stock.
- Le responsable central ne peut pas autoriser un transfert.
- Le propriétaire peut consulter tous les établissements.
- Le vendeur de A ne peut pas consulter les données de B.

## Test B — Approbation

- Un stock bas génère une alerte.
- Le responsable central propose une quantité.
- La demande passe en attente de validation.
- Le propriétaire approuve.
- Le transfert peut être préparé.
- Sans approbation, aucun mouvement de sortie n'est permis.

## Test C — Stock

- Réception de cartons.
- Nombre de pièces théoriques.
- Nombre de pièces réelles différent.
- Poids réel.
- Création du lot.
- Point journalier.
- Anomalie.
- Interdiction d'ajuster sans validation.
- Vente.
- Débit exact.

## Test D — Promotions

- Promotion de 15 %.
- Prix calculé.
- Ciblage boutique B uniquement.
- Vente dans B.
- Vente dans A au prix normal.
- Consommation du quota.
- Épuisement.
- Retour conforme.
- Deux ventes simultanées.
- Aucune surconsommation.

## Test E — Caisse

- Ouverture.
- Vente en espèces.
- Vente Mobile Money.
- Clôture.
- Montant théorique.
- Montant réel.
- Écart.
- Historique.

## Test F — Finances

- Dépense de l'entrepôt.
- Dépense de boutique A.
- Dépense de boutique B.
- Charge commune.
- Répartition explicite.
- Marge commerciale.
- Résultat opérationnel.
- Aucun double comptage des transferts.

## Test G — Règle absolue de découpe

Ajouter des tests garantissant qu'aucun workflow opérationnel :

- Ne crée un produit découpé.
- Ne crée une unité `CUT`.
- Ne crée un solde de découpe.
- Ne crée un mouvement de découpe.
- Ne crée une ligne d'inventaire de découpe.
- Ne crée une ligne de transfert de découpe.

---

# PARTIE 23 — DOCUMENTATION

Créer les fichiers suivants :

```text
README.md
docs/
  architecture.md
  business-rules.md
  roles-and-permissions.md
  stock-management.md
  replenishment-workflow.md
  promotion-engine.md
  financial-rules.md
  database-schema.md
  migrations.md
  deployment.md
  backup-and-restore.md
  testing.md
```

La documentation métier doit expliquer :

- Qui peut faire quoi.
- Qui valide quoi.
- Comment le stock évolue.
- Comment un réapprovisionnement est autorisé.
- Comment une promotion est consommée.
- Comment les ventes alimentent les KPI.
- Comment les charges sont affectées.
- Comment le résultat opérationnel est calculé.

---

# PARTIE 24 — RÈGLES DE CONDUITE DE L'AGENT IA

Ces instructions sont impératives.

1. Analyse le code réel avant de le modifier.
2. Ne suppose jamais qu'une fonctionnalité existe sans vérifier son implémentation.
3. Ne détruis aucune donnée historique.
4. Ne réutilise pas les anciennes incohérences métier.
5. Ne construis pas un ERP générique sans tenir compte du fonctionnement décrit.
6. Ne crée pas de rôles inutiles.
7. Ne donne pas de pouvoir de décision au responsable central que le propriétaire s'est réservé.
8. Ne donne pas de permission de modification des prix aux vendeurs.
9. Ne transforme pas les messages en autorisations métier.
10. Ne laisse jamais un réapprovisionnement être exécuté sans approbation.
11. Ne conserve pas des fichiers JSON comme source opérationnelle de données.
12. Ne calcule pas les KPI depuis des valeurs fictives.
13. Ne crée aucun stock de poissons découpés.
14. Ne mélange pas les quantités à la pièce et au kilogramme.
15. Ne transforme pas automatiquement des pièces en poids.
16. Ne compte pas les transferts internes comme des ventes.
17. Ne fais pas de réécriture massive sans phase de validation.
18. Ne désactive pas les tests pour obtenir un build réussi.
19. Ne crée pas de dépendances inutiles.
20. Ne déclare pas une phase terminée sans preuve technique.

## Gestion des décisions ambiguës

Lorsqu'une information métier manque :

- Ne pas inventer silencieusement une règle.
- Identifier l'information manquante.
- Choisir une valeur neutre ou une configuration provisoire lorsque possible.
- Documenter l'hypothèse.
- Ne pas bloquer les parties du développement qui ne dépendent pas de cette décision.
- Isoler la règle de manière à pouvoir la modifier sans réécrire toute l'application.

Ne jamais inventer les prix, les quantités réelles, les dépenses ou les données de production.

## Compte propriétaire initial

Prévoir un mécanisme sécurisé de création du premier compte propriétaire à partir des variables d'environnement ou d'une commande d'initialisation protégée.

Ne pas créer un mot de passe universel dans le dépôt.

Ne pas permettre l'inscription publique libre à un compte OWNER.

## Qualité du code

Exiger :

- TypeScript strict.
- Noms explicites.
- Fonctions courtes.
- Services séparés.
- Composants réutilisables.
- Gestion des erreurs.
- Tests.
- Documentation.
- Validation.
- Maintenabilité.

---

# PARTIE 25 — LIVRABLES FINAUX

À l'issue de la reconstruction, fournir :

1. Le nouveau projet Next.js fonctionnel.
2. L'architecture technique documentée.
3. Le schéma Supabase/Drizzle complet.
4. Les migrations PostgreSQL.
5. Le système d'authentification.
6. Les trois espaces utilisateurs.
7. Le catalogue et les règles de prix.
8. Le module d'arrivages.
9. Le stock central.
10. Les alertes et les demandes de réapprovisionnement.
11. Le système d'approbation propriétaire.
12. Les transferts entre établissements.
13. Le système de vente.
14. La caisse.
15. Le moteur de promotions.
16. Le module de charges.
17. Les rapports et KPI.
18. La messagerie et les notifications.
19. Les interfaces premium avec Motion.
20. Les tests unitaires, d'intégration et navigateur.
21. Le rapport de migration.
22. Le guide de déploiement.
23. Le guide de restauration.
24. Le rapport final des fonctionnalités implémentées et des limites restantes.

Pour chaque livrable, indiquer :

- Les fichiers créés.
- Les fichiers modifiés.
- Les règles métier implémentées.
- Les migrations concernées.
- Les tests exécutés.
- Les résultats réels.
- Les éléments non terminés.

---

# INSTRUCTION FINALE

Tu dois reconstruire PoissonneriePro CI autour de la véritable organisation de l'entreprise.

La priorité absolue est de respecter cette chaîne de responsabilité :

**PROPRIÉTAIRE → RESPONSABLE CENTRAL → BOUTIQUES ET VENDEURS**

Le propriétaire dirige et décide.

Le responsable central coordonne les approvisionnements et exécute les décisions autorisées.

Les vendeurs vendent et gèrent leurs caisses sans modifier les paramètres de l'entreprise.

Le cycle métier fondamental à rendre parfaitement fonctionnel est :

```text
ARRIVAGE DU PORT
       |
       v
ENTREPÔT CENTRAL
       |
       v
SUIVI DES STOCKS
       |
       v
ALERTE DE STOCK BAS
       |
       v
PROPOSITION DU RESPONSABLE CENTRAL
       |
       v
APPROBATION DU PROPRIÉTAIRE
       |
       v
PRÉPARATION DU TRANSFERT
       |
       v
EXPÉDITION
       |
       v
RÉCEPTION BOUTIQUE
       |
       v
VENTES ET CAISSE
       |
       v
MISE À JOUR DES STOCKS
       |
       v
KPI ET ANALYSES
       |
       v
DÉCISIONS COMMERCIALES DU PROPRIÉTAIRE
```

Construis une application fiable, sobre dans sa logique métier, riche dans ses capacités d'analyse et premium dans son expérience utilisateur.

**La simplicité opérationnelle doit être la règle. La précision des données, la traçabilité des stocks et le contrôle du propriétaire sont non négociables.**

Commence immédiatement par la Phase 0, puis exécute les phases suivantes dans leur ordre de dépendance. Ne te limite pas à la planification : implémente, teste, documente et rapporte chaque fonctionnalité réellement réalisée.