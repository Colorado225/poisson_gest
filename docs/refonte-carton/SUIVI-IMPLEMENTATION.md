# Refonte Carton-First — suivi d’implémentation

Cahier des charges intégral : [`RefonteAlgoCarton.md`](../../RefonteAlgoCarton.md).

**État : audit local, fondations relationnelles et première intégration de la tarification/kg livrés ; refonte globale NON terminée. Ne pas déployer cette branche comme si le nouveau parcours commercial était opérationnel.**

## 1. Référence et périmètre de ce lot

Le nouveau cahier des charges remplace la demande précédente de prix fixes par format. La cible est désormais : **carton physique indivisible, poids réellement vérifié, tarif/kg versionné par poisson, remise ciblée par identifiant de carton et boutique**.

Le texte fourni est enregistré dans `RefonteAlgoCarton.md`, sans transformer son lien en requête réseau.

La phase 0 est décrite dans [`PHASE-0-AUDIT.md`](PHASE-0-AUDIT.md). Le distant `main` a été récupéré et testé indépendamment de la branche, sans changement de branche.

## 2. Avancement par phase

| Phase | État réel |
|---|---|
| 0 — Audit et baseline | Effectué sur main et la branche ; état de production inconnu faute de connexion configurée |
| 1 — Modèle de données | Fondations additives implémentées et testées localement ; application distante et réconciliation non effectuées ; archivage opérationnel complet à poursuivre en phase 8 |
| 2 — Tarification et calculs | Calcul entier sûr, publication/kg OWNER, formulaire et historique, fermeture de la publication fixe et du POS fixe implémentés et testés localement ; concurrence PostgreSQL réelle et E2E interface non validés |
| 3 — Réceptions / inventaire | Lots 3a/3b implémentés et testés localement : réception pesée, journal physique, correction OWNER, retrait identifié, ouverture pesée. Réconciliation de la base cible, compléments des origines absentes, PostgreSQL concurrent et E2E non validés |
| 4 — Approvisionnement / transferts | À intégrer : sélection physique à l’approbation, réservation, destination des cartons remisés, réception par identifiants |
| 5 — Moteur des remises | Tables et contraintes préparées ; services/commandes, notifications, consommation liée à la vente et interfaces non implémentés |
| 6 — POS / caisse | À implémenter : panier exclusivement d’identifiants, prix/kg et remises recalculés sous verrous, ticket et remboursement |
| 7 — Finance / reporting | À adapter aux coûts et poids des cartons physiques |
| 8 — Nettoyage / archives | Vues d’archives protégées créées ; retrait des anciens DTO, commandes, projections et accès actifs non terminé |
| 9 — Validation finale | Non atteinte : suite complète encore en échec, parcours E2E non validé, base cible non contrôlée |

Les anciens tests de prix fixes restent présents dans la branche ; leur réussite actuelle n’est pas une validation du nouveau cahier des charges. Ils seront remplacés par les scénarios correspondants de la nouvelle tarification lorsque la phase 2 puis la phase 6 seront intégrées. Aucun test n’a été supprimé ou ignoré dans ce lot.

## 3. Phase 1 — changements réels

### Migration nouvelle

`drizzle/0025_carton_first_foundations.sql`, ajoutée après la migration 0024 déjà présente dans l’arbre de travail. Aucune migration 0000–0024 n’a été réécrite par ce lot.

Ajouts :

- `inventory_cartons.weight_source`, `weight_verified_at`, `weight_verified_by`.
- Valeur par défaut conservatrice `LEGACY_ESTIMATED` sur les lignes existantes et les nouvelles créations sans preuve.
- Contrainte de cohérence : MEASURED exige date + vérificateur ; LEGACY_ESTIMATED interdit ces deux preuves.
- Vérificateur obligatoirement actif, dans la même organisation, OWNER ou CENTRAL_MANAGER du central où la pesée est déclarée.
- Poids et preuve d’un carton déjà vendu immuables.
- Cohérence des liens du carton vers produit, site, format, lot et réception par organisation ; format et lot doivent aussi correspondre au poisson.
- `carton_discount_batches` : conditions de remise, source, boutique cible, période, auteur, statuts.
- `carton_discount_assignments` : association explicite au carton, boutique, statut et dates de consommation/annulation.
- Index partiel : une seule affectation ACTIVE par carton. Cette politique volontairement conservatrice bloque aussi des affectations futures qui se concurrenceraient ; le service de phase 5 devra annuler/expirer explicitement la précédente.
- Contrôles SQL d’auteur OWNER, organisation, boutique cible, carton disponible et pesé à l’affectation ; préaffectation vers une autre boutique uniquement depuis le central.
- Identité des affectations immuable ; une affectation terminée ne peut pas être réactivée. Les conditions d’un lot de remise déjà affecté ne sont pas réécrites.
- Suppression des lignes tarifaires et de remises interdite afin de conserver la trace.
- Trigger des tarifs/kg : intervalle semi-ouvert valide, absence de chevauchement, verrou du produit parent même au premier tarif, cohérence d’organisation, contenu publié immuable. La fermeture initiale d’une version ouverte reste autorisée pour permettre la publication suivante.

**Ces contraintes ne remplacent pas les services serveur à venir.** Notamment la consommation doit encore être raccordée à la vente atomique, la destination doit encore être vérifiée dans le service de transfert, et la preuve de pesée doit provenir d’un service audité. Aucun formulaire public ne crée ces affectations dans ce lot.

### Archives préparées

Quatre vues sans copie ni suppression des lignes sources :

- `carton_legacy_sales` ;
- `carton_legacy_sale_lines` ;
- `carton_legacy_stock_movements` ;
- `carton_legacy_format_prices`.

Des triggers INSTEAD OF refusent INSERT, UPDATE et DELETE à travers ces vues. Les protections append-only déjà présentes sur les journaux sources sont conservées. **Les lecteurs opérationnels existants ne sont pas encore tous redirigés ou filtrés : l’isolement de l’historique dans l’application reste une tâche de phase 8.**

### Schémas et contrats

- `src/server/db/schema/enums.ts` : enums de provenance et des remises.
- `src/server/db/schema/stock.ts` : preuve de pesée et contrainte associée.
- `src/server/db/schema/carton-discounts.ts` : deux nouveaux schémas relationnels.
- `src/server/db/schema/index.ts` : exports.
- `src/lib/erp/types.ts` : preuve de pesée, types dédiés aux remises et quantité CARTON distincte du poids.
- `src/server/dal/snapshot.ts` : expose la provenance et la preuve des cartons déjà filtrés par les droits existants. Les données de remises ne sont pas encore exposées avant leur service d’autorisation.

