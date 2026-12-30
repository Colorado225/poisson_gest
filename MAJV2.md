# MASTER PROMPT — AUDIT, SÉCURISATION ET RENFORCEMENT INTÉGRAL DES GARDE-FOUS

## POISSONNERIEPRO CI — Protection des accès, isolation des établissements et confidentialité des données

**Dépôt GitHub :** `https://github.com/Colorado225/poisson_gest.git`

**Branche principale :** `main`

**Commit de référence de l'audit :** `3b6f0889f8621ccf6cf208dbe6b16591bcadf35d`

**Stack :** Next.js App Router, TypeScript, Tailwind CSS, Neon PostgreSQL, Drizzle ORM, Server Actions, React et Motion.

---

# PARTIE 1 — MISSION ET OBJECTIF DE SÉCURITÉ

Tu interviens comme architecte logiciel senior, spécialiste de la sécurité applicative, expert en contrôle d'accès, en isolation des données et en développement sécurisé de systèmes ERP.

Ta mission est de réaliser un audit approfondi, puis de corriger et renforcer l'intégralité des garde-fous de PoissonneriePro CI.

Il ne s'agit pas d'une simple modification de navigation ou de masquage de menus.

Il faut garantir une séparation stricte entre les espaces de travail, les établissements, les données, les opérations et les fonctionnalités.

Le système possède trois niveaux d'autorité :

1. `OWNER` — le propriétaire.
2. `CENTRAL_MANAGER` — le responsable de l'entrepôt central.
3. `SELLER` — les vendeurs des boutiques.

Il existe deux boutiques indépendantes :

- Boutique A.
- Boutique B.

Il existe un entrepôt central qui approvisionne les deux boutiques.

Le propriétaire possède l'autorité ultime sur l'ensemble de l'organisation.

## 1.1 Principe fondamental

**Un utilisateur ne doit jamais pouvoir accéder à une interface, une donnée, une opération ou une ressource qui ne relève pas de son rôle et de son établissement.**

Cette interdiction doit être appliquée :

- Dans les routes Next.js.
- Dans les layouts.
- Dans les composants.
- Dans les Server Actions.
- Dans les services métier.
- Dans les requêtes Drizzle.
- Dans les fonctions de lecture.
- Dans les exports.
- Dans les notifications.
- Dans la messagerie.
- Dans les téléchargements de fichiers.
- Dans les tickets de caisse.
- Dans les mécanismes de cache.
- Dans la base de données lorsque des protections complémentaires sont possibles.

Le masquage d'un bouton ne constitue jamais une protection de sécurité.

Le fait qu'un utilisateur ne voie pas une page dans sa navigation ne garantit pas qu'il ne puisse pas appeler directement son URL ou sa fonction serveur.

La vérification doit être effectuée côté serveur, avant toute lecture sensible ou mutation.

## 1.2 Objectif final

Obtenir un système dans lequel :

- Le propriétaire voit et administre toute l'entreprise.
- Le responsable central accède aux opérations de l'entrepôt et aux informations opérationnelles nécessaires à la coordination des deux boutiques.
- Le vendeur A travaille exclusivement dans la boutique A.
- Le vendeur B travaille exclusivement dans la boutique B.
- Aucun vendeur ne peut consulter les activités privées ou les données d'un autre établissement.
- Aucun utilisateur opérationnel ne peut accéder à l'espace administrateur du propriétaire.
- Seul le propriétaire dispose de la visibilité et de l'autorité décisionnelle globales.

---

# PARTIE 2 — HIÉRARCHIE ET MATRICE D'AUTORISATION

Cette hiérarchie doit être considérée comme une règle métier non négociable.

## 2.1 Rôle OWNER — Propriétaire

Le propriétaire possède le niveau d'autorité le plus élevé.

Il peut :

- Consulter tous les établissements.
- Consulter toutes les boutiques.
- Consulter l'entrepôt central.
- Consulter toutes les ventes.
- Consulter toutes les caisses.
- Consulter tous les stocks.
- Consulter tous les mouvements.
- Consulter les coûts d'achat.
- Consulter les marges.
- Consulter les dépenses.
- Consulter toutes les charges.
- Consulter les rapports.
- Consulter toutes les promotions.
- Consulter tous les réapprovisionnements.
- Approuver et refuser les approvisionnements.
- Gérer les utilisateurs.
- Gérer les rôles.
- Modifier les autorisations.
- Configurer l'entreprise.
- Consulter l'audit global.
- Consulter les communications de l'entreprise.
- Superviser les deux boutiques et l'entrepôt.

Le propriétaire est le seul à disposer de la vue consolidée de l'organisation.

Il doit pouvoir filtrer ses analyses par établissement, sans perdre sa visibilité globale.

Il peut également disposer d'un mode de prévisualisation en lecture seule des interfaces opérationnelles pour contrôler leur affichage. Ce mode ne doit jamais modifier son identité, sa session ou ses pouvoirs réels.

## 2.2 Rôle CENTRAL_MANAGER — Responsable central

Le responsable central est hiérarchiquement au-dessus des activités opérationnelles des boutiques pour la coordination de l'approvisionnement.

Il peut accéder :

- À son tableau de bord d'entrepôt.
- Aux arrivages du port.
- Aux stocks de l'entrepôt.
- Au point journalier central.
- Aux alertes de stock bas des boutiques.
- Aux demandes de réapprovisionnement.
- Aux propositions de réapprovisionnement.
- À la préparation des transferts autorisés.
- À l'expédition.
- Au suivi des livraisons.
- Aux anomalies logistiques nécessaires à son travail.
- Aux communications opérationnelles qui lui sont destinées.

Il peut consulter les informations opérationnelles des boutiques nécessaires à la coordination de l'approvisionnement.

Il ne peut pas :

- Ouvrir l'espace administrateur du propriétaire.
- Accéder aux paramètres propriétaires.
- Modifier les prix.
- Modifier les promotions.
- Modifier les conditionnements.
- Approuver un réapprovisionnement.
- Consulter les marges commerciales.
- Consulter les coûts d'achat confidentiels.
- Consulter les charges financières.
- Consulter les détails des caisses.
- Consulter les ventes détaillées des vendeurs.
- Modifier la comptabilité.
- Administrer les utilisateurs.
- Consulter les secrets et paramètres techniques.
- Se donner lui-même des permissions supplémentaires.

Il ne doit jamais pouvoir se faire passer pour un vendeur ou pour le propriétaire.

## 2.3 Rôle SELLER — Vendeur

Chaque vendeur est affecté à une boutique unique.

Un vendeur de la boutique A appartient exclusivement à la boutique A.

Un vendeur de la boutique B appartient exclusivement à la boutique B.

Le vendeur peut uniquement accéder à :

- Son espace boutique.
- Ses ventes.
- Les informations commerciales nécessaires à ses ventes.
- Les prix applicables.
- Les promotions applicables à sa boutique.
- Le stock disponible de sa boutique.
- Ses sessions de caisse.
- Ses notifications autorisées.
- Ses signalements.
- Ses livraisons destinées à sa boutique.
- Ses communications autorisées.

Le vendeur ne peut jamais :

- Accéder à la boutique opposée.
- Accéder à l'entrepôt central.
- Accéder à l'espace administrateur.
- Consulter les stocks centraux.
- Consulter les stocks de l'autre boutique.
- Consulter les ventes de l'autre boutique.
- Consulter les caisses de l'autre boutique.
- Consulter les coûts d'achat.
- Consulter les marges.
- Consulter les dépenses.
- Consulter les charges.
- Modifier les prix.
- Créer des promotions.
- Modifier les quotas promotionnels.
- Modifier le conditionnement.
- Modifier les stocks.
- Approuver ou préparer un réapprovisionnement.
- Consulter la liste complète des utilisateurs.
- Lire les messages privés d'autres utilisateurs.
- Accéder aux pièces jointes confidentielles d'une autre boutique.
- Consulter les journaux d'audit globaux.
- Accéder aux données de l'entreprise par une requête directe.

---

# PARTIE 3 — MATRICE DE SÉCURITÉ OBLIGATOIRE

Appliquer la matrice suivante.

| Ressource ou action    | OWNER            | CENTRAL_MANAGER                    | SELLER A                 | SELLER B                 |
| ---------------------- | ---------------- | ---------------------------------- | ------------------------ | ------------------------ |
| Dashboard propriétaire | Total            | Interdit                           | Interdit                 | Interdit                 |
| Dashboard entrepôt     | Supervision      | Total                              | Interdit                 | Interdit                 |
| Interface boutique A   | Supervision      | Opérations nécessaires             | Total sur A              | Interdit                 |
| Interface boutique B   | Supervision      | Opérations nécessaires             | Interdit                 | Total sur B              |
| Stock central          | Total            | Total                              | Interdit                 | Interdit                 |
| Stock boutique A       | Total            | Lecture opérationnelle             | Total sur A              | Interdit                 |
| Stock boutique B       | Total            | Lecture opérationnelle             | Interdit                 | Total sur B              |
| Ventes A               | Total            | Interdit aux détails financiers    | A uniquement             | Interdit                 |
| Ventes B               | Total            | Interdit aux détails financiers    | Interdit                 | B uniquement             |
| Caisse A               | Total            | Interdit                           | Sa caisse                | Interdit                 |
| Caisse B               | Total            | Interdit                           | Interdit                 | Sa caisse                |
| Prix                   | Gestion complète | Lecture non sensible si nécessaire | Prix applicable          | Prix applicable          |
| Promotions             | Gestion complète | Consultation opérationnelle        | Promotions de A          | Promotions de B          |
| Charges                | Total            | Interdit                           | Interdit                 | Interdit                 |
| Coûts d'achat          | Total            | Interdit                           | Interdit                 | Interdit                 |
| Marges                 | Total            | Interdit                           | Interdit                 | Interdit                 |
| Réapprovisionnements   | Approbation      | Proposition et exécution autorisée | Signalement et réception | Signalement et réception |
| Utilisateurs           | Gestion complète | Interdit                           | Interdit                 | Interdit                 |
| Paramètres             | Gestion complète | Interdit                           | Interdit                 | Interdit                 |
| Audit global           | Total            | Interdit                           | Interdit                 | Interdit                 |

