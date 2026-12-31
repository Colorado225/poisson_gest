ALTER TABLE "sale_lines" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "packaging_sku_snapshot" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "packaging_label_snapshot" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "net_weight_grams_snapshot" integer;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "packaging_price_version_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_packaging_price_version_id_product_packaging_price_versions_id_fk" FOREIGN KEY ("packaging_price_version_id") REFERENCES "public"."product_packaging_price_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_line_carton_consistency" CHECK ("sale_lines"."packaging_variant_id" IS NULL OR ("sale_lines"."unit" = 'CARTON' AND "sale_lines"."packaging_sku_snapshot" <> ''));