# Phase 0 — Audit de départ de la refonte Carton-First

Date : 2 janvier 2027. Cahier des charges : `RefonteAlgoCarton.md` (nouvelle référence, qui remplace le prix fixe par format demandé précédemment).

## Révisions réellement examinées

`git fetch origin main` a été exécuté, sans changer de branche. Le HEAD distant de `main` est `40e1aca6f13a0f1813ebe1956006b96b17f39a05`, identique au HEAD local. La branche de travail contient également les modifications non commitées du chantier précédent. Ces modifications ne sont pas assimilées au contenu de main.

Deux baselines indépendantes ont été exécutées avant toute nouvelle modification métier :

| Arbre testé | Fichiers réussis / échecs | Tests réussis / échecs / ignorés |
|---|---|---|
| Archive exacte de `origin/main`, extraite dans un répertoire temporaire sans checkout de branche | 34 / 0 | 246 / 0 / 0 |
| Arbre de travail hérité du chantier précédent | 18 / 17 | 192 / 46 / 26 |

Commandes : `vitest run --maxWorkers=2 --reporter=json`, une fois dans chaque arbre. La différence constitue une dette existante de la branche, et non une baseline verte. Aucun test en échec n’a été masqué.

## Migrations et données

- main contient les migrations 0000 à 0023.
- La branche ajoute déjà 0024 (`fixed_carton_catalog`) : elle autorise CARTON dans la contrainte du catalogue et ne doit pas être réécrite comme si elle n’avait jamais existé.
- Le dernier snapshot Drizzle présent est 0019 : les migrations SQL 0020 et suivantes existent sans nouveau snapshot généré. Une génération automatique à partir de ce snapshot périmé risquerait de recréer des objets déjà ajoutés.
- Les moteurs de test PGlite exécutent les migrations réelles depuis zéro.
- Aucune URL DATABASE_URL / DATABASE_URL_UNPOOLED n’est disponible dans l’environnement de cette intervention. L’état des migrations et des données de production n’est donc PAS vérifié. Aucune migration distante ni reprise de données n’est autorisée implicitement par ces résultats locaux.
- Les migrations 0022 ont pu construire des cartons depuis un poids nominal ou moyen : l’absence de provenance interdit de considérer les cartons existants comme pesés.

## Cartographie et décisions

| Ensemble examiné | À conserver | À corriger / isoler |
|---|---|---|
| Schémas enums, catalog, stock, procurement, transfers, sales, promotions, replenishment, organization | Identités UUID, organisations/sites, cartons physiques, lots, versions de tarifs/kg, allocations, journaux | Provenance et preuve de pesée absentes ; unités historiques encore partagées ; tables de promotions globales à archiver ; contraintes tarifaires temporelles incomplètes |
| Catalogue / carton-catalog | Catégories, poissons, conditionnements nominaux | Aucun comptage de poissons ni prix autonome par format dans le modèle cible |
| kg-pricing / carton-pricing / pricing | Table product_kg_price_versions et lecteurs d’historique | Réouvrir la publication/kg, verrouiller le produit même au premier tarif, interdire les chevauchements ; fermer la publication des prix fixes par format |
| carton-stock / stock / opening-stock | Identité physique, FEFO/FIFO, verrous, soldes quantité/poids, clés d’idempotence | Poids nominaux encore assimilés au réel ; rapprochement entre cartons, lots et projections indispensable ; aucune estimation ne doit devenir vendable |
| supplier-receipt / supplier-arrival | Réceptions en attente, validation propriétaire, bordereaux, événements et comptabilité fournisseur | Poids individuels encore facultatifs ; circuit d’arrivage direct créant immédiatement du stock à fermer ou rediriger vers validation |
| stock-count | Écarts soumis au propriétaire, audit | Comptage agrégé insuffisant pour présence et poids de chaque carton |
| replenishment / transfer | Demande, décision OWNER, événements, transit/réception | Sélection et réservation des identifiants au moment de l’approbation ; poids conservé ; contrôle de la boutique cible des remises |
| sales / cash / tickets | Transactions, idempotence, paiements, caisse, remboursement, PDF et thermique | Branche courante au prix fixe à remplacer, pas de repli ; panier d’identifiants physiques ; verrou de caisse et cartons dans un ordre déterministe ; aucun carton estimé vendable |
| promotion | Historique des promotions et consommations | Nouveau moteur dédié aux cartons, sans quota produit/catégorie dans la vente active |
| analytics / lib/erp/analytics | CA et coûts réels, distinction ventes/remboursements | Rotation et valorisation physiques à reconstruire, ne pas additionner poids et nombre de cartons |
| snapshot / commands / actions / permissions | Résolution de l’acteur, transport de commandes, filtrage vendeur par site, permissions serveur | Contrats stricts, rôle central limité au central, nouveaux DTO de remises et preuve de pesée ; couche d’archives explicite |
| types / store / money / lib/erp/promotions | Transport d’état et affichage | Séparer types historiques et commerciaux ; formule entière partagée ; retirer calculs concurrents et conversions de vente |
| Interfaces propriétaire (catalogue/prix, promotions, stocks/sites, demandes, finances), central et vendeur (POS/stock/signaux/transferts/views) | Structure par rôle, composants UI, impression, responsive existant | Nouvelle tarification/kg, cartes de cartons, sélection de remises physiques ; aucune saisie de prix ou poids commercial au POS |
| Tests ad, aa, t, s, u, r, y, z, a, e et suites connexes | Scénarios de stock, documents, finances, sécurité et immutabilité | Refaire les fixtures selon le nouveau modèle ; remplacer uniquement les attentes réellement obsolètes par leurs équivalents carton |

