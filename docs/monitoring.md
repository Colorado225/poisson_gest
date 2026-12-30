# Supervision d'exploitation

## 1. Où

`/proprietaire/supervision` — accessible **uniquement** au propriétaire
(`AUDIT_VIEW`) ; un autre rôle est redirigé vers son espace (307).

## 2. Indicateurs (aucune donnée simulée)

| Indicateur | Source |
|---|---|
| Base de données (moteur + latence) | `SELECT 1` chronométré, `DATABASE_URL` → PostgreSQL, sinon PGlite |
| Sessions actives | `user_sessions` non révoquées et non expirées de l'organisation |
| Comptes actifs | `users.is_active` |
| Commandes en échec (24 h) | `audit_logs.action = 'COMMAND_FAILED'` |
| Connexions refusées (24 h) | `audit_logs.action = 'LOGIN_FAILED'` |
| Identifiants sous limitation | `rate_limit_hits` encore valides (8 tentatives / 15 min) |
| Incidents récents | mêmes journaux, triés du plus récent au plus ancien (25 par défaut) |

Pastilles : latence > 200 ms → vigilance, > 500 ms → critique ; tout échec
non nul → vigilance. Une base injoignable renvoie un message d'erreur explicite
au lieu d'un écran vide.

## 3. Journalisation des échecs de connexion

`signIn` enregistre un `LOGIN_FAILED` **uniquement si le compte existe**
(mot de passe faux ou compte désactivé) : aucune écriture illimitée pour des
adresses inconnues, celles-ci restant couvertes par la limitation de débit.
Le message d'erreur renvoyé à l'utilisateur reste identique (pas d'énumération
de comptes) et le compte **n'est jamais désactivé automatiquement**.

## 4. Ce que la supervision ne fait pas

- Pas d'alerting sortant (e-mail/Slack) : consultation à la demande.
- Pas d'historique de métriques : les compteurs se recalculent depuis les
  journaux, aucune série temporelle n'est stockée.
- Pas de trace des erreurs 5xx du framework : elles restent dans les journaux
  de la plateforme (Vercel), la supervision couvrant les échecs métier.
