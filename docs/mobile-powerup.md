# Power-up mobile-first — tâches primordiales par interface

L'application est conçue mobile-first (topbar 52 px, barre d'onglets 58 px,
zone du pouce). Le **power-up** ajoute un accès permanent, en bas à droite, aux
tâches primordiales de l'espace courant — sans ouvrir le menu ni le tiroir.

## 1. Où et comment

- **Fichiers** : `src/lib/erp/powerup.ts` (catalogue) et
  `src/components/layout/TaskPowerUp.tsx` (interface), monté par
  `src/components/layout/AppShell.tsx` (donc présent sur les 3 espaces, jamais
  sur la connexion).
- **Position** : `position: fixed`, `right: 12 px` et
  `bottom: calc(58px + env(safe-area-inset-bottom) + 12px)` sur téléphone —
  juste au-dessus de la barre d'onglets, dans la zone atteignable au pouce ;
  `right: 24 px` / `bottom: 24 px` sur desktop (`lg`).
- **Déclencheur** : pastille de 56 px de haut (`Zap` + libellé **« Tâches »**),
  dégradé lagune pour la boutique, navy pour l'entrepôt et le propriétaire, halo
  pulsé discret. En ouverture elle devient `X` + **« Fermer »** et pivote.
- **Découverte** : une bulle « Accès rapide aux tâches de votre espace »
  s'affiche une seule fois par navigateur (`localStorage: pp_powerup_hint_seen`),
  disparaît d'elle-même après 7 s, et se referme dès la première ouverture.
- **Panneau** : carte de `min(92vw, 21rem)` bornée à `min(62dvh, 26rem)` avec
  défilement interne (petits écrans et zoom texte), grille **3 × 2** de tuiles de
  78 px minimum (cible tactile confortable), en-tête « Tâches rapides » +
  nom de l'espace.
- **Disparition après sélection** : un tap sur une tuile navigue
  (`onNavigate(key)`) **puis referme immédiatement le panneau** — la tâche est
  choisie, le power-up ne masque plus l'écran et redevient une simple pastille.
  Le panneau se ferme aussi sur le fond, sur `Échap`, sur la croix, et
  automatiquement si le module actif change par un autre chemin (onglet, menu,
  recherche).

## 2. Tâches proposées par interface

Le catalogue est limité à **six tuiles** (grille 3 × 2) ; la première est
toujours le geste opérationnel le plus fréquent.

| Espace | Tâches (dans l'ordre) |
|---|---|
| **Boutique** (`SELLER`) | Nouvelle vente · Ma caisse · Réceptions · Stock boutique · Signaler un manque · Messagerie |
| **Entrepôt central** (`CENTRAL_MANAGER`) | Arrivage fournisseur · Point journalier · Transferts · Stock & lots · Alertes & demandes · Tableau central |
| **Propriétaire** (`OWNER`) | Vue générale · Tarifs & prix/kg · Approvisionnements · Stocks & anomalies · Caisses & ventes · Analyses & KPI |

Chaque tuile porte une **infobulle métier** (ex. « Encaisser des cartons entiers
au prix au kg ») reprise en `aria-label`. Les compteurs déjà calculés par la
coquille sont affichés en pastille ambre : réceptions en attente (boutique),
alertes actives et expéditions à préparer (central), messages non lus.

## 3. Accessibilité et robustesse

- Déclencheur : `aria-expanded`, `aria-haspopup="dialog"`, `aria-controls`.
- Panneau : `role="dialog"` + `aria-modal`, grille `role="menu"`, tuiles
  `role="menuitem"`, module courant marqué `aria-current="page"`.
- Focus déplacé sur la première tâche à l'ouverture, rendu au déclencheur à la
  fermeture ; défilement de la page gelé pendant l'ouverture.
- `print:hidden` : jamais sur un ticket ou un rapport imprimé.
- Aucune URL en dur : la navigation passe par `onNavigate` et `NAV_HREF`, donc
  les routes réelles (`/boutique/vente`, `/entrepot/arrivages`, …) restent la
  seule source de vérité.

## 4. Vérifications

- `tests/af-mobile-powerup.test.ts` (5 tests) : 5 à 6 tâches par espace, routes
  existantes dans `NAV_HREF`, aucun doublon, libellés ≤ 22 caractères,
  infobulles renseignées, aucun module d'un autre espace, première tâche =
  action de référence, accueil toujours accessible.
- `npm run lint` (TypeScript strict) et `npm run build` : OK ; le CSS généré
  contient bien `bottom: calc(58px + env(safe-area-inset-bottom) + .75rem)`.
