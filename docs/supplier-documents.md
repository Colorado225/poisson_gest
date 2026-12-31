# Phase 5 — Documents fournisseurs numérisés et PDF

Livré après la Phase 4 (`docs/supplier-receipts.md`). Matériaux :
audit §2.7 (absence d'infrastructure documentaire), §8.4 (table
`supplier_documents`, rattachement exclusif), risques R8/R9, décisions §9.

## Modèle (migrations additives)

- `0012_add_supplier_document_type.sql` (enum seul) : type
  `supplier_document_type` (`DELIVERY_NOTE`, `INVOICE`, `PAYMENT_PROOF`,
  `OTHER`). Les types facture/paiement existent dès maintenant bien que
  leurs tables arrivent en Phase 6.
- `0013_supplier_documents.sql` : table `supplier_documents` —
  métadonnées uniquement (nom, MIME, taille, SHA-256, bucket, clé
  d'objet, version chaînée, notes, téléversé par, annulation tracée).
  Contraintes contrôlées par PostgreSQL :
  - **rattachement exclusif** : exactement un de
    `supplier_receipt_id` / `invoice_id` / `payment_id` (les deux
    dernières sont des colonnes réservées sans FK jusqu'à la Phase 6) ;
    `supplier_id` est dénormalisé et contrôlé par le service ;
  - taille `1 … 15 000 000` octets, SHA-256 au format hexadécimal 64,
    version ≥ 1 ;
  - index unique partiel `(organisation, réception, type, version)` —
    une chaîne de versions sans doublon ni écrasement.

## Stockage binaire (spike R8 tranché)

Le navigateur **téléverse directement** le fichier dans le bucket privé
Supabase `supplier-documents` au moyen d'une URL signée à courte durée
générée côté serveur ; le serveur confirme ensuite l'envoi : il relit
l'objet, recalcule le SHA-256 et vérifie taille et signature de format
(`%PDF-`, JPEG, PNG) avant d'enregistrer les métadonnées. Toute
divergence supprime l'objet déposé et n'écrit aucune ligne. Un repli
relais serveur existe pour les petits fichiers et les environnements où
l'URL signée est indisponible. Choix motivé : les limites de corps de
requête de la plateforme (~4,5 Mo) rendent le relais insuffisant pour
des bordereaux numérisés jusqu'à 15 Mo.

Accès REST sans nouveau SDK (recommandation audit §9) :
`src/server/services/document-storage.ts` (stockage + implémentation REST
`fetch` avec clé service **serveur uniquement** + implémentation mémoire
pour tests/dev). URL du projet dérivée de `DATABASE_URL` si
`SUPABASE_URL` est absente. En production, l'absence de
`SUPABASE_SERVICE_ROLE_KEY` produit une erreur explicite — jamais un
repli silencieux. Le bucket doit exister et être privé :

```sql
INSERT INTO storage.buckets (id, name, public)
VALUES ('supplier-documents', 'supplier-documents', false)
ON CONFLICT (id) DO NOTHING;
```

Les téléchargements utilisent des URL signées de 5 minutes, émises après
contrôle de permission (propriétaire, responsable central du site
concerné). Un document annulé reste consultable par le propriétaire
seul, barré dans l'interface — la preuve n'est jamais détruite.

## Service et permissions

`supplier-document.service.ts` : `requestSupplierDocumentUpload`
(préparation + détection de doublon par empreinte),
`confirmSupplierDocument` (vérification des octets stockés),
`uploadSupplierDocumentBytes` (relais), `voidSupplierDocument`
(propriétaire, motif ≥ 3 caractères, idempotent),
`getSupplierDocumentDownloadUrl`. Permissions nouvelles :
`SUPPLIER_DOCUMENT_UPLOAD` et `SUPPLIER_DOCUMENT_READ` (OWNER + CENTRAL),
`SUPPLIER_DOCUMENT_VOID` (OWNER). Le vendeur n'a ni ces permissions ni
les documents dans son snapshot ; la clé de stockage n'y transite pas.

## Bon de réception PDF

`supplier-receipt-pdf.service.ts` (pdf-lib, polices standard WinAnsi avec
translittération des ligatures/espaces fines) génère le bon de réception
depuis les écritures figées : en-tête organisation, référence REC,
fournisseur, dates, statut et décision, lignes par format avec coûts,
totaux, documents rattachés et pieds de page paginés. Route :
`GET /api/supplier-receipts/[id]/pdf` (session + permission vérifiées
dans le service). Les tickets de vente et l'impression thermique
existants (`docs/printing-and-sharing.md`) restent inchangés.

## Interface

- Vue central « Réceptions fournisseurs » et onglet propriétaire
  « Réceptions » : bouton **Bon de réception (PDF)** et bloc
  « Documents rattachés » (liste versionnée, type, taille, auteur,
  téléchargement, annulation propriétaire avec motif, numérisation avec
  choix du type — l'empreinte est calculée dans le navigateur puis
  revérifiée serveur).

## Tests (suite `v`, 15 cas)

Upload relais vérifié et chaîne de versions ; idempotence par empreinte ;
rejets (empreinte fausse, MIME refusé, signature de format incohérente,
> 15 Mo, clé d'une autre organisation) ; flux signé + confirmation ;
refus vendeur sur toutes les portes ; isolation inter-organisations ;
annulation (motif, propriétaire seul, téléchargement central ensuite
refusé) ; génération PDF (en-tête, titre, pagination) et ses refus ;
snapshot vendeur vide / central complet sans clé de stockage ;
contrainte d'exclusivité du rattachement au niveau base.

Résultats : suite complète **175/175** (160 + 15), `tsc` et build verts.

## Hors périmètre

- Rattachement aux factures et paiements fournisseurs (Phase 6 : FK sur
  `invoice_id`/`payment_id`, types déjà créés).
- Signature électronique, OCR et extraction automatique des montants.
