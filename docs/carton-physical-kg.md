# Carton physique et prix au kilogramme (refonte 0022)

Cette page décrit la logique métier définitive des cartons : vente,
approvisionnement, stockage, distribution et comptabilité. Elle complète
`docs/carton-catalog-pricing.md`, `docs/carton-stock-logistics.md`,
`docs/carton-sale-pos.md` et `docs/audits/carton-physical-kg-audit.md`.

## 1. Les quatre principes

1. **La boutique vend exclusivement des cartons entiers.** Aucune pièce
   individuelle, aucun demi-carton, aucune vente au kilogramme sans carton,
   aucune conversion automatique d'un carton en poissons.
2. **Le poids est variable par carton.** Un carton de tilapia peut peser 15, 17,5,
   18 ou 20 kg. Le poids est enregistré à la réception fournisseur, conservé
   pendant les transferts, jamais recalculé à partir d'un nombre moyen de
   poissons.
3. **La vente se calcule au kilogramme** : `Prix_carton = Poids_réel × Prix_kg`.
   Exemple : 15 kg × 2 000 = 30 000 FCFA ; 20 kg × 2 000 = 40 000 FCFA.
   La quantité vendue reste un **nombre entier de cartons** ; le poids sert la
   valorisation et les statistiques pondérales.
4. **La chaîne logistique est unique** : fournisseur → entrepôt central
   (réception, pesée, stockage) → transfert de cartons entiers → boutique →
   vente client. Aucun compartiment ne contourne la chaîne.

## 2. Objets du domaine

| Objet | Table | Rôle |
|---|---|---|
| Produit (poisson) | `products` | Référence commerciale |
| Format nominal | `product_packaging_variants` | Regroupement/étiquette, poids nominal par défaut |
| **Carton physique** | `inventory_cartons` | Objet central du stock : référence unique, poids réel, site, statut |
| Tarif kg | `product_kg_price_versions` | Tarif de vente versionné au kilogramme, par produit |
| Tarif par carton (legacy) | `product_packaging_price_versions` | Repli historique, inchangé |
| Stock | `stock_balances` | Cartons **et** poids (disponible / réservé / en transit) |
| Vente | `sale_lines` + `sale_carton_allocations` | Cartons entiers, poids réel et tarif kg figés |

Statuts d'un carton physique : `IN_STOCK` → `RESERVED` → `IN_TRANSIT` →
`IN_STOCK` → `SOLD`, avec `RETURNED` (retour client remis en stock) et
`DAMAGED` (écart constaté).

## 3. Cycle de vie complet

### Réception fournisseur (P3)

`recordSupplierReceipt` accepte `cartonWeightsGrams` : **une pesée par carton**.
Une longueur différente du nombre de cartons est refusée. La validation
propriétaire crée, pour chaque pesée, un carton physique (`inventory_cartons`)
rattaché à son lot, avec son poids réel. Sans pesée, le poids nominal du format
sert de défaut, carton par carton.

### Entrepôt (P4)

Le stock d'ouverture (`recordOpeningStock`) accepte aussi des pesées
individuelles. À tout instant, l'inventaire expose deux indicateurs distincts :

| Boutique | Cartons | Poids total |
|---|---|---|
| Boutique A | 10 | 175 kg |
| Boutique B | 8 | 142 kg |
| Entrepôt central | 35 | 620 kg |
| **Total** | **53** | **937 kg** |

### Transferts (P5)

`dispatchTransfer` accepte `cartonIds` : ce sont les cartons **réels** qui
partent, avec leur poids. Ils passent `IN_TRANSIT` vers la boutique, puis
reviennent `IN_STOCK` à la réception physique. Les soldes pondéraux suivent la
même transaction que les quantités.

### Vente (P6, P7)

Si le produit possède un tarif kg applicable, `createCartonSale` valorise chaque
carton vendu au poids réel. L'item accepte :

- `cartonIds` : cartons identifiés (poids réel préservé) ;
- `productId` + `qty` : sélection automatique des cartons les plus anciens ;
- `packagingVariantId` : repli historique avec prix par carton.

Chaque ligne fige `price_per_kg_fcfa_snapshot`, `total_weight_grams_snapshot`
et `kg_price_version_id` ; chaque carton vendu est tracé dans
`sale_carton_allocations` (référence, poids, prix du carton). Un remboursement
remet les cartons en stock avec leur poids d'origine.

### Tarifs (P2)

Seul le propriétaire publie un tarif kg (`KG_PRICE_MANAGE`, commande
`SET_PRODUCT_KG_PRICE`). Une publication clôture la version ouverte : les ventes
passées conservent leur tarif, les suivantes utilisent le nouveau.

## 4. Indicateurs (P8, P9)

- `analytics.cartonWeight` : cartons vendus, poids vendu, poids moyen par
  carton, cartons en stock, poids en stock, prix moyen réellement facturé au kg.
- Export `cartons` : un carton par ligne (référence, poids réel, statut, vente).
- Export `stock` : colonnes séparées « cartons » et « poids (kg) ».
- Ticket : `2 cartons (35 kg)` et `2 000 FCFA/kg` sur les lignes au kilogramme.

## 5. Garde-fous (P10)

- Vente refusée si le carton n'est pas `IN_STOCK`/`RETURNED` dans la boutique.
- Vente refusée si le carton appartient à un autre produit ou à un autre site.
- Vente refusée si la quantité est fractionnaire.
- Sur une boutique activée, les ventes legacy PIECE/KG restent bloquées.
- Aucun stock négatif : quantités et poids sont vérifiés dans la même écriture.

## 6. Validation (P12)

`tests/ad-carton-physical-kg.test.ts` couvre les trois scénarios de référence :

- **A** : réception Tilapia 15 + 20 + 18 kg = 3 cartons / 53 kg au central ;
- **B** : transfert des cartons 15 et 20 kg = 2 cartons / 35 kg en boutique ;
- **C** : vente à 2 000 FCFA/kg = 30 000 + 40 000 = 70 000 FCFA, stock restant
  0 carton / 0 kg.
