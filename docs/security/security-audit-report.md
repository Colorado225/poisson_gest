# Rapport d’audit de sécurité — cloisonnement multi-établissements

**Date** : 30 décembre 2026
**Branche** : `arena/cb7eed63-poisson-gest`
**Base** : `main` @ `3b6f088`
**Périmètre** : rôles `OWNER`, `CENTRAL_MANAGER`, `SELLER` (boutiques A et B), messagerie, snapshot ERP, sessions, garde-fous de pages.

> Ce rapport couvre la **première tranche** du chantier de sécurisation. Chaque
> constat est classé « corrigé dans cette PR », « corrigé ailleurs » ou
> « résiduel » avec la raison exacte — aucun résultat n’est extrapolé.

---

## 1. Méthode

1. Lecture du code réel : `src/server/auth/{session,guards}.ts`,
   `src/server/policies/permissions.ts`, `src/server/dal/snapshot.ts`,
   `src/server/services/messaging.service.ts`, `notification.service.ts`.
2. Vérification des requêtes SQL rôle par rôle (site, organisation,
   appartenance) — pas des écrans.
3. Écriture de tests de non-régression qui inspectent la **charge utile
   complète** (JSON du snapshot, retours de service, contenu de la base).
4. Correction côté serveur uniquement : aucune confiance accordée au client.

---

## 2. Constats et état

| # | Sévérité | Constat | État |
|---|----------|---------|------|
| 5.1a | **CRITIQUE** | `listMessagesForActor()` retournait **toutes** les conversations `ALL` et `DIRECT` de l’organisation (`OR scope IN ('ALL','DIRECT')`) : n’importe quel vendeur lisait les fils privés des autres. | **Corrigé** — visibilité limitée aux conversations dont l’acteur est membre (`conversation_members`) ou aux messages qu’il a lui-même émis. |
| 5.1b | **CRITIQUE** | `markMessageRead()` **créait** une adhésion (`insert conversation_members`) pour tout acteur connaissant un `messageId` : escalade de privilège permanente. | **Corrigé** — adhésion obligatoire vérifiée en base ; refus journalisé, message renvoyé indistinct (« Message introuvable. »), aucune écriture. |
| 5.2 | **CRITIQUE** | `findOrCreateConversation()` identifiait un fil direct par `(scope, siteId, titre)` : tous les binômes d’un même établissement (et tous les fils avec le propriétaire, `siteId = null`) partageaient la même conversation. | **Corrigé** — colonne `conversations.direct_key` (participants triés) + index unique partiel ; création et adhésions dans une transaction (`onConflictDoNothing` + relecture). |
| 5.2b | **HAUTE** | Canaux d’envoi non bornés par rôle : un vendeur pouvait publier une annonce générale (`ALL`), écrire dans le groupe d’une autre boutique ou contacter un autre vendeur en direct. | **Corrigé** — `ALL` réservé au propriétaire ; `SHOP_x` limité au vendeur de cette boutique (propriétaire et central autorisés) ; un vendeur n’écrit en direct qu’au propriétaire ou au central. |
| 5.3a | **CRITIQUE** | Le snapshot vendeur contenait `unitCostFcfa` (lots, allocations de vente, allocations de transfert), `cogsFcfa` et `totalCogsFcfa` : marges et coûts d’achat exposés dans le JSON. | **Corrigé** — champs absents du DTO (pas mis à zéro) pour tout rôle non propriétaire ; types rendus optionnels pour rendre la fuite impossible à réintroduire sans erreur de compilation. |
| 5.3b | **HAUTE** | Le snapshot central contenait les coûts des lots, des lignes de réception et des allocations de transfert, ainsi que les promotions. | **Corrigé** — coûts omis, promotions et historique de prix réservés au propriétaire (seule la version en vigueur est exposée aux autres rôles). |
| 5.4 | **HAUTE** | Le vendeur recevait l’entrepôt central via l’exception `site.type === 'CENTRAL_WAREHOUSE'` ; il voyait 2 établissements au lieu d’un. | **Corrigé** — filtre SQL `sites.id = actor.siteId` ; suppression de l’exception d’affichage. |
| 5.5 | **HAUTE** | Annuaire complet des utilisateurs (dont e-mails) exposé à tous les rôles. | **Corrigé** — vendeur : propres collaborateurs + propriétaire + central, sans e-mail ; central : annuaire minimal sans e-mail ; e-mails réservés au propriétaire. |
| 5.6 | **HAUTE** | Les seuils de stock de toutes les boutiques étaient envoyés au vendeur. | **Corrigé** — filtre SQL sur `product_stock_thresholds.site_id`. |
| 5.7 | **HAUTE** | Historique complet des prix et conditionnements exposé aux vendeurs et au central. | **Corrigé** — historique (`effective_to` non nul) réservé au propriétaire ; version courante seule sinon. |
| 5.8 | **HAUTE** | Promotions filtrées en JavaScript après chargement de **toutes** les promotions de l’organisation ; cibles d’autres boutiques visibles. | **Corrigé** — filtrage SQL (`exists` sur `promotion_targets`), quotas de la boutique uniquement, `targetSiteIds` réduits au périmètre, promotions invisibles pour le central. |
| 5.9 | **MOYENNE** | Mouvements de stock : le vendeur voit les mouvements où son site est source **ou** destination (comportement attendu pour la réception) — à confirmer métier. | **Inchangé, documenté** — aucune donnée inter-boutique n’est exposée ; le libellé de l’entrepôt reste nécessaire au suivi de réception. |
| 5.11a | **HAUTE** | Aucune validation d’affectation : une session dont le rôle ne correspond pas au type de site (vendeur rattaché à l’entrepôt, central hors entrepôt, propriétaire rattaché à un site) restait utilisable. | **Corrigé** — `assertValidActor()` appliqué à la résolution de session, à `requireActor()`, aux garde-fous de page et aux services ; la session est invalidée et l’événement journalisé. |
| 5.11b | **HAUTE** | Le site joint à la session n’était pas vérifié comme appartenant à la même organisation. | **Corrigé** — jointure `sites.organization_id = users.organization_id` : une affectation inter-organisations rend la session nulle. |
| — | **MOYENNE** | Aucun journal des refus : impossible pour le propriétaire de détecter une tentative inter-site. | **Ajouté** — `security-log.service.ts` écrit des événements `SECURITY_*` dans `audit_logs` (acteur, rôle, ressource, motif, site tenté) sans secret ni contenu de message. |

