# Audit et correction du modèle commercial : cartons à prix fixe

Date : 2 janvier 2027. Périmètre : dépôt local, sans modification d’une base distante ni déploiement.

## 1. Conclusion et état réel

**Le circuit principal de vente a été corrigé : un format de carton correspond à un type de poisson et à un poids nominal ; son prix fixe est publié par le propriétaire.** Le montant d’une ligne est le nombre entier de cartons multiplié par le prix de ce format, déduction faite d’une éventuelle promotion autorisée.

**La suppression totale de toutes les références historiques n’est pas achevée. La suite de tests complète n’est pas verte. Cette branche ne doit donc pas être présentée comme prête pour la production.** Les anciennes écritures, les migrations déjà appliquées et leurs références de schéma n’ont pas été effacées ou converties artificiellement.

## 2. Recensement exhaustif du vocabulaire demandé

Recherche insensible à la casse sur `pi[eèé]ce`, couvrant le texte français et les identifiants techniques (par exemple `piecesCount` et `referenceWeightGramsPerPiece`). Les variantes singulier/pluriel sont donc incluses. Les résultats sont comptés par occurrence, pas seulement par ligne.

| Périmètre | État initial | État après correction |
| --- | ---: | ---: |
| Fichiers contenant une correspondance | 94 | 83 |
| Lignes correspondantes | 824 | 604 |
| Occurrences dans le dépôt analysé | 955 | 662 |
| Fichiers concernés sous `src/` | 39 | 27 |
| Occurrences sous `src/` | 449 | 155 |

Fichiers de preuve, dans ce dossier :

- `inventaire-initial.csv` : fichier, numéro de ligne, nombre d’occurrences et texte, à partir du commit de départ `40e1aca6f13a0f1813ebe1956006b96b17f39a05`.
- `references-restantes.csv` : même inventaire dans l’arbre de travail modifié.
- `synthese.json` : compteurs et exclusions exactes.

Les fichiers binaires, les fichiers ignorés par Git, ce dossier d’audit et le script d’inventaire sont exclus. Les migrations SQL et leurs instantanés JSON, la documentation et les tests existants sont inclus. Les CSV conservent volontairement les termes recherchés : ils constituent l’inventaire demandé, pas un écran de vente.

Reproduction :

```sh
npx tsx scripts/audit-carton-vocabulary.ts
```

## 3. Analyse de l’architecture et des incohérences

### Architecture

- Application Next.js 15 / React 19, interface par rôle : propriétaire, responsable central, vendeur.
- État d’interface reconstruit par `src/server/dal/snapshot.ts`, commandes centralisées et services métier transactionnels.
- Persistance Drizzle / PostgreSQL ; PGlite et migrations réelles pour les tests locaux.
- Catalogue de poissons, formats de cartons, versions tarifaires, réceptions fournisseurs, lots, cartons physiques, transferts, ventes, caisse, promotions, documents, remboursements et analyses.

### Trois modèles commerciaux coexistaient

1. Ancien catalogue exigeant deux tarifs et permettant de vendre dans plusieurs unités, avec conversions fondées sur le poids moyen d’un poisson.
2. Modèle de formats de cartons, chacun disposant déjà d’un prix indépendant et versionné.
3. Modèle récent donnant priorité à un tarif par kilogramme, multiplié par le poids réel du carton.

Le deuxième modèle correspond à la règle demandée. Le troisième, bien qu’il vende un carton entier, n’y correspond pas : il continue de calculer le prix au poids au lieu d’utiliser le prix fixe choisi pour le format.

### Incohérences importantes trouvées

- Une boutique pouvait continuer à utiliser l’ancien circuit tant que la bascule n’était pas activée.
- La désactivation de la bascule promettait de rouvrir l’ancien circuit.
- Le propriétaire devait renseigner des tarifs sans rapport avec le prix des formats.
- Le POS pouvait masquer les formats tarifés lorsqu’un ancien tarif au poids existait.
- Stocks et promotions continuaient d’afficher plusieurs bases de comptage.
- Le snapshot ramenait tout produit différent de l’ancienne unité pondérale à l’ancienne unité individuelle : un nouveau produit CARTON aurait donc été mal représenté.
- Le tableau de disponibilité du central prenait le premier solde du produit, sans distinguer son format.
- Dans la branche de vente à prix fixe, les cartons physiques étaient sélectionnés indépendamment des lots retenus pour les coûts ; les deux allocations pouvaient diverger.
- Une contrainte SQL historique empêchait de créer un produit CARTON malgré l’existence de cette valeur dans l’énumération.

