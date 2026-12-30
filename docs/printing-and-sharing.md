# Impression et partage des tickets

## 1. Trois canaux, un même document

| Canal | Usage | Dépendance |
|---|---|---|
| Navigateur (`Imprimer`) | poste avec imprimante A4 / ticket via pilote système | aucune |
| **ESC/POS direct** (`Imprimer (thermique)`) | imprimante thermique USB 58 ou 80 mm | Chrome / Edge desktop (Web Serial) |
| **Lien de partage signé** | envoi par WhatsApp, SMS, e-mail au client | aucune |

Le numéro du document reste la **référence de vente** dans les trois cas, et les
montants proviennent des lignes figées de la vente.

## 2. Flux ESC/POS

`src/lib/escpos.ts` est un générateur **pur** (aucun accès réseau ni DOM) :

- largeur 32 colonnes (58 mm) ou 48 colonnes (80 mm) ;
- initialisation `ESC @`, en-tête centré en double largeur, séparateurs,
  lignes « libellé … montant » alignées, total en gras, TVA incluse, pied de
  ticket, avance papier puis coupe `GS V 66 0` ;
- ouverture du tiroir-caisse optionnelle (`ESC p`, test `L4`) ;
- **translittération CP437** : `É` → `E`, `à` → `a`, `—` → `-` ; aucun octet
  hors ASCII n'est émis (test `L2`) ;
- les libellés trop longs sont repliés sur la largeur du papier (test `L3`).

`src/components/tickets/ThermalPrintButton.tsx` ouvre le port série choisi par
l'utilisateur (`navigator.serial.requestPort()`), écrit le flux par blocs de
256 octets puis referme le port. Sur un navigateur sans Web Serial, le bouton
l'indique explicitement et l'impression navigateur reste disponible.

`toEscPosInput(ticket)` (`src/lib/escpos-ticket.ts`) traduit un ticket applicatif
en données d'impression : quantités formatées (pièces / kg), prix unitaires,
remises, totaux, mentions légales.

## 3. Lien de partage signé

`/tickets/[id]?share=<expiration>.<signature>`

- signature `HMAC-SHA256(AUTH_SECRET, saleId.expiration)` en base64url ;
- validité **7 jours** (`SHARE_TOKEN_TTL_MS`) ;
- comparaison en temps constant (`timingSafeEqual`) ; signature invalide,
  altérée, expirée ou liée à une autre vente → refus ;
- la page accepte deux portes : session authentifiée (`SALE_READ` + périmètre
  d'établissement) **ou** jeton valide ; le mode partagé masque les commandes
  (impression thermique désactivée, pas de bouton de partage) et n'affiche que
  le ticket concerné ;
- aucune action métier n'est possible avec ce jeton : il ne remplace pas une
  session et n'accorde aucun autre droit (test `L6`).

Révocation : faire tourner `AUTH_SECRET` invalide instantanément tous les liens
créés (au prix de la déconnexion de tous les utilisateurs).

## 4. Limites assumées

- Pas d'impression ESC/POS depuis un serveur : il faut un poste navigateur
  compatible et l'autorisation utilisateur sur le port série.
- Pas d'envoi automatique par e-mail/SMS : le lien est copié puis transmis par
  le canal de l'utilisateur (aucun fournisseur transactionnel configuré).
- Pas de rendu graphique (logo, QR) : le flux reste textuel et vérifiable.
