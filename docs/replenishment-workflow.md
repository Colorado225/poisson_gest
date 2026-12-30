# Workflow de réapprovisionnement

```text
ALERT_CREATED (seuil bas / rupture / signalement vendeur)
      |
      v
PROPOSED_BY_CENTRAL -> PENDING_OWNER_APPROVAL
      |
      +--> REJECTED (aucun mouvement de stock)
      |
      v
APPROVED (réservation logique au central + création StockTransfer PREPARING)
      |
      v
DISPATCHED (débit disponible central -> crédit inTransitQty boutique)
      |
      v
COMPLETED / DISCREPANCY (crédit boutique de la quantité confirmée uniquement)
```

## Verrous appliqués dans `src/lib/erp/services.ts`

- Le vendeur peut uniquement émettre un signalement (`createSellerSignalService`) et confirmer la réception sur **sa** boutique.
- Le responsable central ne peut jamais approuver sa propre demande (`assertPermission(actor, 'REPLENISHMENT_APPROVE')`).
- Il est interdit d'expédier ou de réceptionner une quantité supérieure à `approvedQty`.
- Tout manquant constaté à la réception ouvre une anomalie `TRANSFER_DISCREPANCY` soumise au propriétaire.