Les triggers, fonctions et vues spécifiques PostgreSQL restent décrits dans le SQL de migration. Aucun snapshot Drizzle n’a été fabriqué pour masquer l’écart existant depuis 0019 ; une génération automatique non contrôlée depuis ce snapshot obsolète est à éviter.

### Contrôle pré-migration

- `src/lib/carton-preflight.ts` : collecte en lecture seule de diagnostics agrégés.
- `scripts/carton-preflight.ts` : connexion PostgreSQL dédiée avec `BEGIN READ ONLY`, sans `getDb`, sans seed et sans migration implicite.
- Commande ajoutée : `npm run db:carton-preflight`.

Le diagnostic signale : version de migration, provenance des poids absente, cartons non vérifiés, lots historiques avec stock, transferts ouverts, réceptions en attente, écarts entre projections et cartons, poissons sans tarif/kg, chevauchements tarifaires. Il ne corrige rien et ne convertit aucune quantité.

Codes retour : 0 si aucun blocage détecté, 2 si anomalies à traiter, 1 si connexion absente ou diagnostic impossible. Le script a été exécuté ici : **code 1, URL de base absente**. Les résultats locaux des tests ne remplacent pas ce contrôle sur une sauvegarde ou une base cible autorisée.

Les écarts de projection sont calculés selon les soldes de formats actuellement en place. Le diagnostic devra évoluer lorsque les phases suivantes auront remplacé les projections historiques par la projection physique définitive.

## 4. Tests réellement ajoutés et exécutés

### `tests/ah-carton-first-foundations.test.ts` — 19 tests

Migration depuis zéro, accès aux archives, défaut conservateur de poids, preuve complète/incomplète/contradictoire, auteur de remise, destination boutique, paramètres de remise, carton non pesé, unicité d’affectation, immutabilité, préaffectation depuis le central, protection des vues, périodes tarifaires non chevauchantes, vérificateur autorisé, diagnostic sans mutation, isolation d’organisation, protection du tarif publié.

### `tests/ai-carton-foundations-upgrade.test.ts` — 1 test

Crée une base locale jusqu’à 0024, y insère un carton, applique 0025 transactionnellement, compare toutes les anciennes colonnes avant/après et vérifie que le poids reste inchangé et non certifié. Aucune remise n’est inventée.

### Résultats

| Commande | Résultat exécuté |
|---|---|
| `npm run lint` | Réussi |
| Deux nouvelles suites ciblées | 20/20 tests réussis |
| Suite complète après ce lot | 212 réussis, 46 échecs, 26 ignorés ; 20 fichiers réussis, 17 en échec |
| Comparaison avec la baseline de branche | Les 46 noms d’assertions en échec sont exactement les mêmes ; aucune nouvelle assertion en échec, aucun échec existant résolu |
| `npm run build` | Réussi |
| `git diff --check` | Réussi |
| `npm run db:carton-preflight` | Bloqué explicitement : absence de connexion configurée |
| Playwright / concurrence PostgreSQL réelle | Non exécutés dans ce lot ; ne sont pas validés |

Résultats comparatifs persistés : [`validation-phase1.json`](validation-phase1.json). Les comptes ne sont pas extrapolés à partir de l’ancien rapport.

## 5. Déploiement et retour arrière

**Aucun déploiement ni accès en écriture à une base distante n’a été effectué.** La base PGlite temporaire d’upgrade n’est pas une base de production.

Avant tout déploiement :

1. Obtenir et tester une sauvegarde restaurable.
2. Vérifier le journal réel de migrations et le schéma de la base cible, notamment 0024 qui n’est pas sur main.
3. Exécuter le préflight en lecture seule et conserver son résultat dans un espace d’administration autorisé.
4. Tester 0025 sur une restauration, inventorier les anciens poids, identifier les écarts et les transferts en cours.
5. Peser physiquement les cartons non certifiés via le futur circuit audité ; ne jamais convertir un poids nominal en MEASURED par un simple backfill.
6. Terminer les phases commerciales et les tests de non-régression avant de basculer l’application.

La migration est additive ; aucun ancien poids, prix ou mouvement n’est réécrit. Un retour de code doit conserver les colonnes/vues tant que des données nouvelles peuvent s’y référer. Aucun script de rollback destructif automatique n’est fourni : une remise et ses affectations ne doivent pas disparaître sous prétexte de retour arrière. Le choix entre correction en avant et restauration doit être validé sur la sauvegarde, en tenant compte des opérations intervenues depuis.

## 6. Architecture cible, non encore déclarée opérationnelle

```mermaid
flowchart LR
  F[Fournisseur] --> R[Réception en attente]
  R --> V{Validation OWNER}
  V --> C[Cartons pesés au central]
  C --> A{Approvisionnement autorisé}
  A --> T[Cartons identifiés en transit]
  T --> B[Réception boutique]
  B --> P[POS : identifiants physiques]
  K[Tarif/kg versionné par poisson] --> P
  D[Remises ciblées et boutique autorisée] --> P
  P --> E[Vente, stock et caisse atomiques]
  E --> H[Ticket et historique immuables]
  H --> M[Coût réel et marge]
```

```mermaid
stateDiagram-v2
  IN_STOCK --> RESERVED: approbation
  RESERVED --> IN_TRANSIT: expédition
  IN_TRANSIT --> IN_STOCK: réception boutique
  IN_STOCK --> SOLD: encaissement
  SOLD --> RETURNED: remboursement conforme autorisé
  IN_STOCK --> DAMAGED: anomalie validée
```

Le retour conserve la vente initiale et ne présume aucune autorisation de revente ni de restauration de remise. Le cahier des charges interdit la revente d’un carton vendu et exige une règle explicite pour les remboursements conformes : ce point devra être traduit de manière conservatrice dans les transitions et les tests avant la phase POS. Les anciens helpers acceptant RETURNED comme disponible ne constituent pas encore la règle cible.

**Prochaine phase : tarification.** Réutiliser le service/kg de main après correction de son verrou au premier tarif ; centraliser le calcul en entiers sûrs, calculer/arrondir carton par carton, supprimer tout repli au prix fixe de format, puis raccorder l’interface propriétaire. La bascule de vente reste conditionnée aux phases de réception, de remise et de POS : publier un tarif ne doit pas laisser deux moteurs commerciaux concurrents.


## 7. Phase 2 — tarif/kg unique (lot local suivant)

### Fichiers examinés et décisions

Lecture des services `kg-pricing`, `carton-pricing`, `sales`, commandes, permissions, notification/audit, snapshot, types/store, moteur money, vues propriétaire et vendeur, tests `ad`, `ag`, `ah` et helpers. Le POS actif appliquait encore les prix fixes : il a été fermé explicitement plutôt que laissé concurrent du nouveau tarif/kg. **Les ventes sont donc temporairement impossibles sur cette branche.** Ce n’est pas un lot à déployer seul sur une caisse en activité.