Ne pas interpréter la colonne « opérations nécessaires » comme un accès à toutes les données des boutiques.

Le responsable central reçoit seulement les informations nécessaires à la gestion des approvisionnements et de la logistique.

---

# PARTIE 4 — AUDIT PRÉALABLE DU CODE RÉEL

Avant de modifier le projet, analyser la branche `main` et le code réellement présent.

Ne pas supposer que les contrôles sont correctement implémentés simplement parce qu'une documentation l'affirme.

Analyser au minimum les fichiers suivants.

## 4.1 Authentification

```text
src/server/auth/auth.service.ts
src/server/auth/session.ts
src/server/auth/guards.ts
src/server/auth/password.ts
src/server/actions/auth.actions.ts
```

Vérifier :

- La validité des sessions.
- L'identité réelle de l'utilisateur connecté.
- La révocation de session.
- L'état actif du compte.
- Le rattachement à l'organisation.
- Le rôle.
- L'établissement associé.
- La vérification des sessions expirées.
- La cohérence entre l'utilisateur et son établissement.

La session doit constituer la seule source d'identité pour les opérations serveur.

Ne jamais accepter un rôle, un `userId`, un `organizationId` ou un `assignedSiteId` transmis par le navigateur comme preuve d'autorisation.

## 4.2 Contrôle des permissions

```text
src/server/policies/permissions.ts
src/server/auth/guards.ts
src/lib/routes.ts
src/lib/navigation.ts
```

Vérifier :

- Les permissions de chaque rôle.
- La vérification des établissements.
- Les autorisations de lecture.
- Les autorisations d'écriture.
- Les accès indirects.
- Les contrôles appelés par les services.
- Les contrôles appelés par les Server Actions.
- Les possibilités de contournement.

## 4.3 Couche d'accès aux données

```text
src/server/dal/snapshot.ts
src/server/db/client.ts
src/server/db/schema/
```

Examiner particulièrement :

- `users`
- `sites`
- `stockBalances`
- `inventoryLots`
- `stockMovements`
- `stockTransfers`
- `replenishmentRequests`
- `replenishmentAlerts`
- `sales`
- `saleLines`
- `saleAllocations`
- `cashSessions`
- `cashMovements`
- `expenses`
- `expenseAllocations`
- `promotions`
- `promotionTargets`
- `promotionQuotaAllocations`
- `messages`
- `conversations`
- `conversationMembers`
- `notifications`
- `notificationReads`

Vérifier également les données imbriquées et les relations indirectes.

Un filtrage de la table principale ne suffit pas si les tables enfants renvoient des données étrangères.

## 4.4 Services métier

Auditer :

```text
src/server/services/commands.ts
src/server/services/catalog.service.ts
src/server/services/pricing.service.ts
src/server/services/port-receipt.service.ts
src/server/services/stock.service.ts
src/server/services/stock-count.service.ts
src/server/services/replenishment.service.ts
src/server/services/transfer.service.ts
src/server/services/sales.service.ts
src/server/services/cash.service.ts
src/server/services/promotion.service.ts
src/server/services/expense.service.ts
src/server/services/analytics.service.ts
src/server/services/export.service.ts
src/server/services/messaging.service.ts
src/server/services/notification.service.ts
src/server/services/user.service.ts
src/server/services/organization.service.ts
src/server/services/ticket.service.ts
src/server/tickets/share.ts
```

Vérifier que chaque service applique ses propres contrôles de sécurité.

La sécurité ne doit pas dépendre uniquement de `executeCommand()`.

Les services peuvent être appelés par d'autres actions ou modules. Ils doivent donc rester sûrs même lorsqu'ils sont utilisés directement.

## 4.5 Interfaces Next.js

Analyser :

```text
src/app/(erp)/layout.tsx
src/app/(erp)/boutique/layout.tsx
src/app/(erp)/entrepot/layout.tsx
src/app/(erp)/proprietaire/layout.tsx
src/app/(erp)/messages/
src/app/(erp)/notifications/
src/components/layout/WorkspaceShell.tsx
src/components/layout/AppShell.tsx
```

Vérifier les protections de toutes les routes, y compris les routes secondaires et dynamiques.

## 4.6 Tests

Analyser :

```text
tests/a-business-rules.test.ts
tests/b-auth-security.test.ts
tests/d-workflow.test.ts
tests/h-commands.test.ts
tests/j-tickets.test.ts
tests/m-exports.test.ts
tests/helpers/context.ts

e2e/auth.spec.ts
e2e/seller.spec.ts
e2e/owner.spec.ts
e2e/helpers.ts
playwright.config.ts
.github/workflows/ci.yml
```

Ajouter les fichiers de tests manquants.

## 4.7 Classification des constats

Chaque problème doit être classé :

- `CRITICAL` : exposition de données ou contournement de droits sensibles.
- `HIGH` : accès indu à un établissement, une opération ou une fonction protégée.
- `MEDIUM` : fuite d'informations non critiques, permissions trop larges, défaut de journalisation.
- `LOW` : défaut de présentation, navigation ou ergonomie qui n'entraîne pas de fuite réelle.

Pour chaque constat, préciser :

1. Fichier.
2. Fonction.
3. Comportement actuel.
4. Scénario d'exploitation.
5. Impact.
6. Correction attendue.
7. Test de non-régression.

---

# PARTIE 5 — POINTS DE VULNÉRABILITÉ DÉJÀ IDENTIFIÉS

Les éléments ci-dessous ont été relevés lors de l'examen du dépôt. Ils doivent être revérifiés à la branche de travail avant toute modification, puis corrigés.

## 5.1 CRITICAL — Fuite des conversations privées

Fichier :

`src/server/services/messaging.service.ts`

La fonction `listMessagesForActor()` comporte actuellement une condition qui permet de sélectionner les conversations `DIRECT` même lorsque l'utilisateur n'est pas membre.

Le comportement problématique est de la forme :

```ts
sql`(${conversationMembers.userId} IS NOT NULL
  OR ${conversations.scope} IN ('ALL', 'DIRECT'))`;
```

Le fait d'être dans la même organisation ne doit jamais suffire pour lire une conversation directe.

### Correction obligatoire

Un utilisateur doit être membre d'une conversation avant de pouvoir consulter ses messages.

Pour les conversations directes :

- Le premier participant ne voit que ses propres conversations.
- Le second participant ne voit que les conversations auxquelles il appartient.
- Les autres vendeurs ne peuvent pas consulter la conversation.
- Un utilisateur d'une autre boutique ne peut pas la découvrir par un identifiant.
- Le responsable central ne peut pas lire arbitrairement toutes les conversations directes.
- Le propriétaire dispose d'une supervision globale autorisée selon les règles de l'entreprise, avec journalisation des accès de supervision.

La lecture d'une conversation doit vérifier l'appartenance réelle.

Ne jamais se baser uniquement sur la portée `DIRECT`, `ALL`, `CENTRAL`, `SHOP_A` ou `SHOP_B`.

### Correction de `markMessageRead()`

La fonction ne doit jamais ajouter automatiquement un utilisateur comme membre d'une conversation simplement parce qu'il fournit un `messageId`.

Comportement requis :

```text
MESSAGE ID FOURNI
       |
       v
CHARGER LE MESSAGE ET LA CONVERSATION
       |
       v
VÉRIFIER L'APPARTENANCE
       |
       +------ NON ------> REFUS
       |
       v
VÉRIFIER L'ORGANISATION
       |
       v
MARQUER COMME LU
```

L'accès propriétaire exceptionnel doit être explicite et audité.

## 5.2 CRITICAL — Identité des conversations directes

Vérifier le comportement de `findOrCreateConversation()`.

La création d'une conversation directe doit être fondée sur l'identité exacte des participants.

Ne jamais réutiliser une conversation directe simplement parce que :

- L'organisation est identique.
- La portée est `DIRECT`.
- Le site est identique.
- Le titre est identique.

Deux vendeurs d'une même boutique peuvent échanger des conversations privées distinctes avec des personnes différentes.

Deux vendeurs de boutiques distinctes ne doivent jamais partager une conversation privée par accident.

Prévoir une clé stable et unique basée sur les participants autorisés.

La création, le rattachement des membres et l'enregistrement du premier message doivent être protégés contre les courses concurrentes.

## 5.3 CRITICAL — Données financières dans les instantanés

Fichier :

`src/server/dal/snapshot.ts`

L'analyse précédente a identifié que des utilisateurs non propriétaires peuvent recevoir des champs financiers qui ne leur sont pas destinés.

Champs concernés notamment :