## 4. Corrections réalisées

### Vente et tarification serveur

- `createSale` refuse les nouvelles ventes de l’ancien circuit, quelle que soit la boutique.
- `createCartonSale` exige un identifiant de format et une quantité entière positive ; la charge d’une ligne est stricte et refuse un prix client ou une sélection pondérale sans format.
- Suppression de la branche de calcul « poids réel × tarif/kg » dans la vente.
- Le tarif applicable est relu côté serveur dans les versions de prix du format.
- L’ancien tarif au poids, même présent dans la base, ne prime plus sur le prix du carton.
- La vente par format ne dépend plus du drapeau d’activation historique.
- Les anciennes commandes de publication des tarifs hors formats sont fermées.
- La désactivation du modèle cartons est refusée ; les boutons de retour arrière ont été retirés de l’écran des établissements.
- Prix, format, poids nominal, version tarifaire et remises restent figés sur la ligne vendue.
- Le prix d’allocation d’un carton physique utilise le prix final après remise.

### Catalogue et interface

- Un nouveau poisson est créé sans exiger de double tarif ni de nombre de poissons par carton ; son unité est CARTON.
- Les écrans Catalogue et POS ont été simplifiés autour des poissons, formats et quantités de cartons.
- L’écran Tarifs présente les formats de cartons, leur poids et leur prix fixe en FCFA, modifiable par le propriétaire.
- Suppression du formulaire de tarif au poids et du panneau de pesée destiné à la vente.
- Suppression des champs de nombre indicatif de poissons dans les nouvelles commandes de création/modification de formats et dans le formulaire du propriétaire.
- Stock vendeur affiché par format, sans priorité à l’ancien tarif au poids.
- Correction de la représentation CARTON dans le snapshot.
- Disponibilité du central calculée à partir des seuls soldes de formats de cartons.
- Suppression des anciens classements de ventes individuelles et pondérales dans l’écran des rapports ; conservation du classement par cartons.
- Les libellés des documents annexes utilisent « document » plutôt que le terme recherché.

### Promotions et logistique

- Les nouvelles promotions allouent des quotas en cartons, même si le poisson possède une ancienne unité dans l’historique.
- Les quotas des autres modes sont refusés à la création ; les formulaires correspondants sont retirés.
- Les nouveaux signalements, propositions de réapprovisionnement, seuils et comptages exigent un format.
- Une ancienne demande hors formats ne peut plus être approuvée pour créer un nouveau transfert.
- Une ancienne expédition hors cartons/formats est refusée. Les opérations historiques déjà engagées restent consultables ; leur apurement complet doit être traité lors de la reprise des données.
- Les cartons physiques vendus sont sélectionnés dans les mêmes lots que ceux réellement consommés pour les coûts, sous verrou transactionnel. Une traçabilité partielle détectée dans un lot est refusée.
- Stocks, allocations, caisse et remboursement restent dans les transactions existantes.

### Migration

`drizzle/0024_fixed_carton_catalog.sql`, enregistrée dans le journal Drizzle : elle autorise CARTON sur les produits, sans changer les quantités ni les unités des anciennes écritures.

Elle a été exécutée dans les bases de test PGlite. **Elle n’a pas été appliquée sur une base distante.**

## 5. Vérifications exécutées

| Vérification | Résultat |
| --- | --- |
| `npm run lint` (TypeScript) | Réussi |
| `npm run build` | Réussi, y compris après les derniers ajustements de traçabilité et les gardes d’approbation/expédition |
| `git diff --check` | Réussi après correction des fins de fichiers |
| Nouvelle suite `ag-carton-fixed-pricing.test.ts` | 18 tests réussis |
| Suite complète exécutée pendant la correction | 192 tests réussis, 46 en échec, 26 ignorés ; 18 fichiers réussis et 17 fichiers en échec |

Les derniers gardes d’approbation/expédition ont été ajoutés après cette exécution complète ; un nouveau passage complet sera nécessaire après migration des anciens scénarios.

La nouvelle suite vérifie notamment :