### Changements effectifs

- `src/lib/carton-pricing.ts` : calcul `BigInt`, `(grammes × tarif + 500)/1000`, arrondi de chaque carton avant sommation, détection des entiers non sûrs et des dépassements des colonnes `integer` (2 147 483 647 FCFA). Bornes techniques explicites : poids 10 000 000 g, tarif 50 000 000 FCFA/kg ; les montants trop élevés sont refusés, jamais tronqués. Le helper historique `computeCartonKgAmount` délègue au même calcul.
- Sélecteur partagé de périodes `[début, fin[` : absence/ambiguïté/données invalides donnent un état bloquant, jamais un prix fixe de secours.
- `kg-pricing.service.ts` : publication réservée OWNER actif relu en DB dans son organisation, produit actif, Zod strict, raison, effet immédiat ou futur, refus rétroactivité et tarif identique. Verrou parent produit avant toute lecture/version, y compris premier tarif. Fermeture/version, audit et notification vendeurs dans la même transaction. Une version future déjà publiée interdit une insertion antérieure : annulation/replanification non fournie dans ce lot.
- `commands.ts` : validation explicite du payload SET_PRODUCT_KG_PRICE avant dispatch ; `store.tsx` transporte la date d’effet facultative.
- `OwnerCatalogAndPrices.tsx` : écran Tarifs par poisson, historique auteur/motif/périodes et planifications, formulaire FCFA/kg entiers ; formats descriptifs conservés dans Catalogue avec poids nominal saisi en grammes entiers, sans prix commercial. État temporel recalculé chaque seconde et bouton d’actualisation serveur.
- `SellerStockView.tsx` : affichage tarif/kg applicable et mention pesée, plus aucun prix fixe par carton. Les agrégats de stock restent à convertir en projections physiques en phase 3.
- `carton-pricing.service.ts` : ancienne publication fixe refuse explicitement ; lecteurs conservés pour les usages historiques à isoler en phase 8.
- `sales.service.ts` et `SellerPosView.tsx` : ancien moteur fixe retiré, commande refuse côté serveur même avec un ancien client ; écran de suspension explicite. Remboursements existants conservés, politique de retour cible à réviser en phase 6. Consultation des données/tickets historiques non supprimée.
- `tests/aj-carton-kg-pricing.test.ts` : 28 tests calculs, arrondis, dépassements, périodes, permissions et organisation, publication/audit/notification, planification, refus des écritures fixes.

Aucune migration additionnelle en phase 2 : utilisation des tables et triggers 0023/0025. Aucune base distante modifiée.

### Vérifications réellement exécutées

- Ciblage `ah + ai + aj` : **48/48 réussis**, soit 20 fondations et 28 tarification.
- `npm run lint` et `git diff --check` : réussis.
- `npm run build` : réussi localement.
- Suite complète Vitest : **209 réussis, 37 assertions échouées, 66 non exécutées, 312 au total ; 19 fichiers réussis, 19 échoués**. Le détail est dans `validation-phase2.json`.
- Pas de nouvelle assertion échouée par rapport à la phase 1, mais **ceci n’est PAS une absence de régression** : la fermeture du prix fixe fait échouer les préparations de `ag-carton-fixed-pricing` et `z-purchases-analytics` et empêche 40 scénarios supplémentaires de s’exécuter. D’autres préparations déjà en échec changent de point de blocage. La baisse de 46 à 37 assertions échouées ne signifie pas 9 corrections : AD4 valide réellement la restauration kg, plusieurs autres ne sont simplement plus exécutées.
- Aucun test supprimé ni marqué skip pour obtenir un résultat vert. Remplacement des scénarios prix fixes par la chaîne physique à effectuer avec les phases 3–7. Les tests de documents/finance doivent être remis en exécution avec de nouveaux fixtures, pas supprimés.

### Limites / suite

Pas de preuve de concurrence multi-connexions sur PostgreSQL réel (PGlite ne la démontre pas), pas d’E2E navigateur ni de test de déploiement. La notification et l’audit sont vérifiés sur une publication réussie ; l’injection de panne et la course première publication restent à tester. Les remises entières sont prévues en phase 5 ; aucun ancien moteur de remise n’est réutilisé pour un nouveau paiement. Les anciennes versions de prix continuent d’être exposées dans certains DTO pour les écrans non encore migrés.

Prochaine phase : réception brouillon sans effet de stock, pesée par carton, validation OWNER atomique, vérification des cartons historiques et inventaire physique. Le POS ne devra être réouvert qu’une fois la vente par identifiants physiques avec poids vérifiés, remise et caisse atomiques opérationnelle et testée.


## 8. Phase 3a — réception individuelle et consultation physique

**Phase 3 non terminée.** Ce lot clôt le sous-parcours de réception, pas l’inventaire correctif ni la réconciliation du stock existant. Le POS reste suspendu.

### Audit ciblé réalisé avant modification

Examen des services `supplier-receipt`, `supplier-arrival`, `carton-stock`, `stock-count`, `opening-stock`, des schémas `procurement`/`stock`, des permissions/commandes, du snapshot et du store, des vues centrales et propriétaire. Le circuit de réception en attente existait déjà : il est réutilisé, sans second moteur de stock. Deux défauts constatés : substitution du nominal aux pesées absentes et ancien arrivage créditant immédiatement le stock. Ils sont supprimés dans ce sous-parcours.

### Changements