- `unitCostFcfa`
- `totalCogsFcfa`
- `cogsFcfa`
- `unitCostFcfa` dans les allocations de lots.

Les réceptions centrales peuvent également transmettre les coûts d'achat au responsable central.

### Correction obligatoire

Créer des DTO par rôle.

#### OWNER

Peut recevoir :

- Coût d'achat.
- Coût des lots.
- COGS.
- Marges.
- Charges.
- Dépenses.
- Analyses financières.
- Historique des prix.
- Historique du conditionnement.
- Informations complètes de l'organisation.

#### CENTRAL_MANAGER

Peut recevoir :

- Produits.
- Stocks centraux.
- Quantités.
- Lots et références logistiques.
- Dates de réception.
- Quantités en transit.
- Alertes.
- Demandes opérationnelles.
- Transferts.
- Statuts de réception.
- Informations nécessaires à l'approvisionnement.

Il ne reçoit pas les coûts d'achat confidentiels, les COGS, les marges et les informations des caisses.

#### SELLER

Peut recevoir :

- Catalogue commercial.
- Prix applicable.
- Promotion applicable.
- Stock de son établissement.
- Quantités commerciales.
- Ses ventes.
- Ses tickets.
- Ses caisses.
- Ses notifications.
- Ses livraisons.
- Ses signalements.

Il ne reçoit jamais :

- Coût des marchandises.
- Prix d'achat.
- COGS.
- Marges.
- Charges.
- Dépenses.
- Rapports financiers globaux.
- Données de l'autre boutique.
- Données du stock central.

La protection doit se faire lors de la construction du DTO, avant le transfert des données au navigateur.

Il ne suffit pas de masquer une colonne dans React.

## 5.4 HIGH — Liste des établissements dans les instantanés vendeur

Dans `snapshot.ts`, la liste des établissements transmise au vendeur comporte une exception qui permet notamment d'inclure le site `CENTRAL_WAREHOUSE`.

Pour le vendeur, la liste opérationnelle doit se limiter à son propre établissement.

Il ne doit pas recevoir :

- Le stock central.
- Les identifiants internes du stock central lorsqu'ils ne sont pas nécessaires.
- Les sites étrangers à son périmètre.
- Les détails de l'autre boutique.

Les noms commerciaux des produits et catégories peuvent rester partagés, car le catalogue est administré de manière centrale. Cette visibilité ne doit pas entraîner l'exposition des données opérationnelles des autres établissements.

## 5.5 HIGH — Liste des utilisateurs dans le snapshot vendeur

Le vendeur ne doit pas recevoir la liste complète des utilisateurs de l'entreprise.

Dans le DTO vendeur :

- Ne pas exposer les emails de tous les utilisateurs.
- Ne pas exposer les identifiants de tous les vendeurs.
- Ne pas exposer les affectations des autres boutiques.
- Ne pas exposer les informations de compte.
- Ne pas exposer les données de session.

Lorsque l'interface doit afficher un interlocuteur autorisé, transmettre uniquement les informations strictement nécessaires, selon les droits de communication.

## 5.6 HIGH — Seuils de stock

Les seuils des boutiques peuvent être chargés à l'échelle de l'organisation.

Le vendeur A ne doit pas recevoir les seuils de la boutique B.

Appliquer le filtre d'établissement au moment de la lecture.

Le responsable central peut consulter les seuils des deux boutiques pour organiser les approvisionnements.

Le propriétaire conserve la vue globale.

## 5.7 HIGH — Historique des tarifs et conditionnements

Les vendeurs n'ont pas besoin de recevoir tous les historiques de prix et de conditionnement.

Réserver l'historique administratif au propriétaire.

Le vendeur reçoit uniquement le prix commercial applicable à son opération.

Le responsable central reçoit uniquement les données de conditionnement nécessaires à ses opérations logistiques.

## 5.8 HIGH — Promotions et cibles

Une promotion destinée exclusivement à la boutique B ne doit pas être révélée à la boutique A.

Vérifier :

- Promotion principale.
- Produits concernés.
- Catégories concernées.
- Boutiques cibles.
- Quotas promotionnels.
- Consommation du quota.
- Historique de la promotion.

Le vendeur doit recevoir uniquement la partie de la promotion qui concerne son établissement.

Ne pas transmettre la liste des autres boutiques ciblées.

## 5.9 HIGH — Mouvements de stock

Un vendeur peut consulter les mouvements nécessaires à son exploitation.

Il ne doit pas obtenir :

- Le stock central détaillé.
- Les mouvements privés de l'autre boutique.
- Les réceptions du port.
- Les mouvements entre d'autres établissements.
- Les coûts des lots étrangers.

Pour un transfert qui lui est destiné, le vendeur doit seulement obtenir les informations nécessaires à la réception.

Le propriétaire conserve l'historique complet.

Le responsable central conserve la visibilité logistique nécessaire.

## 5.10 HIGH — Expéditions

Fichier :

`src/server/services/transfer.service.ts`

Renforcer la vérification de la provenance et de la destination du transfert.

Lors d'une expédition par `CENTRAL_MANAGER`, contrôler systématiquement :

- Organisation du transfert.
- Établissement source.
- Type de l'établissement source.
- Rattachement du responsable central.
- Établissement destination.
- Type boutique de la destination.
- Approbation propriétaire.
- Quantité approuvée.
- Quantité disponible.
- Absence d'expédition antérieure incompatible.

Le responsable central ne doit jamais pouvoir expédier à partir d'un stock d'une boutique.

Le vendeur ne peut pas expédier de marchandises.

Le propriétaire peut superviser et autoriser les opérations globales dans le respect du journal d'audit.

## 5.11 HIGH — Affectations utilisateur / établissement

Fichiers :

```text
src/server/auth/session.ts
src/server/auth/guards.ts
src/server/services/user.service.ts
src/server/db/schema/organization.ts
```

Vérifier les invariants suivants :

```text
OWNER
  assignedSiteId = null

CENTRAL_MANAGER
  assignedSiteId = site CENTRAL_WAREHOUSE

SELLER
  assignedSiteId = site SHOP
```

Vérifier également :

- Le site appartient à la même organisation.
- Le site est actif.
- Un vendeur n'est affecté qu'à une boutique active.
- Un responsable central n'est affecté qu'à l'entrepôt central.
- Aucun rôle opérationnel ne peut modifier son propre site.
- Le changement d'affectation est réservé au propriétaire.
- Les sessions doivent être révoquées après une modification sensible de l'affectation.

Utiliser les contraintes SQL adaptées, y compris une protection contre les affectations multiples contradictoires lorsqu'elle est nécessaire.

---

# PARTIE 6 — ARCHITECTURE DE SÉCURITÉ À METTRE EN PLACE

Créer un système de sécurité centralisé et réutilisable.

## 6.1 Source unique d'identité

L'acteur courant doit provenir exclusivement de :

`src/server/auth/session.ts`

L'utilisateur connecté doit être résolu depuis sa session serveur et la base de données.

Créer ou renforcer un objet `Actor` contenant :

```ts
type Actor = {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: Role;
  siteId: string | null;
  siteType: SiteType | null;
  siteCode: string | null;
  isActive: boolean;
};
```

Ne jamais construire cet acteur à partir de données arbitraires du client.

## 6.2 Validation de cohérence de l'acteur

Créer une validation centralisée :

```ts
assertValidActor(actor);
```

Cette validation doit vérifier :

- Compte actif.
- Organisation existante.
- Établissement existant lorsque nécessaire.
- Établissement actif.
- Organisation du site identique à celle de l'utilisateur.
- Cohérence entre rôle et type de site.

En cas d'incohérence, refuser l'opération et enregistrer un événement de sécurité.

Un vendeur affecté par erreur au site central ne doit pas recevoir un espace vendeur fonctionnel.

Un responsable central affecté à une boutique ne doit pas obtenir un accès d'entrepôt.

Un propriétaire doit rester indépendant de tout rattachement opérationnel.

## 6.3 Fonctions centralisées de contrôle

Conserver ou renforcer :

```ts
hasPermission();
assertPermission();
assertSiteAccess();
canViewSite();
```

Ajouter, si nécessaire :

```ts
requireActor();
assertValidActor();
assertOrganizationAccess();
assertSiteType();
assertCanReadResource();
assertCanWriteResource();
assertConversationMember();
```

Les fonctions doivent être réutilisables.

Éviter de copier des contrôles différents dans chaque composant.

## 6.4 Contrôle des ressources par leur véritable site

Lorsqu'un utilisateur fournit un identifiant :

- Transfert.
- Vente.
- Caisse.
- Conversation.
- Message.
- Notification.
- Stock.
- Lot.
- Réception.
- Dépense.
- Promotion.

Le serveur doit charger la ressource depuis la base, vérifier son organisation et déterminer son véritable établissement.

Ne jamais faire confiance au `siteId` envoyé dans la requête.

Exemple :

Un vendeur A transmet le `transferId` d'un transfert destiné à B.

Le serveur doit charger ce transfert, vérifier `destinationSiteId`, puis refuser la requête si le site est différent de celui du vendeur.

Un contrôle basé uniquement sur le fait que l'identifiant est un UUID valide n'a aucune valeur de sécurité.

## 6.5 Principes de moindre privilège

Toutes les permissions doivent être refusées par défaut.

Aucune permission nouvelle ne doit être attribuée automatiquement à un rôle.

Chaque nouvelle action métier doit préciser :

