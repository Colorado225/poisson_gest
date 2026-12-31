# Phase 8 — Bascule POS carton boutique par boutique et durcissement

Livré après la Phase 7 (`docs/supplier-costing.md`), complété par une suite
le 2026-12-31 (charges CUSTOM généralisées, messagerie CENTRAL, seed démo
carton — voir « Dette résolue »). Matériaux :
audit §4 (composants obsolètes), §7 (plan de retour arrière),
§9.5 (seed démo), §12 (hypothèses E2E).

## Activation par boutique

`sites.carton_sales_activated_at` (migration `0018`, additive) remplace
le commutateur global Phase 3 (`organizations.carton_sales_activated_at`,
conservé dormant pour l'historique). Le backfill de `0018` reporte
l'éventuelle date organisation sur chaque boutique existante : en
production la colonne organisation est NULL, donc sans effet.

Service `setSiteCartonSalesActivation` (propriétaire seul,
permission `CARTON_SALES_ACTIVATE`) :

- boutiques uniquement (l'entrepôt central, sans caisse, est refusé) ;
- boutique inactive : activation refusée ;
- **idempotent** (réactiver conserve la date d'origine) ;
- chaque changement est **audité** (`SITE_CARTON_SALES_ACTIVATED` /
  `SITE_CARTON_SALES_DEACTIVATED`, motif libre optionnel).

Effets immédiats sur la boutique activée, et elle seule :

- le vendeur voit le **POS carton** (plus le panneau de pesée) ;
- `createCartonSale` y est autorisé (refusé ailleurs, message explicite) ;
- toute **nouvelle** vente legacy `PIECE`/`KG` y est refusée
  (`createSale`) — l'historique reste consultable partout ;
- l'**ouverture de stock** y est fermée (les réceptions fournisseurs
  prennent le relais) ; elle reste possible sur les boutiques non
  activées et à l'entrepôt central, pour préparer les bascules suivantes.

Les gates serveur lisent la ligne `sites` de la vente — jamais
l'organisation — donc le déploiement progressif est sûr : activer la
boutique A ne change rien pour la boutique B.

## État production vérifié le 2026-12-31

Audit lecture seule de la base de production (projet Supabase
`Gestion_stock`) et des variables Vercel :

- **1 organisation, 1 compte utilisateur** (le propriétaire) ;
- **0 établissement** (ni central ni boutique), 0 produit,
  0 variante carton, 0 prix ouvert, 0 fournisseur, 0 vente ;
- l'application en ligne répond normalement (`/connexion`) ;
- variables Vercel inchangées (8) : `SUPABASE_SERVICE_ROLE_KEY`
  **toujours absente**, `NODE_TLS_REJECT_UNAUTHORIZED=0` toujours
  présent, `AUTH_SECRET` toujours signalé `readable-secret`.

La production est donc une coquille prête à paramétrer : la bascule
carton suppose d'abord, dans l'UI propriétaire, la création de
l'entrepôt central et de la ou les boutiques (Établissements), puis
produits, formats cartons et prix, puis la dotation de stock — la
checklist ci-dessous s'applique ensuite, boutique par boutique.
Aucune donnée ne doit être insérée directement en base : tout passe
par les écrans et services existants (stock créé à la validation
propriétaire uniquement).

## Checklist de bascule d'une boutique

À faire **avant** d'activer, dans l'UI propriétaire :

1. Formats cartons créés et actifs (`product_packaging_variants`),
   prix carton publiés (version ouverte par format) ;
2. Stock disponible **dans la boutique** : ouverture de stock
   (si première dotation) puis/ou transferts central → boutique reçus,
   adossés à des lots réels ;
3. Compte vendeur rattaché à la boutique, caisse ouvrable ;
4. (Optionnel) seuils de réapprovisionnement par variante.

Puis : carte de la boutique (Établissements) → « Activer les ventes
cartons sur cette boutique ». Vérification immédiate : une vente
carton test au POS (ticket, caisse, stock décrémenté), et confirmer
que l'autre boutique vend toujours en legacy si elle n'est pas basculée.

## Retour arrière

Désactivation = lever de retour arrière documenté par l'audit (§7) :
carte de la boutique → « Désactiver (retour arrière) » (confirmation
en deux temps dans l'UI, action auditée). La boutique rouvre les
ventes legacy et referme le POS carton ; les ventes cartons déjà
enregistrées restent valides et consultables, jamais converties.
En cas d'incident sur une boutique, désactiver **cette** boutique
uniquement — les autres ne sont pas impactées.

## Durcissement livré avec la Phase 8

- **En-têtes de sécurité + CSP complète avec nonce** (chantier livré
  le 2026-12-31, après la Phase 8) : `next.config.ts` pose sur toutes
  les routes `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`,
  `Permissions-Policy` (caméra/micro/géolocalisation désactivées —
  aucun usage dans l'app), HSTS, plus `frame-ancestors 'none'` /
  `base-uri 'self'` / `form-action 'self'` en défense en profondeur
  (toute autre directive y casserait le nonce par intersection des
  politiques — ne pas y ajouter `default-src`/`script-src`). La
  politique complète est posée par `src/middleware.ts` : nonce
  aléatoire par requête (relu par le rendu App Router pour annoter
  les `<script>` de Next.js), `script-src 'self' 'nonce-…' 'strict-dynamic'`
  (`'unsafe-eval'` en dev uniquement), `default-src 'self'`,
  `object-src`/`frame-src 'none'`, `upgrade-insecure-requests` en
  production, et exceptions ciblées : polices Google Fonts
  (style/font) et `https://*.supabase.co` (téléversements signés du
  navigateur, Phase 5 ; les aperçus documents passent par
  `window.open`, navigation non concernée). Le middleware exclut
  l'API, les bundles et les fichiers publics — ces routes gardent la
  CSP de base de `next.config.ts`. La page 404 est rendue
  dynamiquement (`src/app/not-found.tsx`, `force-dynamic`) pour
  recevoir le nonce, un prérendu statique étant bloqué par
  `strict-dynamic`. **Vérifié sur build de production local** :
  `/connexion` 14/14 scripts annotés du nonce de l'en-tête, 404
  personnalisée 9/9, nonce différent à chaque requête, redirections
  des routes protégées couvertes.
- **Rate limiting de connexion** : déjà en place avant la Phase 8
  (buckets DB `rate_limit_hits` dans `auth.service.ts`) — vérifié.
- **R10 (codes `SHOP_A`/`SHOP_B` en dur)** :
  - dashboard propriétaire : comparatifs calculés sur les boutiques
    réelles (triées par nom), libellés dynamiques ;
  - messagerie : le scope de conversation devient du **texte libre**
    (migration `0019`, enum `conversation_scope` supprimé) ; une
    boutique ciblée est résolue par son code fonctionnel réel
    (`SHOP`, organisation de l'acteur) — toute boutique créée reçoit
    des messages, pas seulement les codes historiques. Les anciennes
    conversations (`ALL`, `CENTRAL`, `SHOP_A`, `SHOP_B`, `DIRECT`)
    restent valides telles quelles.

## Dette résolue après la Phase 8 (suite du 2026-12-31)

- **Charges communes « personnalisée » généralisées** : la ventilation
  CUSTOM prend désormais une carte de pourcentages par boutique SHOP
  (`customPercents`, somme obligatoirement 100, arrondi exact ajusté sur
  les plus grosses parts — la somme ventilée égale toujours le montant).
  L'UI présente un champ par boutique réelle. Les templates récurrents
  CUSTOM règlent en partage égal explicite. Suite `ab` (AB1–AB6).
- **Messagerie, scope CENTRAL resserré** : les membres d'une conversation
  « Entrepôt central » sont les utilisateurs rattachés au site central,
  le propriétaire et l'expéditeur. Les anciennes conversations CENTRAL
  (site_id NULL) restent lisibles par leurs membres historiques ;
  les nouveaux envois ouvrent un fil rattaché au site central (AB7).
- **Seed démo carton livré** (audit §9.5) : variantes + prix ouverts +
  stocks initiaux (lots/soldes/mouvements) après le legacy, **sans**
  activer de boutique — la démo POS reste en legacy tant que le
  propriétaire n'active pas, et les suites historiques ne sont pas
  affectées (le helper de test `stockOf` lit le solde legacy, variante
  NULL). Pour démo carton : activer la boutique dans l'UI (AB8).

## Dette restante assumée

- **E2E Playwright** : specs auditées compatibles (smoke tests,
  seed non activée = flux legacy toujours valide). Exécution
  impossible dans le sandbox de dev (téléchargement du navigateur
  hors allowlist réseau) ; à lancer en local :
  `npx playwright install chromium && npm run e2e`.

## Actions opérationnelles restantes (utilisateur)

1. **`SUPABASE_SERVICE_ROLE_KEY` absente de Vercel** (vérifié à chaque
   phase) : les uploads de documents fournisseurs en production
   restent inactifs tant qu'elle n'est pas posée
   (`vercel env add SUPABASE_SERVICE_ROLE_KEY production` avec la
   valeur complète de la clé `poissonnerie_server_documents`, puis
   redéploiement). Le PDF et tout le reste fonctionnent sans elle.
2. **`AUTH_SECRET` signalé `readable-secret`** par Vercel : envisager
   une rotation (valeur régénérable côté tableau de bord Vercel).
3. **`NODE_TLS_REJECT_UNAUTHORIZED=0`** présent en production :
   désactive la vérification TLS des connexions sortantes. À retirer
   après vérification que la connexion BDD fonctionne sans (risque :
   rupture de connectivité si un certificat intermédiaire l'exigeait) —
   ne pas retirer à l'aveugle.

## Invariants vérifiés (suite `aa` 6 cas)

- activation : propriétaire seul, boutiques uniquement, site d'une
  autre organisation refusé, idempotence, audit écrit (AA1) ;
- indépendance : cartons refusés sur boutique non activée et acceptés
  sur boutique activée ; legacy refusé sur boutique activée et accepté
  ailleurs (AA2) ;
- désactivation : rollback complet puis réactivation (AA3) ;
- ouverture de stock par boutique (AA4) ;
- snapshot : flag par boutique, filtrage vendeur inchangé (AA5) ;
- messagerie : boutique au code réel joignable, scope inconnu refusé (AA6).

Suites `s`/`t`/`z` adaptées aux fixtures par boutique ; suite
complète 213/213 à la livraison Phase 8, puis **221/221** après la suite
`ab` (charges CUSTOM multi-boutiques, messagerie CENTRAL, seed démo
carton), build vert.