- `supplier-receipt.service.ts` : schémas Zod stricts exportés ; poids individuels obligatoires et nombre exact de pesées ; quantité totale plafonnée à 2 000 cartons par réception ; montants cumulés et poids stockés contrôlés avant création. Les coûts unitaires différents pour un même poisson peuvent être saisis sur plusieurs lignes du même format : pas de moyenne inventée.
- Création : compte actif/rôle/affectation relus en DB, fournisseur de la même organisation verrouillé avant contrôle de la clé d’idempotence. Le même rejeu est sérialisé sur le fournisseur ; clé modifiée = refus. Notes incluses dans l’empreinte. Pas de carton disponible, lot ni crédit de solde avant validation.
- Validation : OWNER seul relu en DB ; réception verrouillée, confirmation explicite `confirmMeasuredWeights`, entrepôt central et fournisseur actifs, lignes recontrôlées, produits verrouillés dans un ordre déterministe, formats actifs et pesées complètes cohérentes. Une ancienne réception sans pesées est bloquée, sans complément nominal automatique.
- Références individuelles déclarées conservées à la création physique ; plus de renommage lors de l’approbation. Création de cartons `MEASURED` avec preuve de vérification OWNER datée et attestation dans l’audit. **Il s’agit de la confirmation par le propriétaire de la déclaration de pesée, pas d’une mesure automatique ni d’une preuve provenant d’une balance connectée.**
- Lots, cartons, rattachements, soldes, mouvements, statut, événement, notification et audit sont écrits dans la transaction existante. Rejeu de validation retourne les mêmes lots, sans stock supplémentaire. Refuser après validation est interdit.
- `supplier-arrival.service.ts` : commande directe fermée pour tous les rôles ; anciens arrivages conservés, affichés en lecture seule. Aucun effacement de données historiques.
- `carton-stock.service.ts` : création physique transporte les preuves ; synthèse basée sur les cartons enrichie des comptes vérifiés/non vérifiés, endommagés, poids réservés et en transit, avec contrôle d’entier sûr. Les quantités en stock incluent encore les retours selon les états existants ; cette synthèse physique n’autorise pas une revente.
- `snapshot.ts`, types/store et commandes : déclarations individuelles exposées aux acteurs autorisés sur les réceptions, jamais au vendeur ; central limité à son entrepôt pour ces réceptions. Vendeur sans site affecté refusé au snapshot plutôt qu’un périmètre élargi. Le cloisonnement global des autres DTO reste à auditer en phase 8.
- `CentralViews.tsx` : saisie obligatoire d’une liste de grammes entiers, suppression de l’arrondi silencieux des coûts/quantités pour les réceptions, clé client stable jusqu’au succès, suppression du formulaire d’arrivage direct. Aucun préremplissage de pesée depuis le format.
- `OwnerSitesAndStocks.tsx` : pesées et références visibles avant validation, case d’attestation requise, bouton bloqué si les pesées sont incomplètes. Documents et liens PDF conservés.
- Nouveau `CartonPhysicalInventory.tsx` intégré aux stocks centraux et propriétaire : filtres poisson/référence, site, référence physique, poids déclaré, preuve, statut et réception d’origine. Consultation uniquement : ce n’est pas une confirmation de présence ni un ajustement.

### Tests maintenus et nouveaux tests

Nouveau `tests/ak-carton-measured-receipts.test.ts` : 14 scénarios, dont refus des pesées manquantes/fractionnaires, compte désactivé en DB, permissions/site/organisation, idempotence, zéro stock avant validation, références et poids conservés, provenance vérifiée, produit désactivé, refus sans stock, données anciennes incomplètes et rollback sur panne injectée dans l’événement de validation. Vérifications également du snapshot propriétaire/vendeur et du résumé physique.

Les fixtures `u`, `v`, `w`, `y` sont adaptées avec **des poids synthétiques explicitement déclarés (12 001 g)** et la confirmation OWNER. Ce sont des données de tests, pas des poids de production ni une conversion nominale. Les contrôles fournisseurs, documents, factures et coûts sont conservés. `ad` transmet désormais l’attestation, sans affaiblir ses attentes de vente/ticket encore en échec. L’assertion de recherche d’un lot `u/U10` ne dépend plus d’un ordre SQL non garanti.

Deux scénarios devenus réellement obsolètes (`c/C1` et `ae/AE3`, création immédiate par arrivage direct) sont remplacés par le refus explicite **et l’absence de mutation des archives, lots ou soldes**. Le parcours de création/validation est couvert par AK. Aucun fichier/test supprimé, aucun `skip` ajouté pour masquer un échec.

### Résultats réellement exécutés sur l’état final

- Nouveaux tests AK : **14/14 réussis** ; fondations + tarifs + AK : **62/62 réussis**.
- Ciblage élargi `ah + ai + aj + ak + u + v + w + y + ae` : **110/110 réussis**, 9 fichiers.
- Suite complète finale : **223 réussis, 37 échoués, 66 non exécutés, 326 au total ; 20 fichiers réussis, 19 échoués**. Les noms des 37 assertions échouées sont identiques à la fin de phase 2 ; les 8 erreurs de préparation subsistantes ne constituent pas une validation du reste de la suite. Détails dans `validation-phase3a.json`.
- Première exécution globale avant adaptation des fixtures : 178 réussis / 49 échoués / 99 non exécutés. Les nouveaux échecs liés aux fixtures de réception ont été corrigés en fournissant des pesées explicites, sans réintroduire de repli nominal.
- `npm run lint`, `git diff --check`, `npm run build` : réussis.
- Migration : aucune nouvelle migration pour ce lot, réutilisation de 0022/0025. Tests sur base locale PGlite uniquement. Aucun accès ni déploiement sur une base distante.
- Pas d’E2E navigateur exécuté, pas de preuve de concurrence multi-connexions PostgreSQL réelle. Le test de panne couvre le rollback jusqu’à l’événement ; l’injection sur notification/audit et les courses croisées restent à compléter.

### Points bloquants du lot 3b avant toute réouverture commerciale

1. Service de pesée/vérification des cartons historiques avec événement avant/après, preuve et raison, sans réécriture des cartons vendus ; correction atomique des projections et des lots, et refus des incohérences non réconciliées.
2. Inventaire par identifiants (présence/absence/endommagement) et ajustements physiques soumis aux permissions. **Les services historiques de point journalier, approbation d’écart et ouverture de stock restent à refondre : l’ouverture conserve encore un repli nominal et les ajustements agrégés ne maintiennent pas tous les cartons. Leur existence interdit de considérer la phase 3 ou la branche prêtes pour la production.**
3. Étendre le préflight aux poids, formats et statuts ; vérifier la base cible sans corriger silencieusement les écarts.
4. Réconcilier les anciennes réceptions en attente sans pesées. Aucun formulaire de complément/re-pesée de ces réceptions n’est fourni dans 3a ; elles restent bloquées, ou peuvent être refusées et recréées avec des pesées documentées suivant décision opérateur.
5. Valorisation théorique/coûts par carton et date : à compléter avec les phases 5/7, en distinguant montants estimés et chiffre d’affaires.

Ne pas restaurer le circuit d’arrivage direct pour contourner ces blocages. Ne pas déployer ce lot seul sur une exploitation active ; il ne constitue pas encore une chaîne fournisseur → marge validée.


## 9. Phase 3b — pesées historiques et corrections physiques

### Périmètre examiné

Relecture des services `opening-stock`, `stock-count`, `stock`, `carton-stock`, des transferts (sémantique du poids restant des lots), des triggers de 0025, des schémas/permissions/commandes/snapshot/store, des interfaces et tests d’inventaire. Les lots et `stock_balances` existants sont réutilisés : aucune table de stock concurrente.

### Migration additive 0026

`drizzle/0026_carton_inventory_events.sql` et entrée de journal idx 26 :