- Le rôle autorisé.
- Le site autorisé.
- L'organisation autorisée.
- La nature de l'opération.
- Les données accessibles.
- Le résultat autorisé.

---

# PARTIE 7 — PROTECTION DES ROUTES NEXT.JS

## 7.1 Espaces distincts

Conserver les espaces actuels :

```text
/proprietaire/*
/entrepot/*
/boutique/*
```

Les deux boutiques peuvent partager `/boutique/*`.

Ne pas créer une séparation artificielle de navigation si le système est déjà organisé autour du site attribué à l'utilisateur.

La séparation doit être réalisée par les contrôles serveur.

## 7.2 Guards obligatoires

Les layouts doivent contrôler :

- Session.
- Rôle.
- État actif.
- Organisation.
- Site.
- Type du site.
- Cohérence de l'affectation.

### Propriétaire

```ts
await requirePageActor(["OWNER"]);
```

### Entrepôt

```ts
await requirePageActor(["CENTRAL_MANAGER"]);
```

Avec vérification de rattachement à `CENTRAL_WAREHOUSE`.

### Boutique

```ts
await requirePageActor(["SELLER"]);
```

Avec vérification de rattachement à un site `SHOP`.

Ne pas considérer qu'un contrôle de rôle suffit.

## 7.3 Navigation directe

Tester tous les accès suivants.

Vendeur A :

```text
/proprietaire/dashboard
/entrepot/dashboard
/boutique/vente
/boutique/stock
/boutique/receptions
/boutique/signalements
```

Le vendeur A doit être redirigé depuis les espaces propriétaire et entrepôt vers son espace vendeur légitime.

Il doit accéder aux pages boutique communes seulement avec les données de A.

Le même comportement s'applique au vendeur B.

Responsable central :

```text
/proprietaire/dashboard
/boutique/vente
/boutique/stock
/entrepot/dashboard
```

Il ne doit accéder qu'à son espace opérationnel autorisé.

Propriétaire :

```text
/proprietaire/dashboard
/proprietaire/stocks
/proprietaire/approvisionnements
/proprietaire/rapports
```

Il doit pouvoir consulter tous les établissements via son espace propriétaire.

## 7.4 Routes dynamiques

Toutes les routes contenant des identifiants doivent vérifier l'appartenance de la ressource.

Ne pas utiliser uniquement une protection de layout.

Une route peut être protégée tout en affichant une ressource étrangère si le chargement de ses données n'est pas filtré.

---

# PARTIE 8 — ISOLATION DES DONNÉES DANS LE DAL

Fichier central :

`src/server/dal/snapshot.ts`

La fonction `buildSnapshot(actor)` doit devenir une fonction de construction de données strictement cloisonnée.

## 8.1 Séparer les DTO par rôle

Créer des types distincts :

```ts
OwnerSnapshot;
CentralSnapshot;
SellerSnapshot;
```

Utiliser un discriminant explicite.

Exemple :

```ts
type SecureSnapshot =
  | { role: "OWNER"; state: OwnerSnapshot }
  | { role: "CENTRAL_MANAGER"; state: CentralSnapshot }
  | { role: "SELLER"; state: SellerSnapshot };
```

Si la migration complète de `ErpDatabaseState` nécessite une étape intermédiaire, conserver une structure compatible temporairement mais sans transmettre de propriétés interdites.

Ne pas laisser un type commun contenir des champs sensibles simplement facultatifs.

Le DTO du vendeur ne doit même pas comporter de champs comme `unitCostFcfa` ou `totalCogsFcfa`.

## 8.2 Filtrage OWNER

Le propriétaire peut recevoir les données complètes de son organisation.

Toutes les requêtes restent filtrées par :

`actor.organizationId`

Le propriétaire ne doit jamais pouvoir consulter une autre organisation.

## 8.3 Filtrage CENTRAL_MANAGER

Le responsable central reçoit les informations nécessaires à :

- L'entrepôt.
- L'approvisionnement des boutiques.
- Les alertes.
- Les stocks opérationnels des boutiques.
- Les transferts.
- Les demandes.
- Le suivi logistique.

Il ne reçoit pas les informations financières confidentielles ou les détails de caisse.

Il ne reçoit pas les historiques privés des vendeurs.

Il ne reçoit pas les identifiants de session ni les hashes.

## 8.4 Filtrage SELLER

Les requêtes doivent être filtrées par :

```ts
eq(table.organizationId, actor.organizationId);
eq(table.siteId, actor.siteId);
```

Adapter les conditions aux ressources ayant plusieurs établissements ou des relations imbriquées.

Le vendeur A ne doit obtenir que les ressources de la boutique A.

Le vendeur B ne doit obtenir que les ressources de la boutique B.

## 8.5 Filtrage des relations imbriquées

Ne pas charger toutes les lignes enfants d'une organisation avant de les transmettre au client.

Filtrer également :

- Lignes de transfert.
- Événements de transfert.
- Lignes de réapprovisionnement.
- Événements de réapprovisionnement.
- Allocations de lots.
- Lignes de vente.
- Paiements.
- Mouvements de caisse.
- Quotas promotionnels.
- Notifications.
- Membres de conversation.
- Messages.
- Pièces jointes.

Pour les ressources enfants, vérifier l'appartenance de la ressource par une relation SQL fiable vers l'établissement et l'organisation.

Ne pas se contenter d'un filtre JavaScript après chargement lorsque le filtrage peut être réalisé au niveau de la requête SQL.

## 8.6 Données commerciales communes

Le catalogue des produits est partagé par l'entreprise.

Un vendeur peut recevoir :

- Nom du poisson.
- Catégorie.
- Référence commerciale.
- Unité de vente.
- Prix applicable.
- Image publique du produit.

Cette visibilité du catalogue ne l'autorise pas à voir :

- Les stocks des autres sites.
- Les coûts d'achat.
- Les réceptions du port.
- Les approvisionnements.
- Les marges.

---

# PARTIE 9 — SÉCURISATION DES SERVICES MÉTIER

Chaque service doit être sécurisé individuellement.

## 9.1 Ventes

Fichier :

`src/server/services/sales.service.ts`

Règles :

- Vendeur A : ventes de A uniquement.
- Vendeur B : ventes de B uniquement.
- Responsable central : aucune vente au détail.
- Propriétaire : consultation globale et supervision.

Lors de la création d'une vente :

- Vérifier l'acteur.
- Vérifier la boutique.
- Vérifier la session de caisse.
- Vérifier que la caisse appartient au vendeur.
- Vérifier que le site de la caisse correspond à son affectation.
- Vérifier les produits et les prix applicables.
- Enregistrer la vente dans le bon établissement.

Le vendeur ne doit pas pouvoir imposer le site d'une autre boutique dans le payload.

Les tickets doivent suivre la même règle.

## 9.2 Caisses

Fichier :

`src/server/services/cash.service.ts`

Règles :

- Le vendeur ne peut utiliser que sa propre caisse.
- Le vendeur ne peut pas ouvrir la caisse d'une autre boutique.
- Le vendeur ne peut pas fermer la caisse d'un autre utilisateur.
- Le vendeur ne peut pas modifier une session déjà clôturée.
- Le responsable central ne consulte pas les détails des caisses.
- Le propriétaire peut tout consulter.

Chaque `sessionId` doit être vérifié en base.

## 9.3 Réapprovisionnements

Fichier :

`src/server/services/replenishment.service.ts`

Règles :

- Le vendeur signale un besoin pour sa boutique.
- Le responsable central propose un réapprovisionnement pour une boutique.
- Le propriétaire autorise ou refuse.
- Le responsable central ne s'auto-approuve jamais.
- Le vendeur ne peut pas proposer un réapprovisionnement administratif.
- Le responsable central ne peut pas approuver une décision.
- Une demande étrangère ne doit jamais être modifiable.

Chaque demande est vérifiée avec son `organizationId` et son site cible.

## 9.4 Transferts

Fichier :

`src/server/services/transfer.service.ts`

Règles :

- L'entrepôt central est la source des transferts.
- Une boutique est la destination.
- Le transfert doit être approuvé avant expédition.
- Le responsable central ne peut expédier que depuis son entrepôt.
- Le vendeur ne peut confirmer que la réception destinée à sa boutique.
- Une boutique ne peut jamais réceptionner le transfert de l'autre.
- Le propriétaire conserve le contrôle global.

Ne jamais accepter une destination modifiée côté client.

## 9.5 Inventaires

Fichier :

`src/server/services/stock-count.service.ts`

Le responsable central effectue le point journalier central.

Le vendeur ne peut pas réaliser le point journalier de l'entrepôt.

Les ajustements sont réservés au propriétaire.

Les identifiants d'anomalies doivent être contrôlés par leur véritable site en base.

## 9.6 Arrivages

Fichier :

`src/server/services/port-receipt.service.ts`

Seul le propriétaire ou le responsable central autorisé peut gérer les arrivages selon les permissions définies.

Un vendeur n'accède jamais aux arrivages du port.

Un responsable central ne peut pas créer une réception dans une boutique à partir d'un simple paramètre envoyé au serveur.

## 9.7 Catalogue et prix

Fichiers :

```text
src/server/services/catalog.service.ts
src/server/services/pricing.service.ts
src/server/services/promotion.service.ts
```

Seul le propriétaire peut :

