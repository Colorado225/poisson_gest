# Audit Phase 0 — Cartons physiques & prix au kilogramme

> **Note de vocabulaire (migration `0023_supplier_arrival_vocabulary`)** : le circuit
> historiquement nommé « arrivages du port » s'appelle désormais **arrivage fournisseur**.
> Les tables `port_receipts` / `port_receipt_lines` ont été renommées en
> `supplier_arrivals` / `supplier_arrival_lines`, et les valeurs d'énumération
> `PORT_RECEIPT` en `SUPPLIER_ARRIVAL`. Les noms d'origine cités ci-dessous sont
> conservés tels quels : ce document est un audit daté, pas une référence à jour.

**Statut :** audit préalable à la refonte définitive de la logique métier
CARTONS / KILOGRAMMES (demande propriétaire). Aucune modification de code
n'a été effectuée avant la clôture de cet audit.
**Date :** 2026-12-31 · **Référentiel :** `main` @ `1d6ef02` (226 tests verts).

## 1. État de l'existant (constaté)

| Domaine | État constaté | Fichier |
|---|---|---|
| Catalogue formats | `product_packaging_variants` (poids **nominal** par format, SKU unique) | `schema/catalog.ts` |
| Prix cartons | `product_packaging_price_versions` : prix **par carton**, versionné par format | `carton-pricing.service.ts` |
| Prix produit | `product_price_versions` : prix pièce/kg **legacy** (boutiques non activées) | `pricing.service.ts` |
| Stock | `stock_balances` par (site, produit, **format**) — quantités en cartons, **aucun poids** | `schema/stock.ts` |
| Lots | `inventory_lots` agrégés par format — quantité en cartons, **aucun carton individuel** | `schema/procurement.ts` |
| Réceptions fournisseur | lignes par format (`qtyCartons`, `unitCostFcfa`) — **aucune pesée individuelle** | `supplier-receipt.service.ts` |
| Arrivages port | par format, cartons comptés — pesée globale optionnelle, **non ventilée** | `port-receipt.service.ts` |
| Transferts | par format, lots miroirs — **aucune identité de carton** | `transfer.service.ts` |
| Vente carton | `createCartonSale` : `packagingVariantId × qty`, prix **par carton** relu serveur | `sales.service.ts` |
| Comptabilité | CA = `sales.net_total`, COGS = lots consommés — corrects, mais **sans poids vendu** | `analytics.service.ts` |
| Tickets / exports | instantanés format (SKU, libellé, poids nominal) — **sans poids réel ni prix/kg** | `ticket.service.ts`, `export.service.ts` |

## 2. Incohérences avec la règle métier propriétaire

1. **Poids nominal ≠ poids réel.** Un format « 15 kg » vendu 3 fois pèse
   toujours 15 kg en base : impossible de représenter 15 / 20 / 17,5 / 18 kg
   pour le même produit sans créer 4 formats (et 4 prix).
2. **Prix par carton ≠ prix au kilogramme.** Le tarif est attaché au format ;
   un carton de 20 kg du même produit ne peut pas être facturé 20 × tarif/kg.
3. **Aucune traçabilité individuelle.** Un carton vendu n'est pas identifiable
   jusqu'à sa réception : seuls des lots agrégés existent.
4. **Stocks sans poids.** Impossible d'afficher « 10 cartons / 175 kg » :
   `stock_balances` ne connaît que des quantités.
5. **Transferts sans identité.** Les cartons changent de site sans conservation
   de leur poids réel (le poids nominal du format est supposé constant).

## 3. Décisions de refonte (implémentées, additives et rétrocompatibles)

