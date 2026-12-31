# Audit Phase 0 — Migration « Ventes par cartons & fournisseurs »

> **Note de vocabulaire (migration `0023_supplier_arrival_vocabulary`)** : le circuit
> historiquement nommé « arrivages du port » s'appelle désormais **arrivage fournisseur**.
> Les tables `port_receipts` / `port_receipt_lines` ont été renommées en
> `supplier_arrivals` / `supplier_arrival_lines`, et les valeurs d'énumération
> `PORT_RECEIPT` en `SUPPLIER_ARRIVAL`. Les noms d'origine cités ci-dessous sont
> conservés tels quels : ce document est un audit daté, pas une référence à jour.

**Date :** 30 décembre 2026
**Branche :** `arena/a4377c58-poisson-gest` (depuis `main@be85894e3a26fc50298eb09e42bc2d0ee01d54a1`, fusion PR #8)
**Périmètre :** audit du code réel uniquement. Aucun code métier n'a été modifié pendant cette phase.
**Méthode :** lecture des schémas Drizzle, des services serveur, des policies, du snapshot, de la navigation et des vues frontend ; requêtes SQL lecture seule sur la base de production Supabase (`Gestion_stock`) ; exécution de la baseline complète.

> Convention du rapport : **[Vérifié]** = constat lu dans le code ou mesuré en base. **[Hypothèse]** = à confirmer pendant la phase concernée.

---

## 0. Baseline technique (état initial)

| Contrôle | Résultat |
|---|---|
| `npm run lint` (`tsc --noEmit`, TypeScript strict) | ✅ exit 0 |
| `npm test` (Vitest, PGlite en mémoire) | ✅ **110/110 tests verts, 18 fichiers** |
| `npm run build` (Next.js 15) | ✅ exit 0 |
| Migrations dans le dépôt | `0000_initial_schema`, `0001_immutable_journal`, `0002_organization_fiscal_mentions`, `0003_dual_pricing` (+ `drizzle/meta/_journal.json` cohérent) |
| Dépendances notables | Next 15, React 19, Drizzle ORM + `pg`, Zod, bcryptjs, jose, recharts, motion, `@electric-sql/pglite` (tests). **Ni `pdf-lib`, ni `@supabase/supabase-js`** [Vérifié] |
| Déploiement | Vercel, build `npm run db:migrate && npm run build` ; production `poissonneriepro-ci.vercel.app` |

**Critère Phase 0 atteint sur ce point :** la copie de travail part d'un état vert, et les TODO/tests futurs pourront être comparés à cette baseline (110 tests).

---

## 1. Composants existants à conserver (ne pas réécrire)

### 1.1 Socle technique et sécurité
- **Authentification par sessions serveur** (cookies httpOnly, révocation, changement de mot de passe forcé) — `src/server/auth/*`. Aucun rôle `SUPPLIER` n'existe [Vérifié : `roleEnum = OWNER | CENTRAL_MANAGER | SELLER`], ce qui satisfait déjà l'exigence « les fournisseurs ne sont pas des utilisateurs ».
- **RBAC serveur** : `src/server/policies/permissions.ts` — permissions granulaires par rôle + `assertPermission(actor, permission, targetSiteId)` avec contrôle d'établissement. Le modèle est sain et extensible (ajout de permissions, pas de refonte).
- **Couche commandes** : `src/server/services/commands.ts` (union discriminée Zod → dispatch vers les services). Les nouvelles commandes s'y ajouteront sans nouveau canal.
- **Snapshot filtré serveur** : `src/server/dal/snapshot.ts` charge les données selon le rôle avant de les exposer au client (voir §5 pour les correctifs nécessaires, pas de refonte).
- **Journal immuable** : migration `0001` — triggers `prevent_journal_mutation` sur `stock_movements`, `audit_logs`, `sale_allocations`, `payments` [Vérifié]. C'est le pattern à réutiliser pour les journaux fournisseurs.
- **Audit/Notification** : `recordAudit(input, tx?)` et `notify(input, tx?)` acceptent une transaction partagée [Vérifié] — réutilisables tels quels dans les nouveaux services transactionnels.
- **Création d'établissements** (PR #6/#7) : `createSite` atomique site + responsable, rôle déduit du type de site. Le workflow « propriétaire crée l'entrepôt puis les boutiques » reste le point d'entrée du nouveau modèle.

### 1.2 Moteur de stock et de ventes (à étendre, pas à remplacer)
- `stock.service.ts` : `allocateFromLots` implémente déjà **FEFO puis FIFO** avec verrouillage de lignes (`for update`) [Vérifié] ; `applyBalanceDelta`, `recordMovement`, `createLot`, `checkLowStock` existent et seront adaptés à la variante (voir §3).
- `sales.service.ts` : `createSale` transactionnel avec idempotence, allocations de lots figées (`sale_allocations.unit_cost`), COGS par ligne, alimentation de la caisse. `createCartonSale` sera une **fonction spécialisée nouvelle**, construite sur les mêmes primitives transactionnelles.
- Snapshot de prix par ligne déjà présent sur les ventes historiques (`normal_unit_price`, `final_unit_price`, `cogs` sur `sale_lines`).
- `inventoryLots` (dans `procurement.ts`) conserve déjà origine (`receipt_id`), coût (`unit_cost`), quantités reçues/disponibles et statut — les champs variante/réception fournisseur s'y ajouteront.
- `lot_cost_components` existe déjà au niveau lot [Vérifié] : le costing Phase 7 s'appuiera dessus plutôt que de le dupliquer.
- Chaînes complètes et testées : réapprovisionnement (alerte → proposition central → approbation propriétaire → transfert), transferts avec écarts/anomalies, caisse, promotions à quota, inventaires quotidiens, exports paginés serveur (`export.service.ts`, datasets `sales/expenses/stock/audit`).

### 1.3 Analytique existante
- `analytics.service.ts` calcule déjà CA net, COGS (depuis `sales.totalCogs` et `sale_lines.cogs`), marge brute, charges et résultat opérationnel [Vérifié]. Les indicateurs cartons/fournisseurs s'y grefferont.

---

## 2. Modèle actuel — constats vérifiés par domaine

### 2.1 Catalogue et tarification
- `products.stock_unit` vaut `PIECE` ou `KG` [Vérifié]. Le produit possède donc aujourd'hui une unité canonique unique — incompatible avec « un produit, plusieurs formats de cartons ».
- `products.reference_weight_grams_per_piece` : poids moyen par pièce utilisé pour **convertir** entre unité de vente (`PIECE`/`KG`) et unité de stock dans la double tarification (PR #4). Les ventes croisées sont refusées si ce poids vaut 0. Ce mécanisme deviendra obsolète pour les nouvelles ventes (Phase 3).
- `product_price_versions` : une version ouverte **par produit et par unité** (`PIECE`, `KG`) [Vérifié, migration `0003`]. Il n'existe aucun prix par format de carton.
- `product_packaging_versions` : versions de conditionnement par produit (`pieces_per_carton`, une seule version ouverte par produit) [Vérifié]. Ce n'est **pas** un catalogue de variantes : pas de SKU, pas de libellé, pas de poids nominal, une seule version ouverte à la fois. Il sera conservé pour l'historique des arrivages port.
- `suppliers` (dans `catalog.ts`) est minimal : `name`, `origin`, `contact` (texte libre), `is_active`, unicité `(organization_id, lower(name))` [Vérifié]. Aucun code, téléphone, e-mail, NCC/RCCM, conditions de paiement.

### 2.2 Stock
- `stock_unit` = `PIECE | KG` uniquement (`enums.ts:14`) ; le commentaire du fichier pose la règle absolue « seules `PIECE` et `KG` existent » — commentaire et règle à faire évoluer explicitement.
- `stock_balances` : unicité `(site_id, product_id)` [Vérifié] — un seul solde par produit et par site. Deux formats d'un même poisson ne peuvent pas coexister.
- `stock_movements` : types `PORT_RECEIPT, TRANSFER_DISPATCH, TRANSFER_RECEIPT, SALE, RETURN_ACCEPTED, INVENTORY_ADJUSTMENT_APPROVED` — pas d'`OPENING_STOCK` [Vérifié]. Contrainte `qty > 0` (magnitude + type), convention compatible avec les cartons.
- Seuils (`product_stock_thresholds`), alertes, comptages, anomalies : tous au niveau **produit** (pas de variante) [Vérifié par les schémas].
- `allocateFromLots(tx, {siteId, productId, qty})` filtre par site + produit, sans notion d'unité ni de variante [Vérifié].

### 2.3 Ventes et POS
- `sales.service.ts` : schéma Zod `unit: z.enum(['PIECE','KG']).optional()`, conversion cross-unit via `reference_weight_grams_per_piece`, refus si tarif/conversion indisponible [Vérifié].
- `sale_lines` : `unit`, `qty`, prix unitaires et `cogs` figés ; **aucun** snapshot de format (ni `packaging_variant_id`, ni libellé, ni poids, ni `price_version_id`) [Vérifié].
- `SellerPosView.tsx` contient `KgWeighPanel` (ligne ~79), présélections kg (0,5/1/2/5), saisie de poids au gramme et cartes produit double-unité [Vérifié].
- La caisse, les tickets (dont impression thermique) et les remboursements transactionnels existent et seront réutilisés.

### 2.4 Réapprovisionnement et transferts
- `replenishment_requests` : `(target_site_id, product_id, unit, proposed_qty, approved_qty)` — pas de variante [Vérifié]. Workflow d'approbation propriétaire déjà en place.
- `stock_transfer_lines` : rattachées à un **lot** (`lot_id`, unicité transfert+lot), quantités approuvées/expédiées/reçues en unités du lot, `unit_cost` [Vérifié]. La variante pourra être portée par le lot et dénormalisée sur la ligne — aucun transfert de format incompatible ne sera possible si le lot impose déjà le format.
- Statuts de transfert existants : `PREPARING, DISPATCHED, PARTIALLY_RECEIVED, RECEIVED, DISCREPANCY, COMPLETED, CANCELLED` [Vérifié] — couvrent déjà le cas « 20 expédiés / 19 reçus ».

### 2.5 Arrivages port (circuit actuel de réception)
- `port_receipts` / `port_receipt_lines` existent avec fournisseur libre (`supplier_id` nullable + `supplier_name` texte), un statut texte par défaut `VALIDATED` [Vérifié].
- Le service `recordPortReceipt` n'enregistre **qu'un seul produit par opération** (entrée mono-produit, une ligne créée) [Vérifié].
- La quantité théorique (cartons × pièces du conditionnement) et la quantité physique (`actual_qty`) sont stockées séparément ; seule la physique entre en stock — bonne discipline déjà en place, à transposer aux réceptions fournisseurs.
- **Décision d'architecture (Phase 0) :** conserver ces tables et leur service pour l'historique ; le nouveau circuit `supplier_receipts` devient le seul chemin de création après la Phase 4 (pas de double circuit concurrent).

### 2.6 Promotions
- Ciblage par produit/catégorie/site (`promotion_targets` avec CHECK exclusif) ; quotas par `(promotion, produit, boutique, unité)` [Vérifié]. Aucun ciblage par variante, aucune coexistence prévue avec des quotas `KG/PIECE` convertis — les nouvelles promotions cartons seront additives.

### 2.7 Documents et stockage — constat critique
- `expense_attachments` et une table de pièces jointes de messagerie stockent des **métadonnées** (`file_name`, `mime_type`, `storage_key`, `size_bytes`) [Vérifié].
- **Aucune infrastructure réelle d'upload/téléchargement n'existe** : aucun appel Storage, aucun `pdf-lib`, aucun client `@supabase/supabase-js` dans les dépendances, aucune route d'upload [Vérifié par recherche dans `src/`].
- **Production Supabase** (`Gestion_stock`, `vewknxdnlsmosbkzymtu`) : un seul bucket, `system-backups` (privé) [Vérifié par SQL lecture seule sur `storage.buckets` le 2026-12-30]. Le bucket `supplier-documents` reste à créer (Phase 5).
- Conséquence : la numérisation des bordereaux et la génération PDF sont des **créations nouvelles** (service de stockage serveur + routes sécurisées + `pdf-lib`), pas des extensions d'un pipeline existant.

### 2.8 Sécurité — fuite de coûts dans le snapshot vendeur
- Bon point [Vérifié] : pour un `SELLER`, le snapshot renvoie `[]` pour fournisseurs, réceptions, comptages et anomalies.
- **Fuite vérifiée** : les lots du site du vendeur sont mappés avec `unitCostFcfa` (`mappedLots`, snapshot.ts ~l.378-391) et les allocations de ses ventes exposent aussi `unitCostFcfa` (~l.594-599). Le coût d'achat n'est donc pas exposé par les écrans actuels, mais il **transite dans le DTO** du vendeur : à corriger par rédaction serveur (coûts réservés OWNER, et filtrés pour CENTRAL_MANAGER selon la matrice §15 du prompt maître) — chantier transversal dès la Phase 1/2.
- Le `CENTRAL_MANAGER` voit aujourd'hui les coûts des lignes de réception port et les contacts fournisseurs : la matrice cible prévoit de filtrer les informations financières sensibles dans son instantané.

### 2.9 Références métier
- `nextReference()` (stock.service.ts) génère les références par **`COUNT(*) + 1`** avec repli horodaté en cas d'échec [Vérifié]. Sous concurrence, deux transactions peuvent calculer la même référence (l'index unique transforme alors la collision en erreur, pas en doublon silencieux). Le prompt maître interdit ce mécanisme pour les réceptions fournisseurs : une **séquence PostgreSQL transactionnelle** (`nextval`, atomique) sera utilisée pour `REC-AAAA-NNNNNN` (recommandation Phase 4, §8).

---

## 3. Composants à modifier (par phase)

| Fichier / module | Modification | Phase |
|---|---|---|
| `src/server/db/schema/enums.ts` | `CARTON` dans `stock_unit`, `OPENING_STOCK`, enums fournisseurs/paiements/documents/coûts | 1, 4, 6 |
| `src/server/db/schema/catalog.ts` | `product_packaging_variants`, `product_packaging_price_versions` ; enrichissement `suppliers` | 1, 4 |
| `src/server/db/schema/stock.ts` | `packaging_variant_id` (balances, mouvements, comptages, anomalies, seuils, alertes) ; index partiels sur `stock_balances` | 2 |
| `src/server/db/schema/procurement.ts` | `inventory_lots.packaging_variant_id`, `supplier_receipt_id/line_id` | 2, 4 |
| `src/server/db/schema/replenishment.ts`, `transfers.ts` | `packaging_variant_id` sur demandes et lignes de transfert | 2 |
| `src/server/db/schema/sales.ts` | Snapshots format sur `sale_lines` (`packaging_variant_id`, libellé, poids, `price_version_id`) | 2–3 |
| `src/server/db/schema/promotions.ts` | Ciblage/quota par variante (additif) | 3 |
| `src/server/db/schema/organization.ts` | `carton_sales_activated_at` (bascule) | 1 (colonne), 8 (activation) |
| `src/server/services/stock.service.ts` | `allocateFromLots` par variante + garde coût provisoire ; `lockBalance/ensureBalance` par variante ; séquence de références | 2, 4 |
| `src/server/services/pricing.service.ts` | `getApplicableCartonPrice`, `updateCartonPrice`, `getActiveCartonPrices` (OWNER) | 1 |
| `src/server/services/catalog.service.ts` | CRUD variantes (création nouvelle variante plutôt que modification) | 1 |
| `src/server/services/sales.service.ts` | `createCartonSale` ; rejet `KG/PIECE` après activation ; remboursements cartons | 3 |
| `src/server/services/transfer.service.ts`, `replenishment.service.ts`, `stock-count.service.ts`, `promotion.service.ts` | Paramétrage variante dans les flux existants | 2–3 |
| `src/server/services/analytics.service.ts` | Axe variante/fournisseur, volumes en cartons, indicateurs achats | 3, 7 |
| `src/server/services/export.service.ts` | Nouveaux datasets paginés | 6–7 |
| `src/server/services/commands.ts` | ~20 nouvelles commandes typées | 1–6 |
| `src/server/policies/permissions.ts` | 13 permissions cibles du prompt maître | 1–6 |
| `src/server/dal/snapshot.ts` | Variantes/prix cartons ; rédaction des coûts (vendeur/central) ; fournisseurs (owner/central filtrés) | 1–6 |
| `src/lib/erp/types.ts`, `src/lib/erp/store.tsx` | `StockUnit` étendu, types cartons, `createCartonSale`, CRUD variantes | 1–4 |
| `src/features/seller/SellerPosView.tsx` | Suppression pesée ; panier cartons ; formats + prix + stock par variante | 3 |
| `src/features/owner/OwnerCatalogAndPrices.tsx` | Catalogue par formats + prix carton + historique | 1 |
| `src/features/central/CentralViews.tsx` | Réceptions fournisseurs + documents (vue dédiée séparée recommandée) | 4–5 |
| `src/components/layout/*`, `src/lib/navigation.ts` | Rubrique « Gestion des achats » + écran entrepôt | 4–6 |

## 4. Composants obsolètes à désactiver (après bascule, jamais supprimés)

| Composant | Sort | Quand |
|---|---|---|
| `KgWeighPanel`, presets kg, saisie de poids (`SellerPosView`) | Supprimés de l'interface de vente | Phase 3 |
| Vente `KG`/`PIECE` dans `createSale` | Rejetée côté serveur pour toute **nouvelle** vente après activation ; historique intact | Phase 3 (schéma) + Phase 8 (activation `carton_sales_activated_at`) |
| Conversion cross-unit (`reference_weight_grams_per_piece`) | Plus utilisée par les nouvelles ventes ; colonne et données historiques conservées | Phase 3 |
| Double tarification `PIECE/KG` (`product_price_versions.unit`) | Lecture historique uniquement ; coût d'écriture fermé après bascule | Phase 3/8 |
| Création de réceptions via `port_receipts` (`recordPortReceipt`) | Circuit fermé aux nouvelles créations après Phase 4 ; tables/service conservés pour l'historique | Phase 4 |
| `product_packaging_versions` (une version ouverte/produit) | Conservé pour les lignes d'arrivage historiques ; remplacé fonctionnellement par les variantes | Phase 1+ |
| Commentaires/règles « seules `PIECE` et `KG` existent » (`enums.ts`, `types.ts`, MAJ.md §4.1) | Mis à jour explicitement à chaque phase | 1–3 |

Aucune table ni vente historique n'est supprimée ni convertie (voir §6).

---

## 5. Dépendances entre modules

```text
Catalogue variantes/prix (Ph.1)
   └─> Stock par variante (Ph.2) ──> Transferts/Réappro par variante (Ph.2)
   │                                      │
   └─> POS carton + createCartonSale (Ph.3) ──> COGS par lot (déjà froidé Ph.2)
                                        │
Fournisseurs + Réceptions (Ph.4) ──> Lots cartons (Ph.2) ──> Distributions boutiques
   └─> Documents/PDF (Ph.5) attachés à la réception
   └─> Factures/Paiements/Journal (Ph.6) ──> Solde fournisseur
   └─> Coût de revient (Ph.7) : prix d'achat ligne + frais capitalisés ──> unit_cost du lot ──> COGS (Ph.3) ──> Marges (Ph.7)
Bascule (Ph.8) : carton_sales_activated_at ferme KG/PIECE aux nouvelles ventes.
```

Dépendances techniques transverses :
- **Snapshot** ← toutes les phases (chaque entité nouvelle doit être mappée et filtrée par rôle).
- **Commandes** (`commands.ts`) ← toutes les écritures passent par des commandes typées.
- **Permissions** ← chaque service nouveau vérifie une permission dédiée.
- **Stock** ← fondateur : un lot carton ne peut exister qu'après Ph.2 ; les réceptions Ph.4 et l'ouverture de stock Ph.2 créent les mêmes structures (lot + mouvement + solde) via les primitives de `stock.service.ts`.

---

## 6. Migrations appliquées et données incompatibles

### 6.1 Migrations appliquées [Vérifié]
| Fichier | Contenu |
|---|---|
| `0000_initial_schema.sql` | Schéma initial complet (56 tables) |
| `0001_immutable_journal.sql` | Fonction `prevent_journal_mutation` + triggers sur `stock_movements`, `audit_logs`, `sale_allocations`, `payments` |
| `0002_organization_fiscal_mentions.sql` | Mentions de facture sur `organizations` |
| `0003_dual_pricing.sql` | `reference_weight_grams_per_piece` + unicité prix ouvert par `(product_id, unit)` |

Les prochaines migrations seront numérotées à partir de `0004` (séquence indicative du prompt maître validée contre `_journal.json`).

### 6.2 État de production (2026-12-30, SQL lecture seule) [Vérifié]
| Table | Lignes |
|---|---|
| `sites`, `products`, `suppliers`, `port_receipts`, `inventory_lots`, `stock_balances`, `sales`, `sale_lines`, `product_price_versions`, `product_packaging_versions`, `expenses` | **0** chacune |
| `users` | 1 (le OWNER) |
| Buckets Storage | `system-backups` uniquement |

**Conclusion données prod :** il n'existe en production **aucune donnée historique incompatible** (ni vente, ni stock, ni prix). Le risque de migration en production est donc quasi nul ; le risque réel se situe dans (a) les **fixtures de tests** et le **seed de démonstration** qui encodent le modèle `PIECE/KG`, et (b) l'exigence générique de préservation de l'historique, qui reste appliquée dans le schéma (colonnes nullable/variante nulle = historique).

### 6.3 Données incompatibles par conception
- Anciennes ventes `KG/PIECE` : consultables, jamais converties, jamais réutilisées comme mode de vente.
- Anciens stocks `KG/PIECE` : isolés des soldes cartons par les index partiels (variante `NULL`).
- Anciennes promotions à quotas `KG/PIECE` : non converties en cartons ; nouvelles promotions cartons distinctes.
- Seed démo (`src/server/db/seed.ts`, `scripts/seed-demo.ts`) : utilise les codes `SHOP_A/SHOP_B`, la double tarification et les conversions — à adapter en phase de bascule démo (Ph. 8), hors chemin production.

---

## 7. Risques de migration

| # | Risque | Mitigation prévue |
|---|---|---|
| R1 | `ALTER TYPE ... ADD VALUE 'CARTON'` ne peut pas être utilisé dans la même transaction que sa création (PostgreSQL) | Migration `0004` isolée, exécutée et validée avant `0005` (prompt maître §14.3) |
| R2 | Remplacement de l'unicité `stock_balances(site, product)` : les primitives actuelles (`lockBalance`, `ensureBalance`, `getBalance`) ne connaissent que le produit | Signature étendue par variante ; migration `0005` en index partiels ; tests de coexistence legacy/carton |
| R3 | `products.stock_unit` canonique entre en conflit avec « 1 produit = N formats » | Colonne conservée pour l'historique ; les nouveaux flux ignorent ce champ (documenté) ; aucune suppression |
| R4 | `nextReference` en `COUNT(*)+1` : collision possible sous concurrence | Séquence PostgreSQL dédiée pour les références de réception (`REC-...`) ; l'ancien mécanisme n'est pas étendu |
| R5 | Fuite des coûts d'achat vers SELLER (DTO snapshot) et sur-exposition CENTRAL_MANAGER | Rédaction serveur par rôle dans le snapshot dès les Phases 1–2 ; tests de sécurité dédiés |
| R6 | Lignes de transfert rattachées au lot : risque de consommer un lot d'un autre format | Filtre variante obligatoire dans `allocateFromLots` et vérification lot↔ligne ; invariant SQL « lot CARTON ⇒ variante » |
| R7 | Double circuit de réception (`port_receipts` + `supplier_receipts`) | Bascule d'interface en Phase 4 ; aucun écran ne crée les deux ; historique port en lecture |
| R8 | Upload 15 Mo via route Next/Vercel : limites de taille de requête à valider | Spike en Phase 5 (upload serveur), alternative documentée : URL d'upload signée directe vers Storage + enregistrement métadonnées après contrôle |
| R9 | Aucun client Storage ni variables d'environnement de service dans le projet | Phase 5 : création du bucket privé `supplier-documents` + secret serveur (jamais côté client) ; décision SDK vs REST (§9) |
| R10 | Dette préexistante : codes `SHOP_A/SHOP_B` codés en dur (messaging, dépenses, dashboard propriétaire, seed) [Vérifié par grep] | Hors périmètre cartons, mais à traiter avant la création des boutiques réelles promues en Phase 8 |
| R11 | Mouvements `qty > 0` : les corrections doivent rester des mouvements compensatoires typés | Convention existante conservée ; `OPENING_STOCK` positif uniquement |

**Plan de retour arrière (Phase 0) :** toutes les migrations prévues sont additives (nouvelles tables/colonnes/enums, index partiels remplaçant un index unique). Avant l'activation (`carton_sales_activated_at` non renseignée), un retour arrière = rollback du code déployé, les nouvelles structures restant dormantes et inoffensives. Après activation, retour arrière = rollback du code + réouverture temporaire des ventes `KG/PIECE` par l'absence de date (procédure documentée Phase 8) ; les données cartons créées entre-temps restent valides et consultables.

---

## 8. Nouvelles tables et colonnes nécessaires (cible validée contre l'existant)

**Nouvelles tables** (détail des champs dans le prompt maître §13, ajusté) :
1. `product_packaging_variants` — SKU unique par organisation (le prompt propose l'unicité par produit ; l'unicité par organisation est plus sûre pour un SKU commercial — arbitrage à valider en Phase 1), poids net nominal, `UNIQUE(id, product_id)` pour FK composites.
2. `product_packaging_price_versions` — prix par variante, une version ouverte par variante.
3. `supplier_receipts`, `supplier_receipt_lines`, `supplier_receipt_events`.
4. `supplier_documents` (métadonnées + SHA-256 + versions ; rattachement réception/facture/paiement exclusif contrôlé).
5. `supplier_receipt_cost_components`, `supplier_receipt_cost_allocations` (les allocations alimentent ensuite `lot_cost_components` existant).
6. `supplier_invoices`, `supplier_invoice_lines`, `supplier_invoice_receipt_allocations`.
7. `supplier_payments`, `supplier_payment_allocations`.
8. `supplier_account_entries` (journal append-only, mêmes triggers que `0001`).
9. Séquence PostgreSQL pour les références `REC-` (pas une table).

**Colonnes ajoutées aux tables existantes :** `packaging_variant_id` sur `stock_balances`, `inventory_lots` (+ `supplier_receipt_id`, `supplier_receipt_line_id`), `stock_movements`, `stock_count_lines`, `stock_anomalies`, `product_stock_thresholds`, `replenishment_alerts`, `replenishment_requests`, `stock_transfers`/`stock_transfer_lines`, `sale_lines` (+ snapshots), `promotion_targets`/`promotion_quota_allocations` (additif) ; `carton_sales_activated_at` sur `organizations` ; enrichissement complet de `suppliers` (code, raisons, contacts, NCC/RCCM, conditions de paiement — `name` et l'unicité existante conservés).

**Enums à ajouter :** `CARTON` (stock_unit), `OPENING_STOCK` (stock_movement_type), `supplier_receipt_status`, `supplier_invoice_status`, `supplier_payment_status`, `supplier_payment_method`, `supplier_document_type`, `supplier_cost_treatment`, `supplier_cost_allocation`. Aucun doublon avec l'existant [Vérifié].

---

## 9. Décisions restant à trancher (non bloquantes pour la Phase 1)

1. **Client Storage (Ph.5)** : ajouter `@supabase/supabase-js` (usage serveur uniquement, clé service) ou REST Storage via `fetch` sans nouvelle dépendance. Recommandation audit : REST — moins de surface, l'app n'utilise Supabase que comme PostgreSQL aujourd'hui.
2. **Upload (Ph.5)** : serveur-relais (simple, hash calculé serveur) vs upload direct signé (contourne les limites de requête Vercel). À trancher par un spike chiffré en début de Phase 5 ; le métadonnée + contrôle MIME/hash restent tenus par le serveur dans les deux cas.
3. **SKU des variantes** : unicité par organisation (recommandé) plutôt que par produit.
4. **Visibilité des coûts CENTRAL_MANAGER** : le prompt maître filtre « les informations financières sensibles » de son snapshot. Arbitrage Phase 4 : le central saisit les quantités et documents ; le prix d'achat de ligne peut être saisi par lui (réception physique) mais validé/modifié par le OWNER seul — la visibilité lecture de son propre prix saisi est à expliciter dans les tests.
5. **Seed démo cartons** : créer un jeu de démonstration carton distinct plutôt que migrer l'existant (Ph. 8).

---

## 10. Tests existants à mettre à jour et nouvelles suites

**Baseline : 110/110 verts (18 fichiers).** Suites directement impactées (à faire évoluer sans casser l'historique) :
- `a-business-rules` (règle « unités PIECE/KG » à reformuler), `c-stock-lots`, `d-workflow` (transferts/réappro), `e-sales-cash` (scénarios KG/PIECE → historique lecture seule après activation), `f-analytics`, `h-commands`, `k-dual-pricing` (conservation historique), `m-exports`.

**Nouvelles suites (nomenclature du prompt maître §21) :**
`q-carton-catalog`, `r-carton-pricing` (Ph.1) · `s-carton-stock` (Ph.2) · `t-carton-sales` (Ph.3) · `u-supplier-receipts` (Ph.4) · `v-supplier-documents` (Ph.5) · `w-supplier-invoices`, `x-supplier-payments` (Ph.6) · `y-supplier-costing` (Ph.7) · `z-carton-analytics` (Ph.7–8).
Chaque suite inclura les tests de sécurité du tableau §21.2 (vendeur/central refusés, cross-boutique, autre organisation).

---

## 11. Fichiers absents qui devront être créés

**Schéma/migrations :** `src/server/db/schema/supplier-procurement.ts` ; migrations `0004`…`0009` dans `drizzle/` (+ `_journal.json` régénéré par drizzle-kit).
**Services :** `carton-pricing.service.ts`, `carton-stock.service.ts`, `supplier.service.ts`, `supplier-receipt.service.ts`, `supplier-document.service.ts`, `supplier-receipt-pdf.service.ts`, `supplier-invoice.service.ts`, `supplier-payment.service.ts`, `supplier-account.service.ts`, `supplier-costing.service.ts` (+ `pdf-lib` en dépendance, Ph.5).
**Routes :** `src/app/api/supplier-receipts/[id]/pdf/route.ts`, routes d'upload/consultation documentaire (Ph.5), pages `(erp)/proprietaire/fournisseurs|achats|factures-fournisseurs|paiements-fournisseurs|comptes-fournisseurs|analyses-achats`, `(erp)/entrepot/receptions-fournisseurs`.
**Interfaces :** `src/features/owner/OwnerSuppliers.tsx`, `OwnerSupplierReceipts.tsx`, `OwnerSupplierInvoices.tsx`, `OwnerSupplierPayments.tsx`, `OwnerSupplierAccounts.tsx`, `OwnerPurchaseAnalytics.tsx`, `src/features/central/CentralSupplierReceipts.tsx`, `src/lib/pdf/supplier-receipt-template.ts`.
**Tests :** suites `q` → `z` ci-dessus.
**Documentation :** `docs/audits/carton-supplier-migration-audit.md` (ce rapport), puis `docs/carton-sales-rules.md`, `supplier-management.md`, `supplier-receipt-workflow.md`, `supplier-documents.md`, `supplier-accounting.md`, `carton-stock-management.md`, `carton-cutover-guide.md`, `supplier-migration-report.md`, et le rapport final `docs/carton-supplier-production-report.md`.

Chaque création sera livrée **par phase**, jamais en une seule modification massive (règle de progression §25 du prompt maître).

---

## 12. Constats vérifiés vs hypothèses — synthèse

**Vérifiés :** baseline complète verte (110/110, build, tsc) ; modèle `PIECE/KG` et double tarification ; `suppliers` minimal ; arrivages mono-produit ; absence totale de stockage/PDF/bucket documentaire ; production sans données métier (0 ligne partout sauf OWNER) ; fuite DTO des coûts vers le vendeur ; `nextReference` en `COUNT(*)+1` ; triggers d'immutabilité existants réutilisables ; workflow réappro/transfert/approbation déjà conforme à la cible.

**Hypothèses (à valider dans la phase indiquée) :** facilité de création du bucket `supplier-documents` par SQL (Ph.5) ; tenue des uploads 15 Mo via route serveur sur Vercel (Ph.5, spike) ; arbitrage de visibilité des prix pour le CENTRAL_MANAGER (Ph.4) ; configuration Playwright E2E existante mais non auditée en détail (Ph.8) ; stratégie exacte du seed démo carton (Ph.8).

## 13. Plan d'exécution par phases (rappel)

Ph.1 Catalogue cartons & prix → Ph.2 Stock/logistique cartons → Ph.3 Vente carton (POS + `createCartonSale`) → Ph.4 Fournisseurs & réceptions → Ph.5 Documents & PDF → Ph.6 Factures/paiements/comptes → Ph.7 Valorisation & analytique → Ph.8 Sécurisation, bascule (`carton_sales_activated_at`) et production.

**Statut de sortie de la Phase 0 :** audit complet, baseline verte enregistrée, plan de migration et de retour arrière définis. Aucun code métier modifié. La Phase 1 peut démarrer.
