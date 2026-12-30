# Moteur de promotions

- Types de remise : `PERCENTAGE` (1 % à 90 %) ou `FIXED_AMOUNT` (en FCFA par unité `PIECE` ou `KG`).
- Périmètre : produit(s) et boutique(s) ciblés. Chevauchement actif bloqué sur un même couple produit / boutique (non cumulable par défaut).
- Quota limité : chaque allocation boutique/produit maintient `initialQuota`, `consumedQuota` et `remainingQuota` (en pièces ou grammes entiers).
- Consommation atomique lors de `createSaleService`. Dès que `remainingQuota === 0` sur toutes les allocations, le statut passe automatiquement à `EXHAUSTED` et le tarif normal s'applique à nouveau.
- Annulation / remboursement (`refundSaleService`) : restitue la quantité consommée, le stock physique et réactive la promotion si elle était passée à `EXHAUSTED`.
- Les messages internes annoncent les promotions mais ne déterminent jamais les prix appliqués en caisse.