- Créer un produit.
- Modifier un produit.
- Modifier une catégorie.
- Fixer un prix.
- Modifier le conditionnement.
- Modifier les seuils.
- Créer une promotion.
- Arrêter une promotion.

Le vendeur reçoit uniquement les informations applicables à son activité.

Le responsable central ne peut pas modifier les paramètres commerciaux.

## 9.8 Charges et finances

Fichiers :

```text
src/server/services/expense.service.ts
src/server/services/analytics.service.ts
src/server/services/export.service.ts
```

Seul le propriétaire possède `EXPENSE_MANAGE` et `FINANCE_VIEW`.

Les appels directs par un vendeur ou un responsable central doivent être refusés.

Les résultats financiers ne doivent jamais être injectés dans un snapshot opérationnel.

Les exports sont soumis aux mêmes restrictions que les écrans.

## 9.9 Utilisateurs

Fichier :

`src/server/services/user.service.ts`

Seul le propriétaire peut :

- Créer un vendeur.
- Affecter un vendeur à une boutique.
- Créer le responsable central.
- Désactiver un compte.
- Réactiver un compte.
- Modifier les affectations.

Un vendeur ne peut pas modifier son rôle ou son site.

Le responsable central ne peut pas créer de compte.

Le changement d'affectation doit révoquer les sessions existantes afin de prévenir la réutilisation d'une ancienne session avec un ancien périmètre.

---

# PARTIE 10 — MESSAGERIE ET NOTIFICATIONS

La messagerie doit être sécurisée comme un domaine sensible.

## 10.1 Règles de communication

OWNER :

- Peut communiquer avec tous les utilisateurs.
- Peut envoyer une annonce générale.
- Peut contacter une boutique.
- Peut contacter le responsable central.
- Peut superviser les communications de l'entreprise selon la politique d'audit.

CENTRAL_MANAGER :

- Peut communiquer avec le propriétaire.
- Peut communiquer avec la boutique A.
- Peut communiquer avec la boutique B.
- Peut suivre les conversations opérationnelles qui le concernent.
- Ne peut pas rejoindre une conversation privée sans autorisation.

SELLER A :

- Peut communiquer avec le responsable central.
- Peut contacter le propriétaire selon les règles de communication définies.
- Peut communiquer dans son groupe autorisé de boutique.
- Ne peut pas contacter directement le vendeur B si l'accès inter-boutiques est interdit.
- Ne peut pas rejoindre une conversation B.
- Ne peut pas consulter les messages privés de B.

SELLER B suit les mêmes règles symétriques.

## 10.2 Membres de conversation

Tout accès à une conversation doit vérifier :

- Organisation.
- Identité.
- Appartenance.
- Portée de communication.
- Rôle.
- Site autorisé.

La liste des membres ne doit pas être construite à partir d'un identifiant librement fourni par le navigateur.

Seul un service contrôlé peut créer ou ajouter des membres.

## 10.3 Lecture des messages

Le vendeur ne doit jamais pouvoir récupérer les messages privés d'un autre site.

Le propriétaire peut posséder un droit de supervision globale, mais les accès de consultation aux conversations privées doivent produire un événement d'audit spécifique.

Ne jamais exposer les messages privés de tous les utilisateurs dans un snapshot commun.

## 10.4 Pièces jointes

Toute pièce jointe doit suivre le contrôle de la conversation dont elle dépend.

Le téléchargement doit vérifier l'appartenance ou le droit de supervision.

Ne pas exposer des clés de stockage confidentielles ou des URL permanentes publiques.

## 10.5 Notifications

Fichier :

`src/server/services/notification.service.ts`

Les notifications sont également cloisonnées.

SELLER A :

- Notifications destinées à son rôle et à son site.
- Annonces générales explicitement autorisées.
- Aucune notification privée réservée à B.

SELLER B :

- Notifications destinées à son rôle et à son site.
- Annonces générales explicitement autorisées.
- Aucune notification privée réservée à A.

CENTRAL_MANAGER :

- Alertes opérationnelles des deux boutiques.
- Événements de l'entrepôt.
- Communications nécessaires au réapprovisionnement.

OWNER :

- Notifications générales.
- Alertes globales.
- Événements financiers.
- Événements de sécurité.
- Toutes les alertes importantes.

`markNotificationRead()` doit appliquer les mêmes contrôles que la lecture.

---

# PARTIE 11 — PROTECTION DES TICKETS, EXPORTS ET URL PUBLIQUES

## 11.1 Tickets de vente

Fichier :

`src/server/services/ticket.service.ts`

Un vendeur ne peut lire que les tickets de sa boutique.

Un responsable central ne peut pas lire les tickets commerciaux.

Le propriétaire peut lire tous les tickets de l'organisation.

Un identifiant de ticket inexistant et un ticket appartenant à un autre site doivent produire une réponse externe équivalente, idéalement une 404, afin de ne pas révéler l'existence de la ressource.

## 11.2 Partage de tickets

Fichiers :

```text
src/server/actions/ticket.actions.ts
src/server/tickets/share.ts
```

Conserver le mécanisme de partage signé lorsqu'il est nécessaire.

Un lien partagé doit :

- Être limité à un seul ticket.
- Être signé.
- Expirer selon une durée déterminée.
- Ne permettre aucune mutation.
- Ne pas donner accès à l'ensemble des ventes.
- Ne pas permettre de deviner les autres tickets.

Le partage public est une exception explicite et limitée ; il ne constitue jamais un moyen d'accès à l'ERP.

## 11.3 Exports

Fichiers :

```text
src/server/actions/export.actions.ts
src/server/services/export.service.ts
```

Vérifier chaque type de jeu de données exportable.

OWNER : exports financiers et administratifs autorisés.

CENTRAL_MANAGER : uniquement exports opérationnels explicitement autorisés, avec filtrage des sites et sans coûts confidentiels.

SELLER : aucun export global. Un éventuel document personnel ou ticket doit être limité aux données commerciales autorisées.

Un utilisateur ne doit pas contourner le périmètre par un export paginé.

Chaque page d'export doit recalculer ou vérifier le périmètre côté serveur.

---

# PARTIE 12 — PROTECTION DES CACHES ET DES DONNÉES TRANSMISES AU NAVIGATEUR

Vérifier les mécanismes Next.js et React.

Les données personnalisées d'un utilisateur ne doivent jamais être mises dans un cache partagé entre les rôles ou les établissements.

Contrôler :

- `cache()`.
- `unstable_cache()` si présent.
- Les fonctions de fetch.
- La mise en cache des pages.
- Les Server Components.
- Les Server Actions.
- Les réponses API.
- Les données initiales du store React.
- Les revalidations.

Les snapshots personnalisés doivent être dynamiques et privés.

Appliquer les règles adaptées à une réponse contenant des données privées, notamment `Cache-Control: private, no-store` lorsqu'une réponse HTTP personnalisée l'exige.

Ne pas utiliser une clé de cache uniquement basée sur l'organisation si le résultat dépend aussi de l'utilisateur ou du site.

Lors d'une déconnexion :

- Effacer l'état client.
- Réinitialiser le store.
- Empêcher la réutilisation de données affichées dans la session précédente.
- Révoquer la session côté serveur.

Lors d'un changement de compte, il ne doit rester aucune donnée de la boutique précédente dans le navigateur.

---

# PARTIE 13 — PROTECTION DE LA BASE NEON

La base PostgreSQL ne doit pas être considérée comme protégée simplement parce que les requêtes passent par Drizzle.

## 13.1 Accès serveur uniquement

- Aucune connexion Neon dans un composant client.
- Aucun secret dans le bundle navigateur.
- Aucun endpoint public permettant d'exécuter une requête SQL arbitraire.
- Aucun accès direct au compte propriétaire par une fonction publique.
- Aucune clé privilégiée dans les variables exposées au navigateur.

Vérifier que tous les modules DB sensibles portent la protection serveur adaptée.

## 13.2 Intégrité des relations

Renforcer lorsque nécessaire :

- Les clés étrangères.
- Les contraintes d'organisation.
- Les contraintes de rôle et de site.
- L'unicité des affectations actives.
- Les contraintes de cohérence.
- Les relations entre utilisateur et établissement.
- Les relations entre transfert et sites.
- Les relations entre conversation et membres.

Les relations ne doivent pas permettre de rattacher une ressource d'une organisation à une autre.

## 13.3 Row-Level Security — si applicable

Étudier la mise en place de politiques PostgreSQL supplémentaires.

Ne pas activer une RLS partielle qui bloque l'application tout en créant une fausse impression de sécurité.

Si une RLS est mise en place :

- Définir précisément l'identité SQL de l'utilisateur courant.
- Utiliser des paramètres de contexte de transaction de manière contrôlée.
- Empêcher un utilisateur de modifier ce contexte depuis le navigateur.
- Prévoir le traitement du rôle OWNER.
- Tester chaque rôle.
- Tester chaque établissement.
- Tester les transactions et les connexions poolées.
- Tester les migrations et les scripts de maintenance.

Si le modèle de connexion Neon retenu ne permet pas une protection RLS fiable dans les conditions du projet, documenter le blocage et renforcer les permissions au niveau du DAL et des requêtes.

Ne pas prétendre que la RLS est active si elle ne l'est pas.

---

# PARTIE 14 — TRAÇABILITÉ ET DÉTECTION DES TENTATIVES D'ACCÈS

Le système doit permettre au propriétaire de savoir lorsqu'un utilisateur tente de sortir de son périmètre.

