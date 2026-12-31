ALTER TABLE "sites" ADD COLUMN "carton_sales_activated_at" timestamp with time zone;
--> statement-breakpoint
-- Phase 8 : l'activation POS carton devient par boutique. Si l'organisation
-- avait été activée globalement (Phase 3, carton_sales_activated_at sur
-- organizations), on reporte la date sur chaque boutique existante pour
-- préserver exactement le comportement antérieur. En production cette
-- colonne organisation est NULL : backfill sans effet. L'entrepôt central
-- n'est jamais activé (pas de caisse commerciale).
UPDATE "sites" AS s
SET "carton_sales_activated_at" = o."carton_sales_activated_at"
FROM "organizations" AS o
WHERE o."id" = s."organization_id"
  AND o."carton_sales_activated_at" IS NOT NULL
  AND s."type" = 'SHOP'
  AND s."carton_sales_activated_at" IS NULL;