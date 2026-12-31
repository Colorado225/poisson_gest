CREATE TYPE "public"."supplier_receipt_status" AS ENUM('PENDING_OWNER_VALIDATION', 'VALIDATED', 'REJECTED');--> statement-breakpoint
CREATE TABLE "supplier_receipt_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_name" text DEFAULT '' NOT NULL,
	"action" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"from_status" "supplier_receipt_status",
	"to_status" "supplier_receipt_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"packaging_variant_id" uuid NOT NULL,
	"qty_cartons" integer NOT NULL,
	"unit_cost_fcfa" integer NOT NULL,
	"expiry_date" timestamp with time zone,
	"lot_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_receipt_line_qty_positive" CHECK ("supplier_receipt_lines"."qty_cartons" > 0),
	CONSTRAINT "supplier_receipt_line_cost_non_negative" CHECK ("supplier_receipt_lines"."unit_cost_fcfa" >= 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_name_snapshot" text NOT NULL,
	"site_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" "supplier_receipt_status" DEFAULT 'PENDING_OWNER_VALIDATION' NOT NULL,
	"created_by" uuid,
	"validated_by" uuid,
	"validated_at" timestamp with time zone,
	"validation_note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "phone" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "email" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "address" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "tax_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "trade_register" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "payment_terms" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD COLUMN "supplier_receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD COLUMN "supplier_receipt_line_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_receipt_events" ADD CONSTRAINT "supplier_receipt_events_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_events" ADD CONSTRAINT "supplier_receipt_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_packaging_variant_id_product_packaging_variants_id_fk" FOREIGN KEY ("packaging_variant_id") REFERENCES "public"."product_packaging_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_lot_id_inventory_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_receipt_events_receipt_idx" ON "supplier_receipt_events" USING btree ("receipt_id","created_at");--> statement-breakpoint
CREATE INDEX "supplier_receipt_lines_receipt_idx" ON "supplier_receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "supplier_receipt_lines_variant_idx" ON "supplier_receipt_lines" USING btree ("packaging_variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_receipts_org_ref_uq" ON "supplier_receipts" USING btree ("organization_id","reference");--> statement-breakpoint
CREATE INDEX "supplier_receipts_status_idx" ON "supplier_receipts" USING btree ("organization_id","status","received_at");--> statement-breakpoint
CREATE INDEX "supplier_receipts_supplier_idx" ON "supplier_receipts" USING btree ("supplier_id","received_at");--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_supplier_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("supplier_receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_org_code_uq" ON "suppliers" USING btree ("organization_id",lower("code")) WHERE "suppliers"."code" IS NOT NULL AND "suppliers"."code" <> '';--> statement-breakpoint
-- Séquence transactionnelle des références REC-… (audit R4) : nextval est atomique,
-- aucun COUNT(*)+1 ne peut produire de doublon sous concurrence.
CREATE SEQUENCE "supplier_receipt_seq" START WITH 1;