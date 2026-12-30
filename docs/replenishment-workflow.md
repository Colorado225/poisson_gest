# Chaîne de réapprovisionnement

## 1. Principe directeur

> **Aucun réapprovisionnement n'existe sans une approbation explicite du propriétaire.**

Un vendeur signale un besoin, le responsable central propose, le propriétaire
décide. Le transfert n'est créé **qu'au moment de l'approbation**.

## 2. Machine à états

```
        (seuil atteint)                    (vendeur / système)
              │                                   │
              ▼                                   ▼
      replenishment_alerts ────────────► NEED_REVIEW
                                                  │  proposeReplenishment (central)
                                                  ▼
                                     PENDING_OWNER_APPROVAL
                                        │             │
                        decideReplenishment          │ REJECT
                        (owner, APPROVE)             ▼
                                        │         REJECTED
                                        ▼
                       stock_transfers (PREPARING) + réservation du stock central
                                        │
                              dispatchTransfer (central)
                                        ▼
                                   DISPATCHED ──► PARTIALLY_RECEIVED ──► RECEIVED
                                        │                 │
                                        └──► anomalies de manquant (propriétaire)
```

Statuts de la demande : `NEED_REVIEW` → `PENDING_OWNER_APPROVAL` → `APPROVED`
→ `PREPARING`/`DISPATCHED` → `PARTIALLY_RECEIVED` → `RECEIVED` → `COMPLETED`
(ou `REJECTED`, `CANCELLED`, `EXPIRED`).

## 3. Qui fait quoi

| Étape | Acteur | Service | Effet |
|---|---|---|---|
| Signaler | Vendeur (sa boutique) | `createSellerSignal` | Alerte `ACTIVE` + notification propriétaire/entrepôt. Aucun transfert. |
| Proposer | Responsable central | `proposeReplenishment` | Demande `PENDING_OWNER_APPROVAL`, motif obligatoire. |
| Décider | **Propriétaire seul** | `decideReplenishment` | `APPROVE` : réserve le stock central, crée le transfert `PREPARING`. `REJECT` : motif, aucun mouvement. |
| Préparer / expédier | Responsable central | `dispatchTransfer` | Débite le central, met en transit, mouvement `TRANSFER_DISPATCH`. |
| Réceptionner | Vendeur destinataire (ou propriétaire) | `receiveTransfer` | Crédite la quantité **réellement reçue**, mouvement `TRANSFER_RECEIPT`. |
| Annuler | Propriétaire (avant expédition) | `cancelReplenishment` | Libère la réservation, transfert annulé. |

Contrôles systématiques :

- approbateur ≠ demandeur ;
- stock central mobilisable = `available − reserved` ; insuffisant → refus ;
- expédition impossible hors `APPROVED`/`PREPARING` ;
- réception impossible hors `DISPATCHED`/`PARTIALLY_RECEIVED` ;
- quantité reçue ≤ restant expédié.

## 4. Réceptions partielles et écarts

`receiveTransfer` accepte une quantité inférieure au restant expédié :

- le stock de la boutique n'augmente que de la quantité confirmée ;
- le transfert passe en `PARTIALLY_RECEIVED` tant que le restant n'est pas reçu ;
- un manquant crée `stock_transfer_discrepancies` **et** une anomalie
  `TRANSFER_DISCREPANCY` en attente du propriétaire (jamais d'ajustement automatique) ;
- une fois le complément reçu, le transfert passe `RECEIVED` et la demande `COMPLETED`.

## 5. Traçabilité

`replenishment_events` et `stock_transfer_events` enregistrent chaque transition
(acteur, horodatage, note, statut source/cible). `replenishment_approvals` porte
la décision du propriétaire (quantité proposée, quantité approuvée, note).

## 6. Vérifications automatisées

| Test | Vérification |
|---|---|
| D1 | Aucun transfert avant approbation ; auto-approbation refusée. |
| D2 | L'approbation crée un transfert `PREPARING` et réserve le stock sans le débiter. |
| D3 | L'expédition débite le central, met en transit, refuse les vendeurs. |
| D4 | Réception partielle, refus de sur-réception, refus d'une autre boutique, clôture conforme. |
| D5 | Les lots de la boutique descendent du lot central. |
| G5 | Chaque décision est journalisée dans `audit_logs`. |