- Statut physique **MISSING** distinct de DAMAGED : un carton absent n’est ni supprimé ni présenté comme un dommage.
- Table `carton_inventory_events` : carton/site/organisation, action, poids/provenance/état avant et après, anciennes/nouvelles dates et auteurs de vérification, motif, preuve textuelle ou référence de relevé, auteur et clé d’idempotence.
- Clé unique organisation/idempotence et index carton/date.
- Trigger de cohérence avec le carton courant et son site/organisation, rôle actif de l’auteur, transitions et poids cohérents. Confirmation de présence par un responsable central uniquement sur son entrepôt ; corrections réservées OWNER.
- UPDATE et DELETE du journal interdits. Aucun carton existant converti en MEASURED, aucun poids ni solde recalculé par la migration.

Schéma Drizzle dédié `src/server/db/schema/carton-inventory.ts` et exports ; enum/type physique étendus à MISSING. Les contraintes SQL spécifiques restent décrites dans la migration, comme celles de 0025. Aucun snapshot Drizzle obsolète n’a été régénéré aveuglément.

### Service physique et règles exécutées

Nouveau `carton-inventory.service.ts`, commande stricte `RECORD_CARTON_INVENTORY_EVENT`, raccordées au store et aux formulaires :

- **CONFIRM_PRESENT** : OWNER ou responsable central actif de l’entrepôt concerné ; journalise le constat sans changer poids, quantité, coût ou état. Ce n’est pas la clôture d’un inventaire complet du site.
- **WEIGH** : OWNER actif, nouveau poids entier réellement déclaré, attestation, motif et preuve obligatoires. Le carton passe d’un poids estimé à MEASURED, ou une nouvelle pesée corrige un poids déjà vérifié. Les anciennes preuves ne sont pas perdues : elles sont copiées dans le journal.
- **MARK_DAMAGED / MARK_MISSING** : OWNER actif, un carton identifié est retiré du disponible. Sa référence, son poids, son lot, sa réception et les données de coût restent traçables. Mouvement de stock de **1 carton réel**, sans mouvement fictif de quantité pour une simple correction de poids.
- Tous les constats exigent le poids/provenance/état attendus ; une valeur modifiée, un déplacement ou un état non disponible bloque un nouveau constat. Même requête rejouée = même événement ; même clé avec une autre charge = refus.
- Comptes/affectations relus en DB ; verrous sur utilisateur, site, produit, carton, lot et projection selon l’opération. Les remises actives bloquent les corrections/retraits tant qu’elles ne sont pas annulées.
- Corrections limitées aux cartons IN_STOCK, sans vente rattachée, avec lot CARTON et format cohérents. Vendus, réservés, en transit, retournés, endommagés et manquants ne sont pas remis en stock par ce service.
- Avant correction/retrait : les quantités et poids du lot et de la projection doivent déjà correspondre aux cartons physiques. Absence d’origine, poids de lot inconnu, opérations réservées/en transit ou divergence = refus explicite, **aucune réparation ou moyenne implicite**.
- Correction du carton, du poids restant du lot, du solde, du statut éventuel du lot, mouvement éventuel, événement, audit et notification dans la même transaction. Quantité et coût ne changent pas lors d’une pesée. Les pesées d’origine de la réception ne sont pas écrasées.

### Ouvertures et anciens ajustements

`opening-stock.service.ts` est conservé et renforcé :

- 1 à 2 000 cartons, un poids déclaré par carton, confirmation OWNER et justificatif de stock initial obligatoires ; schéma strict, entiers et bornes de stockage vérifiés.
- Plus de substitution du poids nominal ni d’arrondi silencieux du formulaire. Création physique MEASURED avec preuve OWNER, audit incluant les identifiants/poids et le justificatif.
- Compte/site/produit/format actifs contrôlés et verrouillés ; clé client conservée jusqu’au succès. Le rejeu retourne le même lot, sans second crédit.
- Ajout au stock refusé si le groupe existant diverge déjà des cartons physiques ou porte des opérations ouvertes.
- L’ancien drapeau d’activation boutique ne décide plus de l’autorisation de cette ouverture : pesées, OWNER et cohérence physique font foi. Cette ouverture de stock initial n’est pas un substitut au circuit réception fournisseur ; le justificatif doit décrire l’origine réelle.
- Coût 0 toujours possible si explicitement déclaré : la qualité/provenance des coûts historiques reste à traiter dans les livrables finance/migration, jamais à inventer.

`stock-count.service.ts` : le signalement agrégé d’un écart est conservé, de même que son rejet documenté. **L’approbation d’un ajustement anonyme est fermée** : plus de création de lot sans carton ni de retrait de quantité sans identifiant. Le formulaire propriétaire n’affiche plus ce bouton d’approbation ; il renvoie vers l’inventaire physique.

### Interfaces, lectures et préflight

- `CartonPhysicalInventory.tsx` : constats par carton avec poids réellement saisi (champ vide à l’ouverture), motif, preuve et attestation ; seules les actions autorisées sont proposées. Journal avant/après, auteur et preuve affichés. Aucun bouton de réactivation d’un carton manquant/endommagé/retourné.
- Journal exposé par le snapshot uniquement au propriétaire ou au central de son site ; aucun événement ni preuve transmis au vendeur. Les empreintes et clés d’idempotence ne sont pas exposées dans ces DTO. Affichage limité aux 500 événements les plus récents du périmètre autorisé, limite signalée dans l’interface ; les données plus anciennes ne sont pas supprimées.
- Synthèse physique enrichie des cartons manquants et de leur poids, séparés des dommages.
- `carton-preflight.ts` : rapprochement par **organisation/site/poisson/format**, nombres et poids disponibles/réservés/en transit. Des écarts opposés entre formats ne peuvent plus s’annuler. Ajout du diagnostic des lots cartons dont quantité/poids ne concordent pas avec les cartons ou dont le poids est absent.

### Validation réelle