| # | Décision | Justification |
|---|---|---|
| D1 | Nouvelle table `inventory_cartons` : carton **physique** traçable (`carton_reference`, `net_weight_grams` réel, `current_site_id`, statut) | Objet central de la gestion des stocks, comme recommandé |
| D2 | Nouvelle table `product_kg_price_versions` : tarif **par produit au kg**, versionné | Le prix de vente = poids réel × prix/kg |
| D3 | `createCartonSale` accepte `productId` (sans format) et `inventoryCartonIds` (sélection explicite) ; le format devient optionnel | Le produit est la référence commerciale |
| D4 | Si un tarif kg est applicable, il **prime** sur le prix par carton (repli legacy sinon) | Non-régression des 226 tests existants + bascule contrôlée |
| D5 | Réceptions / ouvertures acceptent des **pesées individuelles** (`cartonWeightsGrams`) ; repli sur le poids nominal du format sinon | Pesée à la réception, jamais recalculée |
| D6 | `stock_balances` gagne des colonnes **poids** (`available/reserved/in_transit_weight_grams`) maintenues transactionnellement | « Cartons » et « kg » jamais confondus |
| D7 | Transferts déplacent les cartons physiques (`IN_TRANSIT` → `IN_STOCK`), poids conservé | Chaîne logistique de bout en bout |
| D8 | Ventes figent `price_per_kg_fcfa_snapshot`, `total_weight_grams_snapshot` + `sale_carton_allocations` | Traçabilité carton → vente, historique immuable |
| D9 | Migration 0022 : backfill **contrôlé** (tarif kg dérivé seulement si tous les formats d'un produit impliquent le même prix/kg ; cartons physiques créés depuis les lots avec poids nominal) | Aucune réécriture d'historique |
| D10 | Remboursement : les cartons vendus reviennent en stock (`IN_STOCK`) | Opération inverse tracée, jamais de réécriture |

## 4. Hors périmètre / limites assumées

- Les formats (`product_packaging_variants`) sont **conservés** comme
  regroupement nominal (compatibilité, seuils, promotions, réappros) ; leur
  poids nominal devient un **défaut**, jamais une vérité physique.
- Les promotions carton restent calculées sur le prix nominal du carton
  (remise unitaire), appliquées au total réel de la ligne.
- Les lots restent l'unité de **coût** (COGS) ; les cartons sont l'unité de
  **traçabilité physique et pondérale**. Les deux sont maintenus ensemble.
- Aucune conversion automatique carton → pièces/kg n'est introduite :
  la vente reste exclusivement en cartons entiers.

## 5. Scénarios de validation (suite `ad`)

- **A** Réception fournisseur : 3 cartons 15/20/18 kg → central 3 cartons / 53 kg.
- **B** Transfert : 2 cartons identifiés → boutique 2 cartons / 35 kg, poids conservés.
- **C** Vente : tarif 2 000 FCFA/kg → 15 kg = 30 000, 20 kg = 40 000, total 70 000, stock 0/0.
- Versionnage du tarif kg (ventes passées inchangées), remboursement,
  blocage du prix par carton quand un tarif kg existe, idempotence.

## 6. Journal d'exécution (phases P1 → P12)

| Phase | Livrable | Fichiers |
|---|---|---|
| P1 | Modèle : carton physique + poids individuel | `drizzle/0022_carton_physical_kg.sql`, `schema/{stock,sales,procurement,transfers,catalog,enums}.ts` |
| P2 | Tarification au kilogramme versionnée | `kg-pricing.service.ts`, `money.ts` (`computeCartonKgAmount`), commandes `SET_PRODUCT_KG_PRICE` |
| P3 | Réceptions fournisseur pesées | `supplier-receipt.service.ts` (`cartonWeightsGrams`, `supplier_receipt_cartons`) |
| P4 | Inventaire exact cartons + poids | `carton-stock.service.ts`, `opening-stock.service.ts`, écrans stock vendeur/propriétaire |
| P5 | Transferts de cartons préservés | `transfer.service.ts` (`cartonIds`, `stock_transfer_carton_items`) |
| P6 | POS : vente exclusive de cartons entiers au kg | `sales.service.ts` (`createCartonSale`), `SellerPosView.tsx` |
| P7 | Finance : CA/marges exacts | lignes figées (tarif kg, poids), COGS par lot, `refundSale` |
| P8 | Analytique pondérale | `analytics.service.ts` (`cartonWeight`) |
| P9 | Documents | `ticket.service.ts`, `escpos-ticket.ts`, `export.service.ts` (export `cartons`, colonnes kg) |
| P10 | Sécurité des parcours | contrôles de statut/site/produit, entiers stricts, bascule par boutique |
| P11 | Migration sans réécriture | backfill contrôlé dans 0022 (tarif kg dérivé, cartons depuis lots) |
| P12 | Tests | `tests/ad-carton-physical-kg.test.ts` (AD1–AD10) ; suite complète 236 tests verte |

Contrôles finaux : `npm run lint` (`tsc --noEmit`) et `npm test` exécutés sur la
branche `arena/bb84553d-poisson-gest`.
