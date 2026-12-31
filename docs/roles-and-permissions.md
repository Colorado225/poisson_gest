# Rôles et permissions

## 1. Trois rôles, une hiérarchie stricte

```
OWNER (propriétaire)  ── décide, approuve, fixe les prix, seule autorité financière
   ▲
   │ propose / exécute uniquement
CENTRAL_MANAGER (entrepôt central)
   ▲
   │ vend, encaisse, réceptionne — dans SA boutique
SELLER (vendeur)
```

- Un seul `OWNER` par organisation (`createUser` refuse un second propriétaire).
- `CENTRAL_MANAGER` est rattaché à l'entrepôt central.
- `SELLER` est rattaché à une boutique unique.

## 2. Matrice des permissions

| Permission | OWNER | CENTRAL_MANAGER | SELLER |
|---|:--:|:--:|:--:|
| `CATALOG_MANAGE`, `PACKAGING_MANAGE`, `PRICE_MANAGE`, `THRESHOLD_MANAGE` | ✅ | — | — |
| `PROMOTION_MANAGE` | ✅ | — | — |
| `SUPPLIER_ARRIVAL_CREATE` | ✅ | ✅ | — |
| `DAILY_COUNT_CREATE` | ✅ | ✅ | — |
| `STOCK_ADJUSTMENT_APPROVE` | ✅ | — | — |
| `REPLENISHMENT_PROPOSE` | ✅ | ✅ | — |
| `REPLENISHMENT_APPROVE` | ✅ (seul) | — | — |
| `TRANSFER_PREPARE_DISPATCH` | ✅ | ✅ | — |
| `TRANSFER_RECEIVE` | ✅ | ✅ | ✅ (sa boutique) |
| `SELLER_SIGNAL_CREATE` | ✅ | — | ✅ |
| `SALE_CREATE`, `CASH_OPERATE` | ✅ | — | ✅ |
| `SALE_READ` (ticket de caisse) | ✅ | — | ✅ (sa boutique) |
| `SALE_REFUND` | ✅ | — | — |
| `CASH_VIEW_ALL`, `FINANCE_VIEW`, `AUDIT_VIEW`, `EXPENSE_MANAGE`, `USER_MANAGE`, `ORG_SETTINGS_MANAGE` | ✅ | — | — |
| Supervision (`AUDIT_VIEW`) — `/proprietaire/supervision` | ✅ | — | — |
| `MESSAGE_SEND` | ✅ | ✅ | ✅ |

Source unique : `ROLE_PERMISSIONS` dans `src/server/policies/permissions.ts`.

## 3. Portée par établissement

`assertSiteAccess(actor, siteId)` :

- `OWNER` : tous les établissements de son organisation.
- `CENTRAL_MANAGER` : uniquement l'entrepôt central.
- `SELLER` : uniquement sa boutique.

Toute opération ciblant un site passe par ce contrôle, y compris les ventes, la
caisse, les réceptions et les signalements. Un vendeur qui tente d'agir sur une
autre boutique reçoit un refus explicite (test `A3`).

## 4. Application côté serveur

| Niveau | Mécanisme |
|---|---|
| Page | `requirePageActor([role])` → redirection vers l'espace légitime (`/proprietaire/dashboard`, `/entrepot/dashboard`, `/boutique/vente`). |
| Server Action | `requireActor()` relit l'acteur en base ; aucune donnée de rôle ne vient du client. |
| Service | `assertPermission(actor, permission, siteId?)` avant toute écriture. |
| Base | Contraintes `CHECK`, clés étrangères, triggers d'immuabilité. |

Masquer un bouton n'est jamais une mesure de sécurité : chaque suite de tests
(A–J) vérifie le refus **serveur**, même quand l'interface l'aurait permis.
Répartition effective : OWNER 24 permissions, CENTRAL_MANAGER 6, SELLER 6.

## 5. Premier propriétaire (amorçage sécurisé)

Aucun mot de passe n'est présent dans le dépôt, aucune route publique de
création de propriétaire n'existe.

```bash
OWNER_EMAIL=... OWNER_NAME=... OWNER_PASSWORD=... npm run db:create-owner
```

- Sans `OWNER_PASSWORD`, un mot de passe aléatoire est généré et affiché **une
  seule fois**.
- La commande refuse un second propriétaire et une adresse déjà utilisée.
- Ensuite, toutes les créations de comptes passent par
  `createUser` (permission `USER_MANAGE`) avec mot de passe temporaire transmis
  hors application.

## 6. Espace « Mon compte »

Accessible aux trois rôles (`/compte`, garde `requirePageActor()`), il affiche
l'identité, le rôle, l'établissement, le nombre de sessions actives et permet
de **changer son propre mot de passe** (`changePasswordAction`) : ancien mot de
passe vérifié côté serveur, politique de robustesse, puis fermeture de toutes
les sessions et retour à la page de connexion.

## 7. Ticket de caisse et confidentialité des ventes

`getSaleTicket(actor, saleId)` applique `assertPermission(actor, 'SALE_READ',
sale.siteId)` : le vendeur ne peut imprimer que les ventes de **sa** boutique,
le propriétaire toutes, l'entrepôt aucune. Un identifiant appartenant à une
autre boutique — ou inexistant — renvoie la même page 404 : impossible de
distinguer « inexistant » de « interdit ».

## 8. Partage d'un ticket

`createTicketShareLink(saleId)` (Server Action) réutilise `getSaleTicket` : un
vendeur ne peut partager que les ventes de sa boutique, le propriétaire toutes.
Le lien produit est **signé (HMAC), limité à ce ticket et expire en 7 jours** ;
il n'ouvre aucune action et ne remplace jamais une session (voir
[printing-and-sharing.md](printing-and-sharing.md)).

## 9. Déconnexion et révocation

- `signOutAction` détruit la session en base et efface le cookie.
- Désactivation d'un compte → sessions révoquées (`revoked_at`) + `session_version`
  invalidé.
- Changement de mot de passe → toutes les sessions de l'utilisateur sont fermées.

## 10. Exports de données

| Rôle | Exports CSV (ventes, charges, stocks, audit) |
|---|:--:|
| `OWNER` | ✅ (`FINANCE_VIEW`) — paginés côté serveur, plafonnés |
| `CENTRAL_MANAGER` | — |
| `SELLER` | — |

Chaque page est une requête `LIMIT/OFFSET` triée de façon déterministe
(`exportPage`) : un export ne peut donc ni dépasser le périmètre de
l'organisation, ni charger indéfiniment de lignes en mémoire (tests `M1–M6`).