Créer ou renforcer le journal de sécurité.

Événements à enregistrer :

- Accès refusé à un espace.
- Tentative d'accès à un autre établissement.
- Tentative de lecture d'une ressource étrangère.
- Tentative de modification de prix.
- Tentative d'accès financier.
- Tentative d'approbation interdite.
- Tentative de lecture d'une conversation privée.
- Tentative d'ajout à une conversation.
- Tentative d'utilisation d'une session invalide.
- Affectation incohérente.
- Échec répété d'une autorisation sensible.

Chaque événement peut contenir :

- Identifiant de l'utilisateur.
- Rôle.
- Site attribué.
- Site ciblé si disponible.
- Type d'opération.
- Ressource concernée.
- Horodatage.
- Résultat.
- Motif du refus.
- Identifiant de corrélation.

Ne pas enregistrer les mots de passe, les jetons de session, les secrets ou les contenus privés complets dans le journal.

Les événements doivent être accessibles au propriétaire dans un module de supervision.

Éviter de signaler comme incident une simple navigation erronée sans risque particulier, mais conserver une trace des tentatives d'accès réellement interdites.

Prévoir une détection de tentatives répétées et un mécanisme de limitation de débit lorsque nécessaire.

---

# PARTIE 15 — TESTS DE SÉCURITÉ OBLIGATOIRES

Les tests doivent prouver qu'un accès refusé ne retourne aucune donnée et ne produit aucun effet de bord.

Créer une suite dédiée :

```text
tests/security/
  route-access.test.ts
  site-isolation.test.ts
  snapshot-privacy.test.ts
  service-authorization.test.ts
  messaging-isolation.test.ts
  notification-isolation.test.ts
  resource-ownership.test.ts
  finance-privacy.test.ts
  session-security.test.ts
```

Conserver et améliorer les tests métier existants.

## 15.1 Jeu d'utilisateurs de test

Prévoir au minimum :

```text
OWNER
CENTRAL_MANAGER

SELLER_A1
SELLER_A2

SELLER_B1
SELLER_B2
```

Les deux vendeurs de chaque boutique permettent de tester les accès intra-boutique et inter-boutiques.

Prévoir également une organisation secondaire de test afin de vérifier l'isolation entre organisations.

## 15.2 Tests de routes

### SELLER A

Vérifier :

- Accès à `/boutique/vente`.
- Accès à `/boutique/caisse`.
- Accès à `/boutique/stock`.
- Accès à `/boutique/receptions`.
- Accès aux signalements de A.

Refuser :

- `/proprietaire/dashboard`.
- `/proprietaire/rapports`.
- `/proprietaire/utilisateurs`.
- `/entrepot/dashboard`.
- `/entrepot/arrivages`.
- `/entrepot/stocks`.
- Toute ressource de la boutique B.

### SELLER B

Effectuer les tests symétriques.

### CENTRAL_MANAGER

Autoriser :

- `/entrepot/dashboard`.
- `/entrepot/arrivages`.
- `/entrepot/stocks`.
- `/entrepot/inventaire`.
- `/entrepot/demandes`.
- `/entrepot/transferts`.

Refuser :

- `/proprietaire/dashboard`.
- `/proprietaire/rapports`.
- `/proprietaire/charges`.
- `/proprietaire/utilisateurs`.
- Les interfaces vendeurs.

### OWNER

Autoriser :

- L'ensemble de l'espace propriétaire.
- La consultation de tous les établissements.
- La supervision globale.

Ne pas lui permettre d'accéder à une autre organisation.

## 15.3 Tests de manipulation de paramètres

Pour chaque fonction serveur, tester la manipulation des paramètres :

- `siteId`.
- `organizationId`.
- `userId`.
- `saleId`.
- `sessionId`.
- `transferId`.
- `productId`.
- `lotId`.
- `conversationId`.
- `messageId`.
- `notificationId`.
- `expenseId`.
- `promotionId`.
- `anomalyId`.

Un vendeur ne doit pas pouvoir modifier le `siteId` transmis pour atteindre une autre boutique.

Le serveur doit retrouver la véritable appartenance de la ressource.

## 15.4 Tests de confidentialité des snapshots

Pour SELLER A, vérifier que les données suivantes sont absentes du JSON final :

- Site B.
- Stock B.
- Ventes B.
- Caisses B.
- Charges.
- Dépenses.
- Coûts d'achat.
- COGS.
- Marges.
- Prix historiques non nécessaires.
- Quotas des promotions de B.
- Messages privés de B.
- Identifiants des utilisateurs non autorisés.
- Stock central détaillé.
- Réceptions du port.

Pour SELLER B, effectuer le test inverse.

Pour CENTRAL_MANAGER :

- Les stocks et demandes opérationnelles des deux boutiques sont visibles si nécessaires.
- Les données de caisse ne sont pas visibles.
- Les marges ne sont pas visibles.
- Les coûts confidentiels ne sont pas visibles.
- Les conversations privées étrangères ne sont pas visibles.
- Les paramètres propriétaire ne sont pas visibles.

Pour OWNER :

- Les données nécessaires à la supervision globale sont présentes.
- Les données d'une organisation étrangère sont absentes.

Attention : un test doit inspecter les objets JSON complets, pas uniquement ce qui apparaît à l'écran.

## 15.5 Tests de messagerie

Créer notamment les tests suivants :

1. Un vendeur A ne peut pas lire une conversation privée de B.
2. Un vendeur B ne peut pas lire une conversation privée de A.
3. Un vendeur ne peut pas rejoindre une conversation par `messageId`.
4. Un utilisateur non membre ne peut pas marquer un message comme lu.
5. Deux conversations directes distinctes ne sont jamais fusionnées.
6. Un vendeur ne rejoint pas un groupe d'une autre boutique.
7. Le responsable central accède aux communications opérationnelles autorisées.
8. Le propriétaire dispose de la supervision globale selon la politique définie.
9. Les accès exceptionnels du propriétaire sont journalisés.
10. Un identifiant de conversation appartenant à une autre organisation est refusé.

## 15.6 Tests de transferts

1. Le vendeur A reçoit un transfert destiné à A.
2. Le vendeur A ne peut pas recevoir celui de B.
3. Le vendeur B ne peut pas recevoir celui de A.
4. Le responsable central expédie uniquement à partir de l'entrepôt.
5. Le responsable central ne peut pas modifier la destination après approbation.
6. Un vendeur ne peut pas expédier.
7. Une demande non approuvée ne produit aucun transfert expédiable.
8. Un transfert d'une autre organisation est toujours refusé.

## 15.7 Tests de caisse et ventes

1. Vendeur A ne peut pas ouvrir une caisse B.
2. Vendeur B ne peut pas fermer une caisse A.
3. Vendeur A ne peut pas consulter l'historique des caisses B.
4. Vendeur A ne peut pas créer une vente dans B.
5. Le responsable central ne peut pas consulter les données financières des vendeurs.
6. Le propriétaire peut consulter toutes les caisses.
7. Un vendeur ne peut pas lire un ticket d'une autre boutique.

## 15.8 Tests de permissions sensibles

Vérifier que :

- Le vendeur ne modifie pas les prix.
- Le vendeur ne modifie pas les produits.
- Le vendeur ne crée pas de promotion.
- Le vendeur ne modifie pas les seuils.
- Le vendeur ne crée pas de charge.
- Le vendeur ne valide pas un ajustement.
- Le responsable central ne valide pas un réapprovisionnement.
- Le responsable central ne modifie pas les utilisateurs.
- Le responsable central ne crée pas une dépense.
- Le propriétaire conserve tous ses pouvoirs de gestion.

---

# PARTIE 16 — TESTS PLAYWRIGHT ET PARCOURS RÉELS

Créer ou renforcer les suites :

```text
e2e/auth.spec.ts
e2e/seller.spec.ts
e2e/central.spec.ts
e2e/owner.spec.ts
e2e/access-isolation.spec.ts
e2e/messaging-security.spec.ts
```

Tous les parcours doivent utiliser de véritables sessions de test.

Ne pas se limiter à la navigation et au masquage visuel des onglets.

## Scénario E2E principal

1. Connexion avec SELLER A.
2. Vérification de l'espace boutique A.
3. Tentative d'ouverture du dashboard propriétaire.
4. Tentative d'ouverture de l'entrepôt.
5. Tentative d'accès au stock B via une URL ou un identifiant.
6. Tentative de lecture d'un ticket B.
7. Tentative de lecture d'un message privé B.
8. Tentative d'accès aux données financières.
9. Vérification qu'aucune donnée interdite n'a été reçue.
10. Déconnexion.

Répéter avec SELLER B.

## Scénario CENTRAL_MANAGER

1. Connexion.
2. Vérification du dashboard entrepôt.
3. Consultation des alertes A et B.
4. Consultation des demandes opérationnelles.
5. Tentative d'ouverture de l'espace propriétaire.
6. Tentative d'accès aux caisses.
7. Tentative d'accès aux marges.
8. Tentative d'approbation d'un réapprovisionnement.
9. Tentative d'accès à un message privé non autorisé.
10. Vérification des refus.

## Scénario OWNER

1. Connexion.
2. Vérification du dashboard global.
3. Consultation du stock central.
4. Consultation de A.
5. Consultation de B.
6. Consultation des ventes.
7. Consultation des caisses.
8. Consultation des charges.
9. Consultation des promotions.
10. Consultation de l'audit.
11. Consultation des alertes de sécurité.