---

## 3. Décisions de sécurité explicites

1. **Annonce générale réservée au propriétaire.** Un vendeur écrit à l’entrepôt,
   à son groupe de boutique, ou au propriétaire en direct. Le test existant
   `A6` (dont l’objet était « un message n’autorise aucune opération
   commerciale ») a été adapté au canal `CENTRAL` : son intention est conservée,
   aucun test n’a été supprimé ni désactivé.
2. **Le propriétaire ne lit pas les conversations privées dont il n’est pas
   membre.** La supervision s’exerce sur les canaux collectifs (annonces,
   entrepôt, boutiques) et sur le journal d’audit ; une lecture forcée des fils
   privés serait une atteinte disproportionnée et n’est pas exposée.
3. **Le responsable central saisit le coût d’achat au port** (opération de
   réception) **mais ne relit jamais l’historique des coûts** : le DTO ne
   contient ni `unitCostFcfa` de lot, ni coût de ligne, ni coût d’allocation.
   Cette exception de *saisie* est documentée ; la lecture reste propriétaire.
4. **Refus indistincts.** Une ressource inexistante et une ressource d’autrui
   produisent la même réponse (« Message introuvable. »), sans indice
   d’existence.

---

## 4. Preuves d’exécution (local, 30/12/2026)

| Commande | Résultat |
|----------|----------|
| `npx tsc --noEmit` | **0 erreur** |
| `npx vitest run` | **17 fichiers, 105 tests, 0 échec** (dont 21 nouveaux tests de sécurité) |
| `npx vitest run tests/security/messaging-isolation.test.ts` | 9/9 |
| `npx vitest run tests/security/snapshot-privacy.test.ts` | 12/12 |