- Nouveaux tests : `al-carton-physical-inventory.test.ts` **14/14**, `am-carton-inventory-upgrade.test.ts` **1/1**.
- AL vérifie pesée historique, correction du poids sans altérer quantité/coût, rejeu et conflit, présence centrale sans mutation, retrait identifié, absence distincte, blocage des états non disponibles/remises/comptes désactivés/organisations étrangères, journal append-only et cloisonnement vendeur, rollback sur panne d’audit, refus de correction anonyme et préflight d’un écart de poids seul.
- AM reprend une base à 0025 puis applique 0026 : carton estimé strictement conservé et aucun événement/preuve fabriqués. Les tests de fondations sont actualisés pour les **27 migrations** du journal ; le test initial de reprise 0024 → 0025 conserve sa portée.
- Suite ciblée élargie (fondations, tarifs, réception, inventaire, reprise, fournisseurs/documents/factures/coûts/vocabulaire) : **125/125 réussis**, 11 fichiers.
- `tests/s-carton-stock.test.ts` : fixtures d’ouverture adaptées avec pesées synthétiques explicites et justificatif. S9 remplace l’attente d’approbation anonyme par un refus sans modification ; S12 remplace l’ancienne dépendance au drapeau de bascule par le contrôle d’ouverture pesée. Les scénarios d’autorisation, idempotence, limites, transfert, séparation des formats et cloisonnement des coûts sont conservés. Ce fichier donne **11/12** : S10 conserve son échec hérité lié au signalement legacy, non corrigé par ce lot. Aucun test supprimé ou marqué skip.
- Première suite complète avant adaptation de S : 228 réussis / 47 échoués / 66 non exécutés. Après adaptation des fixtures et des scénarios réellement remplacés : **238 réussis / 37 échoués / 66 non exécutés, 341 tests ; 22 fichiers réussis, 19 échoués**. Les 37 noms d’assertions échouées sont identiques à la fin du lot 3a. Les 8 erreurs de préparation héritées subsistent ; aucune validation globale n’est revendiquée. Rapport : `validation-phase3b.json`.
- `npm run lint`, `git diff --check`, `npm run build` : réussis sur le code de ce lot.
- `npm run db:carton-preflight` : **exit 1**, URL DB absente ; aucune donnée cible vérifiée. Les migrations et scénarios ont été exécutés localement sur PGlite, pas sur une base distante.
- Pas de test navigateur/E2E ni de preuve de concurrence PostgreSQL multi-connexions. Les verrous et l’idempotence testés séquentiellement sur PGlite ne suffisent pas à cette preuve.

### Flux du constat

```mermaid
sequenceDiagram
  participant U as Acteur autorisé
  participant S as Service inventaire
  participant D as Transaction PostgreSQL
  U->>S: ID carton + état attendu + constat + preuve + clé
  S->>D: Contrôler auteur/site, verrouiller, rechercher un rejeu
  S->>D: Relire carton, lot et projection
  alt Divergence ou carton indisponible
    D-->>S: Refus / rollback, aucune correction implicite
  else État cohérent
    S->>D: Mettre à jour carton/lot/solde si correction autorisée
    S->>D: Mouvement de 1 carton si retrait
    S->>D: Journal physique append-only + audit + notification
    D-->>U: Commit ou rollback intégral
  end
```

### Conditions encore bloquantes / suite

La base réelle et ses origines ne sont pas réconciliées. Un carton sans lot/format ou un groupe divergent reste bloqué même si un utilisateur saisit un nouveau poids : ce lot ne propose pas de conversion aveugle ni de reconstitution arbitraire. Il faut un dossier de réconciliation documenté et la validation opérateur avant toute reprise de telles données. Les anciennes réceptions en attente sans pesées nécessitent toujours une décision explicite et des mesures documentées.

Le parcours d’inventaire ne crée pas encore de session complète recensant tous les cartons et n’atteste donc pas l’exhaustivité d’un site. La restauration d’un carton retrouvé ou réparé n’est pas autorisée automatiquement ; elle devra faire l’objet d’une règle séparée, sans effacer l’événement initial. Pagination/recherche serveur du journal complet et valorisation financière restent à compléter.

Prochain chantier de code : **phase 4**, réservations et transferts approuvés portant sur des identifiants physiques pesés, avec contrôle de destination et rapprochement des états. Les anciennes branches opérationnelles de transfert/remboursement doivent encore être alignées avant la vente atomique de phase 6. **Le POS reste fermé ; aucun déploiement effectué ; la refonte globale n’est pas terminée.**

Retour arrière : conserver 0026 et les événements si la migration est appliquée. Ne pas supprimer la table ni tenter de retirer l’enum MISSING au milieu de l’historique. Désactiver les nouvelles commandes en cas d’incident et corriger en avant ; ne pas réactiver les arrivages immédiats, les ouvertures nominales ou l’ajustement anonyme.

## 10. Phase 4a — réservation nominative et annulation (validation locale partielle)

### Périmètre et décision de sécurité

Ce lot remplace la réservation quantitative anonyme par une sélection explicite de cartons physiques. Il ne termine **pas** la phase 4. Les anciens moteurs d’expédition/réception sont retirés des chemins actifs et remplacés par un refus backend ; les boutons central/vendeur sont désactivés et les historiques restent consultables. Ne pas utiliser ce lot seul comme version logistique de production. Le POS reste fermé.

### Fichiers et règles

- Migration additive `drizzle/0027_carton_named_reservations.sql`, journal porté à **28 migrations** ; schémas `replenishment.ts` et `transfers.ts`. Source explicite sur les nouvelles demandes ; lignes de réservation avec lot source, identité/référence/grammes figés, statut et dates. Une seule réservation active par carton, intégrité DB et interdiction de suppression/modification de l’identité. Seule transition de ligne admise dans ce lot : RESERVED → RELEASED.
- `carton-reservation-policy.ts` : relecture du compte actif, contrôle organisation/rôle/sites, verrouillage déterministe, rapprochement strict des projections et lots.
- `replenishment.service.ts` : source affectée relue pour le central, source explicite OWNER, alerte cloisonnée. OWNER actif seul approuve, sans auto-approbation ; IDs uniques obligatoires, quantité dérivée et plafonnée à la proposition. Cartons mesurés et vérifiés, disponibles dans le bon lot/site/produit/format. Une remise active impose sa destination.
- Réservation atomique : disponible quantité/grammes → réservé quantité/grammes ; mêmes cartons RESERVED ; lot et coût inchangés. Rejeu identique (sélection/auteur/note) sans second débit ; sélection différente refusée. Annulation : libération des seuls IDs réservés, mêmes grammes, lignes RELEASED conservées ; aucune substitution ni quantité clampée. Audit transactionnel.
- `commands.ts`, store, types et `snapshot.ts` raccordés au contrat strict ; liste des réservations limitée au périmètre de transferts déjà autorisé, sans coût dans le DTO vendeur. `OwnerReplenishments.tsx` : cases de sélection de cartons vérifiés, quantité dérivée et poids sélectionné. `CentralViews.tsx` et `SellerTransfersView.tsx` : suspension explicite.
- `transfer.service.ts` : commandes historiques d’expédition/réception refusées, pas de repli FEFO ni réception quantitative implicite.
- `carton-preflight.ts` : bloque également une migration nominative absente, les transferts PREPARING sans sélection complète et les cartons RESERVED sans ligne active.

### Préservation et migration

Les demandes historiques gardent une source NULL : elles ne sont pas approuvables sans réconciliation explicite. Les lignes préexistantes deviennent LEGACY sans poids, source ou réservation fabriqués ; leur contenu antérieur reste conservé. La FK vers les cartons est NOT VALID pour ne pas effacer ou convertir les anciennes références orphelines ; les nouveaux enregistrements sont contrôlés. Les anciennes réservations doivent être rapprochées avant bascule, pas remplacées automatiquement par des cartons disponibles.

