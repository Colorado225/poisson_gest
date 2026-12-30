# Moteur de promotions

## 1. Modèle

| Table | Contenu |
|---|---|
| `promotions` | Nom, type (`PERCENTAGE` \| `FIXED_AMOUNT`), valeur, statut (`SCHEDULED`, `ACTIVE`, `PAUSED`, `STOPPED`, `EXHAUSTED`, `EXPIRED`), période. |
| `promotion_targets` | Ciblage `PRODUCT` ou `CATEGORY`, et sites ciblés. |
| `promotion_quota_allocations` | **Quota par produit, par site et par unité** : `initial_quota`, `consumed_quota`, `remaining_quota`. |
| `promotion_usages` | Consommation réelle par ligne de vente (immuable). |
| `promotion_events` | Historique (`ACTIVATED`, `LOW_QUOTA`, `EXHAUSTED`, `STOPPED`, `REVERSED`). |

## 2. Règles de calcul

- La remise est calculée **côté serveur** : le vendeur ne saisit jamais un prix.
- `PERCENTAGE` : remise arrondie au FCFA, plafonnée à 99 %.
- `FIXED_AMOUNT` : remise plafonnée au prix normal (prix final ≥ 0).
- Les quantités `KG` sont manipulées en grammes ; une remise de 500 FCFA/kg sur
  1 500 g donne `1,5 × 500 = 750 FCFA`.

## 3. Quotas

- Quota **par unité** : les pièces et les kilogrammes ne partagent jamais un quota
  (`quotaPiecePerSite` / `quotaKgGramsPerSite`).
- Quota **par boutique** : une promotion peut cibler la seule Boutique B.
- Consommation **atomique** :

```sql
UPDATE promotion_quota_allocations
   SET consumed_quota = consumed_quota + :qty,
       remaining_quota = remaining_quota - :qty
 WHERE id = :allocation AND remaining_quota >= :qty
RETURNING remaining_quota, initial_quota;
```

  Aucune ligne mise à jour → erreur métier (quota épuisé).
- À `remaining_quota = 0` : promotion passée en `EXHAUSTED`, événement + notification.
- Seuil de vigilance (20 % restants) : événement `LOW_QUOTA` unique + notification.

## 4. Application à la vente

`createSale` : prix normal (`product_price_versions`) → promotion applicable
(`findApplicablePromotion`) → contrôle du quota → consommation → photo de prix
(`normal_unit_price`, `final_unit_price`, `line_discount_total`).

Le total de la vente est la somme des lignes nettes : aucune remise globale
n'est acceptée depuis le client.

## 5. Remboursement

`refundSale` (propriétaire) :

- restaure les quantités sur les lots d'origine (`RETURN_ACCEPTED`) ;
- recrédite le quota promotionnel (borné à `initial_quota`) ;
- enregistre un événement `REVERSED` ;
- laisse la vente initiale intacte, avec le statut `REFUNDED`.

## 6. Anti-chevauchement

Avant création, le service vérifie qu'aucune promotion active ne cible déjà le
même produit/site sur la même période : deux remises ne se cumulent jamais.

## 7. Vérifications automatisées

| Test | Vérification |
|---|---|
| E1 | Remise −15 % appliquée (5 000 → 4 250 FCFA), quota décrémenté de 3, ligne figée. |
| E3 | Quota épuisé → `EXHAUSTED`, vente suivante au tarif normal. |
| E4 | Remboursement : stock restauré, quota restitué, mouvement inverse. |
| A5 | Un responsable central ne peut pas créer de promotion. |