Nouveaux tests :

- `tests/security/messaging-isolation.test.ts` — séparation des fils directs,
  non-lecture inter-vendeurs (même boutique incluse), refus de marquage sans
  adhésion, isolation inter-organisations, canaux interdits.
- `tests/security/snapshot-privacy.test.ts` — absence des clés de coût dans le
  JSON vendeur et central, périmètre d’établissements, seuils, promotions,
  annuaire, historique de prix, complétude du snapshot propriétaire.

Helpers ajoutés : `createActor()` (second vendeur d’une même boutique) et
`createSecondOrganization()` (organisation concurrente de test).

---

## 5. Résiduel — tranches suivantes

| Sujet | État | Raison |
|-------|------|--------|
| `transfer.service.ts` : expédition uniquement depuis l’entrepôt, destination non modifiable | **à vérifier/corriger** | Audit de service non terminé dans cette tranche. |
| `user.service.ts` : révocation de session après changement d’affectation | **à vérifier** | Non couvert ici ; le schéma `sessionVersion` existe déjà. |
| Tickets : partage signé, 404 indistincte, exports paginés | **existant, à re-tester** | Comportement présent ; tests dédiés à ajouter. |
| RLS PostgreSQL | **non activée** | Le cloisonnement repose sur la couche applicative ; l’activation RLS (rôle `app_user` + policies par `organization_id`) n’est pas fiable sur PGlite/Neon sans migration dédiée. Aucune prétention d’activation. |
| Tests e2e | **non exécutés localement** | Navigateur Playwright non installable dans cet environnement ; les specs e2e restent exécutées en CI. |
| Protection de la branche `main` | **non appliquée** | Le jeton GitHub n’a pas les droits d’administration (`403` sur `actions/permissions`). |
| Audit exhaustif des 18 services (analytics, export, caisses, tickets) | **partiel** | Couvert par les garde-fous transverses ; revue service par service à poursuivre. |

---

## 6. Fichiers touchés dans cette PR

**Ajoutés**
- `src/server/policies/access.ts` — `assertValidActor`, `assertOrganizationAccess`,
  `assertSiteType`, `assertCanReadResource`, `assertCanWriteResource`,
  `assertConversationMember`, `directConversationKey`, `AccessDeniedError`.
- `src/server/security/security-log.service.ts` — journal de sécurité.
- `drizzle/0003_conversation_direct_key.sql` + entrée `_journal.json`.
- `tests/security/messaging-isolation.test.ts`,
  `tests/security/snapshot-privacy.test.ts`.
- `docs/security/security-audit-report.md` (ce document).

**Modifiés**
- `src/server/auth/session.ts` (validation d’affectation, jointure de site),
  `src/server/auth/guards.ts` (garde-fou durci + journalisation).
- `src/server/services/messaging.service.ts` (réécriture des règles de canaux,
  visibilité, marquage, clé directe transactionnelle).
- `src/server/dal/snapshot.ts` (périmètre SQL, omission des coûts, filtre des
  promotions/seuils/annuaire/historique).
- `src/server/db/schema/messaging.ts` (`direct_key` + index unique partiel).
- `src/lib/erp/types.ts` (coûts et e-mail rendus optionnels = absence réelle du DTO).
- `src/features/owner/{OwnerDashboard,OwnerFinanceAndAdmin}.tsx` (`?? 0` sur les
  champs désormais optionnels — écrans propriétaire uniquement).
- `tests/helpers/context.ts` (fabriques d’acteurs et d’organisations),
  `tests/a-business-rules.test.ts` (canal autorisé, intention conservée).

---

## 7. Déploiement

1. `npm ci`
2. Appliquer la migration : `npm run db:migrate` (colonne `direct_key` +
   index unique partiel ; aucune donnée existante modifiée).
3. `npm run lint` puis `npm test`.
4. `npm run build` et redémarrage de l’application.
5. Vérification post-déploiement : un vendeur ne voit que sa boutique dans
   `/boutique`, le fil privé d’un autre vendeur reste invisible, et le journal
   de supervision affiche les événements `SECURITY_*` en cas de tentative.