Test de reprise `ao-carton-reservation-upgrade.test.ts` : application réelle de 0027 sur une base locale déjà migrée à 0026 contenant un carton estimé, une demande et une ligne de transfert historiques. Vérifie la conservation des données, source NULL, ligne LEGACY sans dates fabriquées et suppression interdite. Aucun SQL exécuté sur une base cible distante.

### Validation exécutée

- `an-carton-named-reservations.test.ts` : **13/13**. Couvre source affectée, schéma strict, sélection/quantités/poids/coût, rejeu, conflits séquentiels, preuve de pesée, divergence, remise/destination, autorisations, annulation exacte et isolée, historique immuable, rollback audit, snapshot boutique et fermeture des anciens moteurs.
- `ao-carton-reservation-upgrade.test.ts` : **1/1**. Reprises antérieures AH/AI/AM actualisées pour le journal à 28 migrations et réexécutées.
- Ciblage élargi : **139/139**, 13 fichiers (AH à AO, AE, U/V/W/Y), rapport brut local `/tmp/poisson-phase4a-targeted.json`.
- `npm run lint` (TypeScript), `npm run build`, `git diff --check` : **réussis**.
- Suite complète : **246 réussis / 43 échoués / 66 non exécutés, 355 tests**, 24 fichiers réussis et 19 échoués. Les 37 assertions en échec du lot 3b subsistent ; **6 échecs supplémentaires**, non masqués ni supprimés : AD3, S6, S7, S9, S11, S12. AD3/S6 utilisent l’ancien contrat d’approbation ; S7 en dépend ; S9/S11/S12 attendent les soldes issus du transfert précédent désormais non exécuté (100 au lieu de 70 disponibles, puis 5 au lieu de 35). Ces scénarios restent à rétablir sur le contrat physique complet en 4b. Ce résultat interdit de revendiquer une absence de régression ou une validation globale.
- Rapport synthétique versionné : `validation-phase4a.json`, avec les noms exacts des échecs. Rapport brut local `/tmp/poisson-phase4a-tests.json`.
- `npm run db:carton-preflight` : **exit 1**, `DATABASE_URL_UNPOOLED ou DATABASE_URL absent` ; aucune donnée cible vérifiée. Tests PGlite locaux : ne prouvent ni la concurrence PostgreSQL multi-connexions ni le comportement d’une base de production. Pas de parcours navigateur/E2E, pas de déploiement.

### Flux et suite obligatoire

```mermaid
sequenceDiagram
  participant O as OWNER
  participant S as Service réservation
  participant D as Transaction DB
  O->>S: Demande + IDs cartons + décision
  S->>D: Relire auteur, sites, demande ; contrôler rejeu
  S->>D: Verrouiller et rapprocher cartons / lots / soldes
  alt Anomalie ou sélection non autorisée
    D-->>O: Refus sans mutation
  else Sélection valide
    S->>D: Réserver mêmes IDs + quantité et grammes
    S->>D: Snapshots immuables + approbation + audit
    D-->>O: Transfert PREPARING
  end
  Note over O,D: Annulation = libérer exactement les mêmes IDs ; historique conservé
```

**4b reste à réaliser** : expédition des seuls IDs réservés, transitions nominatives dédiées, transit exact, réception explicite des IDs expédiés, lots destinataires sans mélange inter-transferts ni double poids, traitement des écarts et concurrence réelle. Le schéma de transitions de 4a ne permet pas encore ces opérations. Ne pas réactiver les anciens moteurs pour contourner ce verrou. Remises 5, POS 6, finance 7 et validation finale restent ouverts.

Retour arrière : si 0027 est appliquée, conserver les lignes et leur historique ; désactiver les commandes et corriger en avant. Ne pas retirer les contraintes ni restaurer une ancienne implémentation qui pourrait consommer une réservation nominative comme quantité anonyme.

## 11. Phase 4b1 — expédition nominative complète (réception encore fermée)

### Périmètre livré localement

L’expédition est désormais raccordée aux réservations physiques de 4a. La livraison reste **partielle pour la phase 4** : la réception serveur et ses boutons restent fermés, aucun crédit boutique n’est possible. Ce sous-lot isolé n’est pas une version logistique à déployer en production ; la chaîne doit être complétée et validée avant bascule.

Contrat : `transferId`, ensemble explicite des `cartonIds` et note facultative (300 caractères). Les quantités seules, champs supplémentaires, doublons, sous-sélections et substitutions sont refusés. Le départ est complet : tous les cartons approuvés, une seule fois. Un départ partiel exige une règle distincte non implémentée, et ne libère donc jamais silencieusement une réservation.

### Fichiers et contrôles

- `drizzle/0028_carton_named_dispatch.sql`, journal à **29 migrations** : date d’expédition sur chaque ligne nominative, note de chargement sur le transfert, état de ligne DISPATCHED. L’unicité du carton couvre maintenant RESERVED **et** DISPATCHED. Snapshots/identité/dates précédentes non modifiables ; contexte du transfert nominatif figé ; métadonnées de départ non réécrites après expédition. Contrôle différé au commit interdisant de conserver une expédition nominative dans un transfert encore PREPARING. Aucune conversion des transferts historiques.
- `transfers.ts` : schéma DB aligné sur ces ajouts.
- `transfer.service.ts` : schéma Zod strict exporté, relecture du compte DB actif et affecté ; OWNER ou central de la source seulement. Verrouillage demande → transfert → sites → produit/format → cartons/lignes → lots → projection, cohérent avec réservation/annulation. Source/destination/organisation/produit/format/approbation relus ; sites, poisson et format actifs ; preuve de pesée, référence, poids, lot et absence de vente vérifiés à nouveau. Destination des remises actives recontrôlée.
- Rejeu du même transfert, même ensemble d’IDs, même auteur et même note : succès sans nouveau débit, mouvement ou notification. Autre sélection/auteur/note : refus. Les transferts LEGACY et réservations incomplètes ne sont pas convertis. Une réservation annulée ne part pas ; une expédition ne peut plus être annulée par la libération de 4a.
- Écriture transactionnelle des cartons IN_TRANSIT, lignes nominatives DISPATCHED, soldes quantité/grammes réservé → transit, lignes de lots/coûts distinctes, mouvements, statuts demande/transfert, événements, audit et notification. Une panne d’audit **ou de notification** annule l’ensemble.
- `carton-reservation-policy.ts` : rapprochement du lot incluant les cartons en transit encore rattachés au lot source ; les autres réservations du même lot restent indépendantes.
- `commands.ts`/store : nouveau contrat strict, aucun repli quantitatif. Types et `snapshot.ts` : date d’expédition nominative exposée au seul périmètre de transfert autorisé, sans nouveau coût dans le DTO vendeur.
- `CentralViews.tsx` : confirmation individuelle des références/grammes réservés, total explicite, note, blocage pendant enregistrement, transferts historiques non expédiables. Le bon affiche les références/poids/statuts nominatifs et les lots sélectionnés OWNER ; il n’annonce plus une sélection FEFO/FIFO. Avertissement visible que la réception est encore suspendue. Pas de validation navigateur revendiquée.
- `carton-preflight.ts` : ajoute les transferts DISPATCHED sans sélection nominative complète et les cartons IN_TRANSIT sans ligne/destination source/lot/poids cohérents. Tous les transferts ouverts demeurent des blocages de bascule tant que leur rapprochement n’est pas effectué.

