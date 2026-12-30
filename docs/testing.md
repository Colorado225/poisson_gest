# Tests de non-régression (A à M)

La suite automatisée Vitest est définie dans [`tests/erp.test.ts`](../tests/erp.test.ts) et couvre l'ensemble des règles impératives de `MAJ.md` (Partie 22) :

| Suite | Couverture |
|---|---|
| Test A — Permissions | Blocage vendeur (prix, promo, approbation, cross-boutique) et blocage responsable central (auto-approbation, dépenses) — 3 cas |
| Test B — Approbation | Refus sans mouvement de stock, approbation avec quantité ajustée, blocage sur-expédition et sur-réception |
| Test C — Stock | Arrivage réel uniquement + anomalie d'écart, point journalier non destructif jusqu'à validation propriétaire — 2 cas |
| Test D — Promotions | Remise -15 % ciblée Boutique B uniquement, plein tarif Boutique A, épuisement automatique `EXHAUSTED`, idempotence, restitution au remboursement |
| Test E — Caisse | Clôture avec écart documenté, verrouillage session clôturée, ouverture nouvelle session |
| Test F — Finances | Répartition explicite des charges communes (`CUSTOM`), couverture `null` si ventes nulles, taux d'écoulement |
| Test G — Règle de découpe | Refus strict de l'unité `CUT` et vérification d'intégrité `PIECE` / `KG` sur tout l'état |
| Test H — Promos catégorie & restauration JSON | Quotas séparés `PIECE` / `KG` par catégorie entière, blocage des chevauchements, validation stricte JSON (rejet corrompu, `CUT`, absence de `OWNER` actif) — 2 cas |
| Test I — Catalogue & charges | Archivage doux produits/catégories, catégories de dépenses et charges récurrentes (`DUE`, non comptées comme payées) réservés au propriétaire |
| Test J — Traçabilité FEFO | Priorité d'allocation au lot ayant la date d'expiration la plus proche lors d'un transfert entrepôt vers boutique |
| Test K — Messagerie cloisonnée | Blocage de la diffusion `ALL` et des messages cross-boutique pour les vendeurs ; autorisation des canaux conformes par rôle |
| Test L — Annulation réapprovisionnement | Annulation propriétaire d'une demande approuvée non expédiée, libération du stock réservé, blocage d'expédition et interdiction après expédition ou aux non-propriétaires |
| Test M — Édition catalogue & décaissement | Modification propriétaire des catégories et fiches produits (RBAC, unicité SKU, `stockUnit` verrouillé) et sortie de caisse `CASH_OUT` documentée (solde, motif, session clôturée, cross-boutique) — 2 cas |

Total : **18 tests automatisés** répartis sur les suites A à M.

## Exécution

```bash
npm test
```
