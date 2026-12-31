CREATE TABLE "product_packaging_price_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"packaging_variant_id" uuid NOT NULL,
	"price_amount" integer NOT NULL,
	"currency" text DEFAULT 'FCFA' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_to" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carton_price_positive" CHECK ("product_packaging_price_versions"."price_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_packaging_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"label" text NOT NULL,
	"net_weight_grams" integer NOT NULL,
	"pieces_count" integer,
	"description" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "packaging_variant_weight_positive" CHECK ("product_packaging_variants"."net_weight_grams" > 0),
	CONSTRAINT "packaging_variant_pieces_positive" CHECK ("product_packaging_variants"."pieces_count" IS NULL OR "product_packaging_variants"."pieces_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "carton_sales_activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "product_packaging_price_versions" ADD CONSTRAINT "product_packaging_price_versions_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_packaging_price_versions" ADD CONSTRAINT "product_packaging_price_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_packaging_variants" ADD CONSTRAINT "product_packaging_variants_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_packaging_variants" ADD CONSTRAINT "product_packaging_variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_packaging_variants" ADD CONSTRAINT "product_packaging_variants_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carton_price_open_version_uq" ON "product_packaging_price_versions" USING btree ("packaging_variant_id") WHERE "product_packaging_price_versions"."effective_to" IS NULL;--> statement-breakpoint
CREATE INDEX "carton_price_effective_idx" ON "product_packaging_price_versions" USING btree ("packaging_variant_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "packaging_variants_org_sku_uq" ON "product_packaging_variants" USING btree ("organization_id",lower("sku"));--> statement-breakpoint
CREATE UNIQUE INDEX "packaging_variants_id_product_uq" ON "product_packaging_variants" USING btree ("id","product_id");--> statement-breakpoint
CREATE INDEX "packaging_variants_product_idx" ON "product_packaging_variants" USING btree ("product_id","is_active");