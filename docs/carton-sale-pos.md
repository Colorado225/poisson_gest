# Phase 3 — Vente de cartons au POS

Livré après la Phase 2 (`docs/carton-stock-logistics.md`). La bascule reste
pilotée par `organizations.carton_sales_activated_at` (Phase 8) : tant
qu'elle n'est pas renseignée, le POS historique PIECE/KG fonctionne inchangé
et la vente carton est refusée côté serveur.

## Modèle (migration additive `0009_carton_sale_lines`)

`sale_lines` gagne : `packaging_variant_id` (FK → variantes, `restrict`),
`packaging_sku_snapshot`, `packaging_label_snapshot`,
`net_weight_grams_snapshot`, `packaging_price_version_id` (FK → versions de
prix carton, `set null`). Contrainte CHECK : une ligne avec variante est
toujours en `CARTON` avec un SKU instantané non vide. Les lignes legacy
restent à `NULL` / '' — l'historique n'est ni supprimé ni réécrit.

## `createCartonSale` (transactionnel, `sales.service.ts`)

Schéma : `siteId`, `paymentMethod`, `idempotencyKey`,
`items[{packagingVariantId, qty}]` — quantité **entière de cartons**
(supérieur ou égal à 1) : aucun demi-carton, aucune conversion KG/PIECE,
aucun prix fourni par le client.

Dans une seule transaction :

1. boutique vérifiée, idempotence (rejeu = vente existante renvoyée) ;
2. bascule vérifiée : `carton_sales_activated_at` doit être renseigné ;
3. session de caisse ouverte du vendeur sur la boutique ;
4. par ligne : format actif de l'organisation, produit actif, **version
   tarifaire applicable relue côté serveur**
   (`getApplicableCartonPriceVersion`, Phase 1 enrichie de l'id de version) —
   aucun tarif publié = refus ;
5. décrémentation du solde **du format** + allocation FEFO/FIFO dans les lots
   du seul format ; COGS = somme des coûts des lots réellement consommés ;
6. ligne de vente avec instantanés immuables (SKU, libellé, poids net,
   version de prix, prix) ; allocations figées ; mouvement `SALE` en
   `CARTON` avec variante ;
7. paiement, mouvement de caisse, session créditée ; seuil d'alerte du
   format ; audit `CARTON_SALE_COMPLETED`.

Promotions : aucune sur les ventes cartons à ce stade (les promotions par
format seront additives, cf. audit §2.6) ; les champs promotion restent à
NULL/0 sur ces lignes.

## Fermeture du legacy et remboursements

- `createSale` (PIECE/KG) refuse toute **nouvelle** vente dès que la bascule
  est activée (message explicite renvoyant au POS carton). L'idempotence
  reste vérifiée avant : un rejeu d'une vente d'avant bascule renvoie
  l'existant. Historique, remboursements et tickets legacy intacts.
- `refundSale` est conscient du format : pour une ligne carton, le solde du
  format est restauré, les lots d'origine sont réabrités et le mouvement
  `RETURN_ACCEPTED` est écrit en `CARTON` avec la variante.

## Interface vendeur

- `CartonPosView` (dans `SellerPosView.tsx`) : affiché dès que
  `state.organization.cartonSalesActivatedAt` est renseigné ; cartes par
  format (prix de la version ouverte du snapshot, solde de la boutique du
  format), steppers cartons entiers bornés au stock, ticket avec mode de
  paiement, encaissement via la commande `CREATE_CARTON_SALE`, ticket
  réutilisant le dialogue existant (libellé du format affiché).
- Avant la bascule, l'ancien POS (pesée KG incluse) reste présenté tel quel.
- `formatQty`/`formatUnitLabel`/`formatPricePerUnit` connaissent `CARTON`.
- Snapshot : les instantanés du format sont exposés sur les lignes de vente ;
  les coûts d'allocation restent rédigés (0) pour les vendeurs.

## Tests (suite `t`, 10 cas)

Refus avant activation ; vente 3 × 12 kg (prix serveur, instantanés,
version de prix figée, COGS, solde, mouvement, caisse) ; idempotence ;
stock insuffisant = zéro écriture ; format sans tarif ; format désactivé
puis réactivé ; legacy fermé après activation ; vente multi-formats ;
snapshot vendeur ; remboursement carton (lots + solde restaurés, ligne
historique inchangée).

Résultats : suite complète **150/150** (140 + 10 nouveaux), `tsc` vert,
build vert.

## Hors périmètre

- Réceptions fournisseurs créant les lots vendus : Phase 4 (les lots actuels
  proviennent d'ouvertures Phase 2 ou de transferts).
- Procédure d'activation elle-même (contrôles préalables, bascule) :
  Phase 8. Les promotions par format et l'analytique par format suivront.
