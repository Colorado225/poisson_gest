# Stratégie de migration

1. **Sauvegarde initiale** : exporter un instantané JSON complet depuis *Paramètres > Exporter sauvegarde JSON*.
2. **Nettoyage contrôlé** : exclure toute donnée historique liée à d'anciens stocks de poissons découpés (`CUT`). Ne jamais convertir automatiquement des quantités découpées en stock entier.
3. **Mapping** : convertir les poids en grammes entiers (`kg × 1000`) et les montants en FCFA entiers.
4. **Import & contrôle** : vérifier la correspondance exacte des soldes (`stock_balances` vs somme des `stock_movements`), des lots disponibles et des quotas promotionnels restants.
5. **Bascule** : conserver l'export JSON d'archive hors ligne avant mise en production.