1. Création d’un poisson sans tarifs hors formats, avec unité CARTON et snapshot correct.
2. Refus d’une autre unité à la création.
3. Vente à prix fixe même sans ancienne activation, même en présence d’un ancien tarif au poids.
4. Prix indépendant selon le poids de format, non nécessairement proportionnel.
5. Prix indépendant selon le poisson, pour un même poids.
6. Refus des fractions, zéros et quantités négatives.
7. Refus d’une vente sans format et d’un prix imposé par le client.
8. Refus d’un format sans tarif.
9. Publication tarifaire réservée au propriétaire.
10. Fermeture des anciennes commandes commerciales.
11. Conservation du prix historique après republication.
12. Idempotence d’une vente rejouée.
13. Remboursement et restauration du stock du format.
14. Format obligatoire pour un comptage.
15. Refus de quotas promotionnels hors cartons.
16. Refus d’une vente dépassant le stock, sans modifier le solde.
17. Application d’une promotion en cartons.
18. Prix du format inchangé malgré des poids physiques de cartons différents.

Les tests en échec ne doivent pas être désactivés pour masquer le problème. Beaucoup spécifient directement les règles abandonnées ; d’autres utilisent ces règles pour préparer des ventes, des tickets ou des transferts et n’atteignent plus leurs assertions. Les 17 fichiers concernés sont :

`a-business-rules`, `aa-carton-cutover`, `ad-carton-physical-kg`, `c-stock-lots`, `d-workflow`, `e-sales-cash`, `f-analytics`, `g-journal`, `h-commands`, `j-tickets`, `k-dual-pricing`, `k-fiscal-mentions`, `l-thermal-print`, `q-carton-catalog`, `r-carton-pricing`, `s-carton-stock`, `t-carton-sale`.

Les scénarios d’immutabilité, d’impression, de fiscalité, d’export et de logistique doivent être conservés mais préparés à partir de ventes de cartons et de leurs nouveaux prix.

## 6. Ce qui reste avant une suppression réellement totale

1. **Migrer la suite de tests historique et les scénarios E2E.** Les assertions qui attendent un tarif au poids ou un retour arrière doivent être remplacées par des assertions de refus ; les fixtures des autres tests doivent créer des formats et des ventes de cartons.
2. **Retirer les anciennes API de lecture et les anciens utilitaires de conversion là où ils ne sont plus nécessaires.** Les nouveaux circuits ne les utilisent plus pour vendre, mais les types, le formatage de l’historique, l’impression et certains services d’analyses les référencent encore.
3. **Migrer le jeu de démonstration.** Il contient volontairement beaucoup d’anciennes opérations, ainsi qu’un catalogue de formats plus récent. Il faut créer un jeu entièrement cartons sans perdre la couverture des migrations historiques.
4. **Finir l’alignement des analyses.** Certains indicateurs de couverture et d’écoulement restent calculés sur les anciens soldes ; ne pas simplement rebaptiser ces quantités en cartons. Les indicateurs de ventes, stocks et rotation actuels doivent être reconstruits par format.
5. **Mettre à jour les documents hérités.** Les anciennes descriptions des phases de migration ne constituent plus la règle courante.
6. **Préparer une migration de schéma dédiée aux noms historiques.** Des colonnes et des énumérations contiennent encore les termes recherchés, ainsi que des références de clés étrangères ou d’instantanés. Les supprimer sans reprise explicite casserait la lecture des ventes, factures et mouvements existants.
7. **Rapprocher les données de production.** Les anciennes quantités individuelles ou pondérales ne permettent pas de déduire automatiquement le nombre de cartons ni leurs poids. Toute ouverture de stock doit être issue d’un comptage réel par format. Prévoir aussi l’apurement des demandes/transferts historiques ouverts et la validation des prix de chaque format.
8. **Vérifier l’interface dans un navigateur et relancer build, tests complets et E2E sur la version finale.** Aucune validation visuelle automatisée n’a été exécutée dans cette intervention.
9. **Dépendances :** `npm ci` signale 6 vulnérabilités (5 modérées, 1 élevée). Aucune mise à niveau forcée et potentiellement cassante n’a été appliquée dans ce chantier métier.

## 7. Déploiement — à différer tant que les points bloquants subsistent

Après validation du nettoyage et des tests : sauvegarder la base, contrôler les formats et leurs prix, appliquer `npm run db:migrate` sur l’environnement cible, puis déployer l’application. Ne pas convertir automatiquement les anciens stocks. Vérifier manuellement une réception, un transfert, une vente, une promotion, un ticket et un remboursement pour plusieurs poissons et plusieurs poids de cartons.

Exemple attendu : le propriétaire peut fixer 27 000 FCFA pour le carton de tilapia de 10 kg, 49 000 FCFA pour celui de 20 kg, et 23 000 FCFA pour le carton de maquereau de 10 kg. Deux cartons du premier format coûtent 54 000 FCFA avant promotion. Aucun prix au kilogramme ni nombre de poissons n’intervient dans ce calcul.
