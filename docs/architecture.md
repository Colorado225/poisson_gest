# Architecture — PoissonneriePro CI

## Vue d'ensemble

PoissonneriePro CI implémente la logique métier complète décrite dans `MAJ.md` :

- **Frontend** : React 19 + TypeScript + Tailwind CSS v4 + Motion (`motion/react`) + Recharts + Lucide React.
- **Validation** : Zod (`src/lib/erp/services.ts`).
- **Couche métier & RBAC** : `src/lib/erp/permissions.ts` et `src/lib/erp/services.ts`.
- **Persistance actuelle** : `localStorage` (`poissonneriepro_ci_erp_v1`) avec clone transactionnel immuable (`structuredClone`), clés d'idempotence et journal d'audit. (Cloud SQL PostgreSQL a été refusé par l'utilisateur lors de la configuration initiale.)

## Organisation des dossiers

- `src/lib/erp/types.ts` — Modèle de données normalisé (aucune unité `CUT`, poids en grammes entiers, montants en FCFA entiers).
- `src/lib/erp/permissions.ts` — Matrice RBAC stricte (`OWNER`, `CENTRAL_MANAGER`, `SELLER`).
- `src/lib/erp/services.ts` — Services métier transactionnels (catalogue, prix, conditionnement, arrivages, point journalier, anomalies, réapprovisionnements, transferts, promotions à quota, ventes, caisse, charges, messagerie).
- `src/lib/erp/seed.ts` — Jeu de données de démonstration réaliste (Abidjan, Vridi, Cocody, Yopougon).
- `src/lib/erp/store.tsx` — Contexte React synchronisé avec `localStorage` et gestion du thème clair/sombre.
- `src/features/owner/` — Espace Propriétaire.
- `src/features/central/` — Espace Responsable d'entrepôt central.
- `src/features/seller/` — Espace Vendeur (POS mobile-first, caisse, réceptions, signalements).
- `src/features/shared/` — Messagerie interne et notifications automatiques.