## Risques prioritaires

1. Poids nominal/moyen traité comme pesée réelle : sur/sous-facturation et faux stock physique.
2. Deux sources tarifaires actives : résultat variant selon le chemin de vente.
3. Promotions produit/catégorie affectant un carton voisin ou une autre boutique.
4. Deux publications simultanées au premier tarif : verrouiller le produit parent, pas seulement une version qui n’existe pas encore.
5. Arrondi global après arrondis individuels : écart entre ticket et allocations.
6. Caisse non verrouillée : pertes de mises à jour concurrentes.
7. Cartons / lots / soldes divergents : ne pas déduire des identifiants d’une quantité agrégée.
8. Transfert d’un carton remisé vers la mauvaise boutique.
9. Anciennes opérations encore capables de muter des archives ou de créer des mouvements non-carton.
10. Remplacer les tests par des assertions plus faibles masquerait les régressions.

## Ordre d’implémentation retenu

Respecter les phases du cahier des charges. La phase 1 ajoute les fondations (preuve de pesée, tables de remises, garde temporelle tarifaire, vues d’archives et contrôle pré-migration). La phase 2 traite les calculs exacts, le tarif unique/kg et son interface. Les phases suivantes intègrent réception, sélection physique/transferts, remises, vente puis reporting et nettoyage. Ne pas déclarer la refonte achevée sur la seule réussite d’un sous-ensemble de tests.

Le recensement précédent reste disponible dans `docs/audits/carton-fixed-pricing/`. Il doit être interprété comme une photographie de l’ancienne demande, pas comme la définition commerciale actuelle. Un nouvel inventaire des dépendances sera conservé avec les résultats de cette refonte.

## Inventaire lexical de dépendances mis à jour

Le script `scripts/audit-carton-dependencies.ts` a été exécuté. Il recense 2 097 lignes dans 127 fichiers de main, et 1 833 lignes dans 131 fichiers de la branche après les fondations de phase 1. Les CSV `dependances-main.csv` et `dependances-branche.csv` conservent fichiers, lignes, symboles et textes. La recherche inclut les anciennes unités, conversions, bascules, tarifs concurrents et quotas. Une correspondance KG peut être une mesure physique légitime : ce recensement n’est pas une liste de suppressions automatiques. Les documents de spécification, rapports d’audit, binaires et fichiers ignorés par Git sont exclus.
