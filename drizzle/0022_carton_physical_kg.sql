-- Refonte définitive CARTONS / KILOGRAMMES : carton physique traçable + prix au kg.
--
-- Principe : le produit commercialisé est toujours un carton ; chaque carton
-- physique possède son poids réel (grammes entiers) ; le prix de vente est
-- calculé au kilogramme (poids réel × prix/kg) ; la quantité vendue reste un
-- nombre entier de cartons. Les formats (product_packaging_variants) sont
-- conservés comme regroupement nominal : leur poids devient un défaut, jamais
-- une vérité physique. Migration additive et non destructive : aucun historique
-- (ventes, lots, mouvements) n'est réécrit.

-- ─── Statut du carton physique ───────────────────────────────────────────────
CREATE TYPE "public"."inventory_carton_status" AS ENUM('IN_STOCK', 'RESERVED', 'IN_TRANSIT', 'SOLD', 'RETURNED', 'DAMAGED');--> statement-breakpoint

-- ─── Tarif de vente au kilogramme, par produit, versionné ───────────────────
CREATE TABLE "product_kg_price_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "price_per_kg_fcfa" integer NOT NULL,
  "currency" text DEFAULT 'FCFA' NOT NULL,
  "reason" text DEFAULT '' NOT NULL,
  "effective_from" timestamp with time zone DEFAULT now() NOT NULL,
  "effective_to" timestamp with time zone,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "kg_price_positive" CHECK ("price_per_kg_fcfa" > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "kg_price_open_version_uq" ON "product_kg_price_versions" USING btree ("product_id") WHERE "product_kg_price_versions"."effective_to" IS NULL;--> statement-breakpoint
CREATE INDEX "kg_price_effective_idx" ON "product_kg_price_versions" USING btree ("product_id", "effective_from");--> statement-breakpoint
ALTER TABLE "product_kg_price_versions" ADD CONSTRAINT "product_kg_price_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_kg_price_versions" ADD CONSTRAINT "product_kg_price_versions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_kg_price_versions" ADD CONSTRAINT "product_kg_price_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE no action;--> statement-breakpoint

-- ─── Carton physique traçable ────────────────────────────────────────────────
CREATE TABLE "inventory_cartons" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "packaging_variant_id" uuid,
  "carton_reference" text NOT NULL,
  "supplier_receipt_id" uuid,
  "supplier_receipt_line_id" uuid,
  "inventory_lot_id" uuid,
  "net_weight_grams" integer NOT NULL,
  "current_site_id" uuid NOT NULL,
  "status" "public"."inventory_carton_status" DEFAULT 'IN_STOCK' NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "sold_at" timestamp with time zone,
  "sale_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "inventory_carton_weight_positive" CHECK ("net_weight_grams" > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_cartons_org_ref_uq" ON "inventory_cartons" USING btree ("organization_id", "carton_reference");--> statement-breakpoint
CREATE INDEX "inventory_cartons_site_product_idx" ON "inventory_cartons" USING btree ("current_site_id", "product_id", "status");--> statement-breakpoint
CREATE INDEX "inventory_cartons_lot_idx" ON "inventory_cartons" USING btree ("inventory_lot_id");--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_cartons_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_cartons_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_cartons_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_cartons_supplier_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("supplier_receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE SET NULL ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_cartons_inventory_lot_id_inventory_lots_id_fk" FOREIGN KEY ("inventory_lot_id") REFERENCES "public"."inventory_lots"("id") ON DELETE SET NULL ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_cartons_current_site_id_sites_id_fk" FOREIGN KEY ("current_site_id") REFERENCES "public"."sites"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_cartons_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE SET NULL ON UPDATE no action;--> statement-breakpoint

-- ─── Pesées individuelles déclarées sur une réception fournisseur ────────────
CREATE TABLE "supplier_receipt_cartons" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "receipt_id" uuid NOT NULL,
  "line_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "packaging_variant_id" uuid,
  "carton_reference" text NOT NULL,
  "net_weight_grams" integer NOT NULL,
  "unit_cost_fcfa" integer DEFAULT 0 NOT NULL,
  "inventory_carton_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "supplier_receipt_carton_weight_positive" CHECK ("net_weight_grams" > 0),
  CONSTRAINT "supplier_receipt_carton_cost_non_negative" CHECK ("unit_cost_fcfa" >= 0)
);--> statement-breakpoint
CREATE INDEX "supplier_receipt_cartons_receipt_idx" ON "supplier_receipt_cartons" USING btree ("receipt_id");--> statement-breakpoint
ALTER TABLE "supplier_receipt_cartons" ADD CONSTRAINT "supplier_receipt_cartons_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE CASCADE ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_cartons" ADD CONSTRAINT "supplier_receipt_cartons_line_id_supplier_receipt_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."supplier_receipt_lines"("id") ON DELETE CASCADE ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_cartons" ADD CONSTRAINT "supplier_receipt_cartons_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_cartons" ADD CONSTRAINT "supplier_receipt_cartons_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_cartons" ADD CONSTRAINT "supplier_receipt_cartons_inventory_carton_id_inventory_cartons_id_fk" FOREIGN KEY ("inventory_carton_id") REFERENCES "public"."inventory_cartons"("id") ON DELETE SET NULL ON UPDATE no action;--> statement-breakpoint

-- ─── Cartons physiques déplacés par un transfert ────────────────────────────
CREATE TABLE "stock_transfer_carton_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transfer_id" uuid NOT NULL,
  "inventory_carton_id" uuid NOT NULL,
  "carton_reference_snapshot" text NOT NULL,
  "net_weight_grams_snapshot" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "transfer_carton_weight_positive" CHECK ("net_weight_grams_snapshot" > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_carton_items_uq" ON "stock_transfer_carton_items" USING btree ("transfer_id", "inventory_carton_id");--> statement-breakpoint
ALTER TABLE "stock_transfer_carton_items" ADD CONSTRAINT "stock_transfer_carton_items_transfer_id_stock_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."stock_transfers"("id") ON DELETE CASCADE ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_carton_items" ADD CONSTRAINT "stock_transfer_carton_items_inventory_carton_id_inventory_cartons_id_fk" FOREIGN KEY ("inventory_carton_id") REFERENCES "public"."inventory_cartons"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint

-- ─── Lignes de vente : instantanés pondéraux et tarifaires au kg ────────────
ALTER TABLE "sale_lines" ADD COLUMN "price_per_kg_fcfa_snapshot" integer;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "total_weight_grams_snapshot" integer;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "kg_price_version_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_kg_price_version_id_product_kg_price_versions_id_fk" FOREIGN KEY ("kg_price_version_id") REFERENCES "public"."product_kg_price_versions"("id") ON DELETE SET NULL ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_line_weight_non_negative" CHECK ("total_weight_grams_snapshot" IS NULL OR "total_weight_grams_snapshot" >= 0);--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_line_kg_price_positive" CHECK ("price_per_kg_fcfa_snapshot" IS NULL OR "price_per_kg_fcfa_snapshot" > 0);--> statement-breakpoint

-- ─── Allocations carton → ligne de vente (traçabilité) ──────────────────────
CREATE TABLE "sale_carton_allocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "sale_line_id" uuid NOT NULL,
  "inventory_carton_id" uuid NOT NULL,
  "carton_reference_snapshot" text NOT NULL,
  "net_weight_grams_snapshot" integer NOT NULL,
  "price_per_kg_fcfa_snapshot" integer,
  "line_price_fcfa" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "sale_carton_weight_positive" CHECK ("net_weight_grams_snapshot" > 0),
  CONSTRAINT "sale_carton_price_non_negative" CHECK ("line_price_fcfa" >= 0)
);--> statement-breakpoint
CREATE INDEX "sale_carton_allocations_line_idx" ON "sale_carton_allocations" USING btree ("sale_line_id");--> statement-breakpoint
ALTER TABLE "sale_carton_allocations" ADD CONSTRAINT "sale_carton_allocations_sale_line_id_sale_lines_id_fk" FOREIGN KEY ("sale_line_id") REFERENCES "public"."sale_lines"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_carton_allocations" ADD CONSTRAINT "sale_carton_allocations_inventory_carton_id_inventory_cartons_id_fk" FOREIGN KEY ("inventory_carton_id") REFERENCES "public"."inventory_cartons"("id") ON DELETE RESTRICT ON UPDATE no action;--> statement-breakpoint

-- ─── Soldes : poids disponibles / réservés / en transit ─────────────────────
ALTER TABLE "stock_balances" ADD COLUMN "available_weight_grams" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_balances" ADD COLUMN "reserved_weight_grams" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_balances" ADD COLUMN "in_transit_weight_grams" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_weight_non_negative" CHECK ("available_weight_grams" >= 0 AND "reserved_weight_grams" >= 0 AND "in_transit_weight_grams" >= 0);--> statement-breakpoint

-- ─── Lots : poids total (somme des cartons physiques) ───────────────────────
ALTER TABLE "inventory_lots" ADD COLUMN "total_weight_grams" integer;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "lot_weight_non_negative" CHECK ("total_weight_grams" IS NULL OR "total_weight_grams" >= 0);--> statement-breakpoint

-- ─── Backfill contrôlé (P11) ────────────────────────────────────────────────
-- Tarif kg dérivé uniquement si TOUS les formats actifs d'un produit impliquent
-- le même prix/kg arrondi (aucune invention, aucun historique réécrit).
INSERT INTO "product_kg_price_versions" ("organization_id", "product_id", "price_per_kg_fcfa", "reason", "effective_from")
SELECT v."organization_id", v."product_id",
       ROUND(AVG(p."price_amount" * 1000.0 / v."net_weight_grams"))::integer,
       'Migration 0022 : tarif kg dérivé des prix par carton existants (formats cohérents).', NOW()
FROM "product_packaging_variants" v
JOIN "product_packaging_price_versions" p ON p."packaging_variant_id" = v."id" AND p."effective_to" IS NULL
WHERE v."is_active" = true
GROUP BY v."organization_id", v."product_id"
HAVING MIN(ROUND(p."price_amount" * 1000.0 / v."net_weight_grams")) = MAX(ROUND(p."price_amount" * 1000.0 / v."net_weight_grams"))
   AND MIN(ROUND(p."price_amount" * 1000.0 / v."net_weight_grams")) > 0;--> statement-breakpoint

-- Cartons physiques créés depuis les lots existants (poids nominal du format,
-- ou poids moyen du lot si renseigné). Un carton par unité disponible.
INSERT INTO "inventory_cartons" ("organization_id", "product_id", "packaging_variant_id", "carton_reference", "inventory_lot_id", "net_weight_grams", "current_site_id", "status", "received_at")
SELECT l."organization_id", l."product_id", l."packaging_variant_id",
       'CRT-' || l."lot_code" || '-' || g.n,
       l."id",
       CASE WHEN l."total_weight_grams" IS NOT NULL AND l."received_qty" > 0
            THEN GREATEST(1, ROUND(l."total_weight_grams"::numeric / l."received_qty")::integer)
            ELSE COALESCE(v."net_weight_grams", 10000) END,
       l."site_id", 'IN_STOCK', l."received_at"
FROM "inventory_lots" l
LEFT JOIN "product_packaging_variants" v ON v."id" = l."packaging_variant_id"
CROSS JOIN LATERAL generate_series(1, l."available_qty") AS g(n)
WHERE l."available_qty" > 0 AND l."unit" = 'CARTON';--> statement-breakpoint

-- Poids des soldes carton initialisés depuis les cartons physiques créés.
UPDATE "stock_balances" b
SET "available_weight_grams" = COALESCE((
  SELECT SUM(c."net_weight_grams")::integer FROM "inventory_cartons" c
  WHERE c."current_site_id" = b."site_id" AND c."product_id" = b."product_id"
    AND c."status" = 'IN_STOCK'
    AND ((b."packaging_variant_id" IS NULL AND c."packaging_variant_id" IS NULL)
         OR c."packaging_variant_id" = b."packaging_variant_id")
), 0)
WHERE b."packaging_variant_id" IS NOT NULL;--> statement-breakpoint

-- Poids des lots carton initialisés depuis leurs cartons physiques.
UPDATE "inventory_lots" l
SET "total_weight_grams" = (
  SELECT SUM(c."net_weight_grams")::integer FROM "inventory_cartons" c
  WHERE c."inventory_lot_id" = l."id" AND c."status" IN ('IN_STOCK', 'IN_TRANSIT', 'RESERVED')
)
WHERE l."unit" = 'CARTON';