Le propriétaire doit pouvoir avoir une vision globale sans contourner les règles de cohérence de l'application.

---

# PARTIE 17 — CORRECTIONS DE L'INTERFACE

Une fois la sécurité serveur assurée, améliorer l'interface afin qu'elle reflète correctement les droits.

## 17.1 Navigation vendeur

Afficher uniquement :

- Nouvelle vente.
- Ma caisse.
- Stock de ma boutique.
- Mes réceptions.
- Signaler un manque.
- Messagerie autorisée.
- Notifications autorisées.
- Mon compte.

Ne jamais afficher les onglets entrepôt ou propriétaire.

## 17.2 Navigation CENTRAL_MANAGER

Afficher :

- Tableau entrepôt.
- Arrivages.
- Stocks centraux.
- Point journalier.
- Demandes et alertes.
- Transferts.
- Messagerie opérationnelle.
- Notifications.
- Mon compte.

Ne jamais afficher les onglets de finance propriétaire.

## 17.3 Navigation OWNER

Afficher :

- Vue générale.
- Établissements.
- Entrepôt.
- Boutiques.
- Stocks.
- Réapprovisionnements.
- Catalogue.
- Prix.
- Promotions.
- Ventes et caisses.
- Charges.
- Rapports.
- Utilisateurs.
- Messagerie.
- Notifications.
- Supervision.
- Paramètres.

La navigation est une représentation des droits, jamais leur unique mécanisme d'application.

## 17.4 UX des refus

En cas d'accès interdit :

- Ne pas afficher de page blanche.
- Ne pas révéler l'existence d'une ressource privée.
- Afficher un message de refus adapté.
- Rediriger vers l'espace légitime lorsque c'est une navigation.
- Retourner une erreur serveur contrôlée pour une mutation.
- Ne pas exposer les détails internes de la requête SQL.

---

# PARTIE 18 — QUALITÉ DU CODE ET ORGANISATION

Ne pas ajouter des gardes différents et contradictoires dans chaque fichier.

Créer une architecture cohérente.

Proposition :

```text
src/server/
├── auth/
│   ├── session.ts
│   ├── guards.ts
│   └── auth.service.ts
│
├── policies/
│   ├── permissions.ts
│   ├── actor.policy.ts
│   ├── site.policy.ts
│   ├── resource.policy.ts
│   └── communication.policy.ts
│
├── dal/
│   ├── snapshot.ts
│   ├── owner-snapshot.ts
│   ├── central-snapshot.ts
│   └── seller-snapshot.ts
│
├── actions/
│
├── services/
│
└── security/
    ├── security-audit.service.ts
    ├── resource-access.service.ts
    └── rate-limit.service.ts
```

Cette structure est une cible d'organisation.

Réutiliser les fichiers existants lorsqu'ils sont solides.

Ne pas multiplier inutilement les fichiers ou les abstractions.

Respecter les conventions déjà présentes dans le projet si elles restent cohérentes.

Activer TypeScript strict et conserver une couverture de tests adaptée.

---

# PARTIE 19 — PLAN D'EXÉCUTION PHASE PAR PHASE

Tu dois réellement exécuter les corrections.

Ne te limite pas à un rapport.

Ne remplace pas une correction par une recommandation.

Travaille sur une branche dédiée.

## PHASE 0 — Audit technique et préparation

1. Vérifier le commit actuel.
2. Vérifier la branche.
3. Examiner les protections Git.
4. Lire les fichiers concernés.
5. Cartographier toutes les routes.
6. Cartographier toutes les Server Actions.
7. Cartographier toutes les lectures de données.
8. Cartographier toutes les mutations.
9. Identifier les ressources avec `organizationId` et `siteId`.
10. Inventorier les tests existants.
11. Créer une branche dédiée :

`security/strict-site-isolation`

Livrables :

- Rapport des vulnérabilités.
- Matrice des accès vérifiée.
- Plan de correction.
- Liste des fichiers concernés.
- Tests à ajouter.

Ne pas modifier `main` directement.

## PHASE 1 — Sécurisation de l'identité et des affectations

Fichiers :

```text
src/server/auth/session.ts
src/server/auth/guards.ts
src/server/policies/permissions.ts
src/server/services/user.service.ts
src/server/db/schema/organization.ts
```

Actions :

- Renforcer la validation de l'acteur.
- Vérifier le type de site du rôle.
- Vérifier l'organisation du site.
- Vérifier son état actif.
- Sécuriser les changements d'affectation.
- Révoquer les sessions après modification sensible.
- Ajouter les tests de cohérence.

Critère : aucun compte opérationnel mal affecté ne peut obtenir un espace fonctionnel.

## PHASE 2 — Sécurisation des routes et layouts

Fichiers :

```text
src/server/auth/guards.ts
src/app/(erp)/layout.tsx
src/app/(erp)/boutique/layout.tsx
src/app/(erp)/entrepot/layout.tsx
src/app/(erp)/proprietaire/layout.tsx
src/lib/routes.ts
src/lib/navigation.ts
```

Actions :

- Renforcer les guards.
- Vérifier les routes statiques.
- Vérifier les routes dynamiques.
- Vérifier les accès directs.
- Empêcher les accès par mauvais rôle.
- Contrôler le site attribué.
- Prévenir les redirections incorrectes.

Critère : chaque rôle accède exclusivement à son espace autorisé.

## PHASE 3 — Cloisonnement intégral du DAL

Fichier principal :

`src/server/dal/snapshot.ts`

Actions :

- Créer les DTO par rôle.
- Filtrer les sites.
- Filtrer les utilisateurs.
- Filtrer les seuils.
- Filtrer les promotions.
- Filtrer les quotas.
- Filtrer les stocks.
- Filtrer les lots.
- Filtrer les mouvements.
- Filtrer les transferts.
- Filtrer les demandes.
- Filtrer les alertes.
- Filtrer les ventes.
- Filtrer les caisses.
- Filtrer les notifications.
- Filtrer les communications.
- Retirer les coûts et marges aux non-propriétaires.

Critère : les données interdites sont absentes des réponses serveur.

## PHASE 4 — Sécurisation de la messagerie

Fichiers :

```text
src/server/services/messaging.service.ts
src/server/services/notification.service.ts
src/server/db/schema/messaging.ts
```

Actions :

- Réparer la lecture des conversations directes.
- Supprimer l'ajout implicite de membres.
- Vérifier chaque membre.
- Garantir l'identité des conversations.
- Bloquer les groupes non autorisés.
- Contrôler la lecture des messages.
- Contrôler les statuts de lecture.
- Vérifier les notifications.
- Vérifier les pièces jointes.
- Ajouter les tests inter-boutiques.

Critère : aucun vendeur ne peut lire ou rejoindre une communication privée d'une autre boutique.

## PHASE 5 — Sécurisation des opérations métier

Fichiers :

```text
src/server/services/sales.service.ts
src/server/services/cash.service.ts
src/server/services/transfer.service.ts
src/server/services/replenishment.service.ts
src/server/services/stock-count.service.ts
src/server/services/port-receipt.service.ts
```

Actions :

- Vérifier les identifiants de ressources.
- Vérifier l'appartenance au site.
- Vérifier le rôle.
- Vérifier l'organisation.
- Vérifier les états métier.
- Bloquer les mutations inter-sites.
- Vérifier les permissions après lecture des ressources.

Critère : une opération ne peut être exécutée que dans le bon établissement et par le bon rôle.

## PHASE 6 — Sécurisation financière et administrative

Fichiers :

```text
src/server/services/analytics.service.ts
src/server/services/expense.service.ts
src/server/services/export.service.ts
src/server/services/user.service.ts
src/server/services/organization.service.ts
```

Actions :

- Restreindre les données financières.
- Restreindre les dépenses.
- Restreindre les marges.
- Restreindre les exports.
- Sécuriser la gestion des utilisateurs.
- Sécuriser les paramètres de l'entreprise.

Critère : seul le propriétaire accède aux données et opérations administratives réservées.

## PHASE 7 — Sécurisation des tickets et communications externes

Fichiers :

```text
src/server/services/ticket.service.ts
src/server/actions/ticket.actions.ts
src/server/tickets/share.ts
src/server/actions/export.actions.ts
```

Actions :

- Vérifier la propriété des tickets.
- Vérifier les partages.
- Vérifier l'expiration.
- Sécuriser les identifiants.
- Restreindre les exports.
- Vérifier les téléchargements.

Critère : aucun partage ne peut exposer davantage de données que la ressource autorisée.

## PHASE 8 — Cache et confidentialité

Fichiers :

```text
src/app/(erp)/layout.tsx
src/components/layout/WorkspaceShell.tsx
src/lib/erp/store.tsx
src/server/dal/snapshot.ts
```

Actions :

- Vérifier la mise en cache.
- Vérifier les revalidations.
- Éviter le partage de snapshots.
- Garantir le cloisonnement entre sessions.
- Effacer les données client à la déconnexion.
- Vérifier les réponses dynamiques.

Critère : aucun utilisateur ne reçoit les données mises en cache d'un autre.

## PHASE 9 — Tests de sécurité complets

Créer et exécuter l'ensemble des tests de la Partie 15.

Critère :

- Tous les accès autorisés fonctionnent.
- Tous les accès interdits échouent.
- Aucun effet secondaire n'est produit par une requête refusée.
- Aucun contenu confidentiel n'est retourné.
- Les tests couvrent les deux boutiques et les trois rôles.