### Convention de transit, à conserver lors du prochain lot

À l’expédition, le carton garde son ID, son poids, sa provenance, son `inventoryLotId` source et son `currentSiteId` source, avec **statut IN_TRANSIT**. Ce site est ici le rattachement comptable du transit, **pas une attestation de présence physique dans l’entrepôt**. Le solde disponible l’exclut, le solde réservé est débité, le solde transit source le porte ; aucun stock destination ni lot enfant n’est créé au départ.

Dans cette architecture, `inventory_lots.available_qty` et `total_weight_grams` représentent encore les cartons non consommés rattachés au lot (disponibles, réservés et transit). Ils restent inchangés au départ, comme lors de la réservation. **Ils ne constituent pas le disponible vendable** : seuls les cartons physiques au bon état/site et la projection disponible le déterminent. La réception devra sortir exactement les IDs reçus du lot source et de son transit, puis les rattacher à un lot destination propre au transfert, sans ajouter deux fois leurs grammes. Aucun coût ni poids d’origine n’est recomposé à partir d’une moyenne.

Exemple exécuté : ouverture de 3 cartons 15 000 / 18 000 / 20 000 g ; réservation de 15 000 + 20 000 ; expédition → disponible 1 / 18 000 g, réservé 0 / 0 g, transit 2 / 35 000 g. Lot source 3 / 53 000 g, coût 9 000 FCFA inchangé ; zéro carton créé et zéro crédit boutique. Une autre sélection de deux lots conserve séparément les coûts 9 000 et 11 000 FCFA.

### Migration et préservation

`aq-carton-dispatch-upgrade.test.ts` applique réellement 0028 sur une base PGlite arrêtée à 0027, avec une ligne LEGACY et une réservation RESERVED valide déjà présentes. Les cartons et leurs preuves, transferts, snapshots, états et dates antérieurs restent identiques ; seules la nouvelle date NULL et la note vide sont ajoutées. Aucune expédition ou preuve n’est fabriquée. Les quatre tests de fondations/reprises précédents AH/AI/AM/AO sont actualisés au journal à 29 migrations, sans changer leur migration historique cible.

Retour arrière : conserver 0028 et les événements si appliqués ; désactiver l’expédition en cas d’incident et corriger en avant. Ne pas retirer les contraintes, réinitialiser les statuts ou réactiver le moteur quantitatif. Un transfert déjà expédié ne peut pas être « annulé » en remettant anonymement les quantités en disponible.

### Validation exécutée et limites

- Nouveaux tests `ap-carton-named-dispatch.test.ts` : **14/14**, incluant départ exact quantité/grammes/identités, coûts de deux lots, rejeu/conflit, schéma strict, rôle/site/compte/organisation, sites inactifs, poids altérés ou estimés, projection divergente, annulation avant/après départ, réservations indépendantes du même lot, immutabilité DB et rejet au commit d’un état intermédiaire, rollback audit/notification, snapshot cloisonné et réception toujours bloquée.
- Nouveau test de reprise AQ : **1/1**. Aucun test supprimé ni marqué skip pour rendre la suite verte. Le test AN de fermeture de l’ancien moteur vérifie maintenant le refus explicite de `dispatchQty` ; le nouveau contrat nominatif est testé positivement dans AP.
- Premier passage AP : 7 échecs de départ, causés par le garde DB qui gelait trop tôt la quantité durant la transaction ; garde corrigé pour autoriser uniquement la finalisation PREPARING → DISPATCHED. Un test supplémentaire d’ajout de remise après réservation a ensuite été corrigé : la DB interdit déjà cet ajout, le test vérifie maintenant cette interdiction plutôt que de fabriquer cet état invalide. Un contrôle TypeScript sur le diagnostic nullable a aussi été corrigé. Résultats finaux ci-dessous.
- Ciblage élargi : **154/154**, 15 fichiers, rapport brut local `/tmp/poisson-phase4b1-targeted.json`.
- Suite complète : **261 réussis / 43 échoués / 66 non exécutés, 370 tests**, 26 fichiers réussis et 19 échoués. Les **43 noms d’assertions en échec sont identiques à 4a** ; les scénarios AD3/S6/S7/S9/S11/S12 dépendant de l’ancien contrat et de la réception non raccordée restent non validés. La suite globale est toujours en échec : aucune validation globale ni preuve complète de non-régression.
- `npm run lint` (TypeScript), `git diff --check`, `npm run build` : **réussis**, build relancé après les derniers changements UI.
- `npm run db:carton-preflight` : **exit 1**, URL DB absente. Aucune migration ni réconciliation sur base cible ; tests SQL locaux sur PGlite seulement. **Pas de preuve PostgreSQL multi-connexions, pas de test navigateur/E2E, pas de déploiement**.
- Rapport versionné : `validation-phase4b1.json` ; rapport complet local `/tmp/poisson-phase4b1-tests.json`.

```mermaid
sequenceDiagram
  participant C as Central source / OWNER
  participant S as Service expédition
  participant D as Transaction DB
  C->>S: Transfert + confirmation de tous les IDs réservés
  S->>D: Relire acteur, demande et sélection ; verrouiller et rapprocher
  alt Sélection différente / pesée ou projection non conforme
    D-->>C: Refus sans mutation
  else Contrat valide
    S->>D: Mêmes cartons IN_TRANSIT ; lignes DISPATCHED
    S->>D: Réservé → transit, quantité et grammes exacts
    S->>D: Lots sources/coûts conservés, mouvements et audit/notification
    D-->>C: Commit complet ou rollback
  end
  Note over C,D: Aucun stock boutique avant réception nominative, encore fermée
```

**Prochaine étape : 4b2**, réception d’IDs expédiés explicitement confirmés, lien de lot destination propre au transfert, conservation de l’origine/poids/coût, idempotence de chaque réception et écarts non cumulés arbitrairement. Les transitions DB de 4b1 bloquent volontairement tout passage au statut reçu tant que ce contrat n’est pas implémenté. Remises, POS, finance et validation finale restent ouverts ; la refonte globale n’est pas terminée.
