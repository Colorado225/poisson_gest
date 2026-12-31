# Rapport final — Migration cartons & fournisseurs (Phases 0–8)

État de production au 2026-12-31 (déploiement `main` post-Phase 8).
Document prévu par l'audit §11 ; le guide opérationnel de bascule est
dans `docs/carton-cutover.md`.

## Parcours livré

| Phase | Livrable | Production |
|---|---|---|
| 0 | Audit cartons/fournisseurs, baseline 110/110 | — |
| 1 | Catalogue cartons (variantes) & prix par format | migrations `0004`–`0006` |
| 2 | Stock/logistique cartons (lots, mouvements, transferts par variante), ouverture de stock | `0007`–`0008` |
| 3 | POS carton + `createCartonSale` (prix serveur, COGS figé), bascule globale initiale | `0009`, PR #12 |
| 4 | Fournisseurs & réceptions (stock uniquement à la validation propriétaire) | `0010`–`0011`, PR #13 |
| 5 | Documents fournisseurs (Storage privé, upload signé, PDF bordereaux) | `0012`–`0013`, PR #14 |
| 6 | Factures, paiements ventilés, journal fournisseur immuable | `0014`–`0015`, PR #15 |
| 7 | Costing : frais capitalisés/expenses, coût complet, valorisation, marges cartons | `0016`–`0017`, PR #16 |
| 8 | **Bascule par boutique** (`sites.carton_sales_activated_at`), headers sécu, R10 messagerie/dashboard | `0018`–`0019`, cette PR |

Suite de tests : **221/221** (baseline 110 + suites `q`→`ab` des
phases cartons/fournisseurs + dette Phase 8 résolue) ; `tsc` et `next build` verts à chaque phase.

## Invariants de production (tous vérifiés par tests)

- Le stock entrant n'est créé **que** par validation propriétaire
  (réception fournisseur) ou ouverture de stock avant bascule.
- Aucun circuit concurrent : l'arrivage legacy (`supplier_arrivals`, ex-`port_receipts`) est
  lecture seule ; les ventes legacy `PIECE`/`KG` sont fermées sur
  toute boutique activée, rouvertes par désactivation (rollback).
- COGS figé à la vente (`sale_allocations.unit_cost`) — la
  capitalisation des frais ne réécrit jamais l'historique.
- Journal fournisseur append-only (trigger d'immutabilité), documents
  vérifiés (taille, type, SHA-256) et rattachés à exactement un
  parent, analytique coûts **propriétaire seul**.
- Vendeurs et responsable central : aucun accès aux finances
  fournisseurs, aux documents, aux coûts ni aux marges (snapshot
  filtré serveur, tests dédiés à chaque phase).

## État des données de production

Aucune boutique activée à ce jour (`carton_sales_activated_at` NULL
partout côté organisation comme côté sites, vérifié) : la bascule se
fait boutique par boutique au rythme du propriétaire, selon la
checklist de `docs/carton-cutover.md`. Le code de bascule, le POS
carton et toute la chaîne fournisseurs/coûts sont en production et
inertes tant qu'aucune activation n'est prononcée.

## Reste ouvert (actions utilisateur, non bloquantes pour la bascule)

1. Poser `SUPABASE_SERVICE_ROLE_KEY` dans Vercel pour activer les
   uploads de documents en production (clé créée, jamais présente
   dans l'inventaire Vercel malgré plusieurs vérifications).
2. Rotation recommandée de `AUTH_SECRET` (signalé `readable-secret`).
3. Retrait de `NODE_TLS_REJECT_UNAUTHORIZED=0` après vérification de
   connectivité BDD.
4. Exécution Playwright E2E en local (`npx playwright install
   chromium && npm run e2e`) — specs auditées, infra bloquée dans le
   sandbox de développement.

## Dette technique connue

- Colonne `organizations.carton_sales_activated_at` dormante
  (historique Phase 3, plus lue par les gates).

Résolu en suite de Phase 8 (2026-12-31, suite `ab`) : ventilation de
charges personnalisée généralisée à N boutiques, membres messagerie
« central » resserrés sur l'équipe centrale, seed de démonstration
carton (variantes/prix/stocks, sans activation).