## PHASE 10 — Tests E2E et CI

Fichiers :

```text
e2e/auth.spec.ts
e2e/seller.spec.ts
e2e/central.spec.ts
e2e/owner.spec.ts
e2e/access-isolation.spec.ts
e2e/messaging-security.spec.ts
.github/workflows/ci.yml
```

Exécuter :

```bash
npm ci
npx tsc --noEmit
npx vitest run
npm run build
npx playwright test
```

Corriger tous les échecs liés aux changements.

Ne pas supprimer ou désactiver des tests pour obtenir une validation artificielle.

Ne pas déclarer les tests réussis sans résultat réel.

## PHASE 11 — Protection Git et livraison

Lorsque les droits GitHub le permettent :

- Activer la protection de `main`.
- Exiger le passage de la CI.
- Exiger une revue avant fusion.
- Interdire les push directs.
- Vérifier les changements de schéma.
- Exiger une validation des corrections de sécurité.

Créer une Pull Request claire et documentée.

Ne fusionner que si les validations requises sont satisfaites.

---

# PARTIE 20 — CRITÈRES D'ACCEPTATION FINAUX

Le système n'est considéré comme sécurisé que lorsque les exigences suivantes sont démontrées.

## A. Isolation des boutiques

- Le vendeur A ne reçoit aucune donnée de B.
- Le vendeur B ne reçoit aucune donnée de A.
- Les deux vendeurs ne peuvent pas consulter les stocks de l'autre.
- Les vendeurs ne peuvent pas consulter les caisses de l'autre.
- Les vendeurs ne peuvent pas consulter les tickets de l'autre.
- Les vendeurs ne peuvent pas effectuer des ventes sur le site de l'autre.
- Les vendeurs ne peuvent pas lire les messages privés de l'autre.
- Les vendeurs ne peuvent pas accéder aux pièces jointes de l'autre.
- Aucun identifiant manipulé ne permet de sortir du périmètre.

## B. Protection de l'entrepôt

- Aucun vendeur n'ouvre l'espace entrepôt.
- Aucun vendeur ne consulte le stock central détaillé.
- Aucun vendeur ne consulte les arrivages du port.
- Aucun vendeur ne réalise le point journalier central.
- Aucun vendeur ne prépare de transfert.
- Le responsable central ne peut pas administrer le propriétaire.
- Le responsable central ne consulte pas les marges et les caisses.
- Le responsable central ne modifie pas les tarifs.
- Le responsable central ne peut pas approuver un réapprovisionnement.

## C. Protection du propriétaire

- Aucun vendeur n'ouvre son dashboard.
- Aucun responsable central n'ouvre son dashboard.
- Aucun utilisateur opérationnel ne modifie les paramètres.
- Aucun utilisateur opérationnel ne crée de compte.
- Aucun utilisateur opérationnel ne consulte les charges.
- Seul le propriétaire autorise les décisions administratives sensibles.
- Le propriétaire conserve sa visibilité globale.

## D. Protection des données

- Aucun coût d'achat n'est transmis aux vendeurs.
- Aucun COGS n'est transmis aux vendeurs.
- Aucune marge n'est transmise aux utilisateurs opérationnels.
- Aucun historique tarifaire confidentiel n'est transmis inutilement.
- Les seuils des autres boutiques ne sont pas transmis aux vendeurs.
- Les données du central ne sont pas transmises dans un snapshot vendeur.
- Les réponses serveur ne contiennent aucune ressource étrangère.
- Les caches ne mélangent pas les utilisateurs.

## E. Protection des communications

- Aucun utilisateur ne lit les conversations sans autorisation.
- Une conversation directe est réservée à ses participants.
- Un vendeur ne peut pas rejoindre un groupe d'une autre boutique.
- Le responsable central voit uniquement les communications opérationnelles autorisées.
- Le propriétaire peut superviser les communications selon les droits prévus, avec audit.
- Les téléchargements suivent les mêmes règles.

## F. Preuve de sécurité

Pour chaque exigence, fournir un test automatisé démontrant le comportement attendu.

Un simple commentaire dans le code ne constitue pas une preuve.

Un bouton masqué ne constitue pas une preuve.

Une redirection visuelle ne constitue pas une preuve d'isolation des données.

Une réponse vide après chargement de toutes les données ne constitue pas une preuve de minimisation des données.

La preuve attendue est un refus serveur ou un DTO dont les données sont réellement limitées au périmètre autorisé.

---

# PARTIE 21 — LIVRABLES À FOURNIR

À la fin du travail, produire :

1. Rapport d'audit de sécurité.
2. Matrice des rôles et permissions vérifiée.
3. Liste des vulnérabilités corrigées.
4. Liste des vulnérabilités résiduelles.
5. Liste des fichiers modifiés.
6. Liste des nouveaux fichiers.
7. Services sécurisés.
8. Guards sécurisés.
9. DTO par rôle.
10. Corrections de la messagerie.
11. Corrections des notifications.
12. Corrections des exports.
13. Tests unitaires.
14. Tests d'intégration.
15. Tests Playwright.
16. Résultats réels de la CI.
17. Éventuelles migrations SQL.
18. Documentation de sécurité.
19. Pull Request.
20. Instructions de déploiement.

Créer également :

```text
docs/security/
  access-control.md
  roles-and-permissions.md
  site-isolation.md
  data-privacy.md
  messaging-security.md
  security-tests.md
  security-audit-report.md
```

La documentation doit préciser les responsabilités de chaque garde et la méthode pour ajouter une nouvelle fonctionnalité sans introduire une fuite inter-sites.

---

# PARTIE 22 — RÈGLES STRICTES DE TRAVAIL DE L'AGENT IA

Respecter les règles suivantes :

1. Travailler sur le code réel du dépôt.
2. Ne pas supposer qu'une permission est correctement protégée parce qu'elle existe dans `ROLE_PERMISSIONS`.
3. Ne pas supposer qu'un layout sécurisé protège toutes les Server Actions.
4. Ne pas supposer qu'un snapshot est sûr parce que son interface est filtrée.
5. Ne pas faire confiance aux identifiants envoyés par le navigateur.
6. Ne pas faire confiance aux rôles envoyés par le navigateur.
7. Ne pas faire confiance aux `siteId` envoyés par le navigateur.
8. Ne jamais transmettre des données confidentielles pour les masquer ensuite en CSS ou en React.
9. Ne pas supprimer une permission métier utile sans analyser ses dépendances.
10. Ne pas retirer la capacité du responsable central à coordonner les deux boutiques.
11. Ne pas donner au responsable central des droits réservés au propriétaire.
12. Ne pas donner aux vendeurs des droits inter-boutiques.
13. Ne pas exposer les emails, sessions ou identifiants de tous les utilisateurs inutilement.
14. Ne pas fusionner deux conversations privées.
15. Ne pas ajouter arbitrairement un membre à une conversation.
16. Ne pas utiliser une notification comme autorisation métier.
17. Ne pas modifier directement les stocks pour contourner une validation.
18. Ne pas désactiver des tests.
19. Ne pas inventer de résultats de tests.
20. Ne pas pousser directement sur `main` sans respecter le processus de livraison.
21. Ne pas supprimer de données historiques.
22. Ne pas introduire de nouvelles dépendances sans nécessité.
23. Ne pas réécrire toute l'application lorsqu'une correction ciblée suffit.
24. Ne pas déclarer l'application sécurisée tant que les tests d'isolation n'ont pas été exécutés.

Lorsqu'une situation est ambiguë :

- Identifier le besoin.
- Appliquer le moindre privilège.
- Conserver une séparation stricte.
- Documenter la règle.
- Ajouter un test.
- Ne jamais accorder un accès par défaut.

---

# INSTRUCTION FINALE — OBJECTIF NON NÉGOCIABLE

Construis un véritable système d'isolation multi-établissements au sein de PoissonneriePro CI.

La hiérarchie doit être respectée dans toutes les couches de l'application :

```text
                 OWNER
          AUTORITÉ GLOBALE
                   |
          SUPERVISION COMPLÈTE
                   |
            CENTRAL_MANAGER
          COORDINATION LOGISTIQUE
                   |
          +--------+--------+
          |                 |
       BOUTIQUE A         BOUTIQUE B
       SELLERS A          SELLERS B
          |                 |
     DONNÉES A          DONNÉES B
```

Le propriétaire est le seul à pouvoir accéder à toutes les activités et aux données globales de l'entreprise.

Le responsable central dispose uniquement des accès opérationnels nécessaires à son rôle et à la coordination des deux boutiques.

La boutique A ne doit jamais accéder aux données, interfaces privées ou opérations de la boutique B.

La boutique B ne doit jamais accéder aux données, interfaces privées ou opérations de la boutique A.

Aucun utilisateur opérationnel ne doit accéder à l'espace administrateur du propriétaire.

**La règle fondamentale est : aucun accès sans autorisation explicite, aucun accès inter-boutiques, aucune fuite de données et aucun contournement possible par une action serveur ou une requête directe.**

Commence immédiatement par la Phase 0.

Exécute toutes les phases dans l'ordre, corrige les problèmes réellement constatés, ajoute les tests, lance les validations, crée une Pull Request et fournis le rapport final.

Ne te limite pas à un audit théorique : implémente effectivement les protections dans le dépôt.
