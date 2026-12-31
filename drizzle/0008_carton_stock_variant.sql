DROP INDEX "thresholds_product_site_uq";--> statement-breakpoint
DROP INDEX "replenishment_alerts_active_uq";--> statement-breakpoint
DROP INDEX "stock_balances_site_product_uq";--> statement-breakpoint
DROP INDEX "stock_count_lines_uq";--> statement-breakpoint
ALTER TABLE "product_stock_thresholds" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "replenishment_alerts" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_anomalies" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_balances" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "replenishment_requests" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_transfer_discrepancies" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD COLUMN "packaging_variant_id" uuid;--> statement-breakpoint
ALTER TABLE "product_stock_thresholds" ADD CONSTRAINT "product_stock_thresholds_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replenishment_alerts" ADD CONSTRAINT "replenishment_alerts_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_anomalies" ADD CONSTRAINT "stock_anomalies_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replenishment_requests" ADD CONSTRAINT "replenishment_requests_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_discrepancies" ADD CONSTRAINT "stock_transfer_discrepancies_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "thresholds_legacy_uq" ON "product_stock_thresholds" USING btree ("product_id","site_id") WHERE "product_stock_thresholds"."packaging_variant_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "thresholds_carton_uq" ON "product_stock_thresholds" USING btree ("product_id","site_id","packaging_variant_id") WHERE "product_stock_thresholds"."packaging_variant_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "inventory_lots_variant_idx" ON "inventory_lots" USING btree ("product_id","site_id","packaging_variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "replenishment_alerts_active_legacy_uq" ON "replenishment_alerts" USING btree ("site_id","product_id") WHERE "replenishment_alerts"."status" = 'ACTIVE' AND "replenishment_alerts"."packaging_variant_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "replenishment_alerts_active_carton_uq" ON "replenishment_alerts" USING btree ("site_id","product_id","packaging_variant_id") WHERE "replenishment_alerts"."status" = 'ACTIVE' AND "replenishment_alerts"."packaging_variant_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_balances_legacy_uq" ON "stock_balances" USING btree ("site_id","product_id") WHERE "stock_balances"."packaging_variant_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_balances_carton_uq" ON "stock_balances" USING btree ("site_id","product_id","packaging_variant_id") WHERE "stock_balances"."packaging_variant_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_count_lines_legacy_uq" ON "stock_count_lines" USING btree ("count_id","product_id") WHERE "stock_count_lines"."packaging_variant_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_count_lines_carton_uq" ON "stock_count_lines" USING btree ("count_id","product_id","packaging_variant_id") WHERE "stock_count_lines"."packaging_variant_id" IS NOT NULL;