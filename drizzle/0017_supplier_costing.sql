CREATE TABLE "supplier_receipt_cost_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	"receipt_line_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"amount_fcfa" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_cost_allocation_non_negative" CHECK ("supplier_receipt_cost_allocations"."amount_fcfa" >= 0)
);
--> statement-breakpoint

CREATE TABLE "supplier_receipt_cost_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"kind" "supplier_cost_kind" NOT NULL,
	"label" text NOT NULL,
	"amount_fcfa" integer NOT NULL,
	"treatment" "supplier_cost_treatment" NOT NULL,
	"document_id" uuid,
	"allocated_at" timestamp with time zone,
	"allocation_method" "supplier_cost_allocation_method",
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_cost_component_amount_positive" CHECK ("supplier_receipt_cost_components"."amount_fcfa" > 0)
);
--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_allocations" ADD CONSTRAINT "supplier_receipt_cost_allocations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_allocations" ADD CONSTRAINT "supplier_receipt_cost_allocations_component_id_supplier_receipt_cost_components_id_fk" FOREIGN KEY ("component_id") REFERENCES "public"."supplier_receipt_cost_components"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_allocations" ADD CONSTRAINT "supplier_receipt_cost_allocations_receipt_line_id_supplier_receipt_lines_id_fk" FOREIGN KEY ("receipt_line_id") REFERENCES "public"."supplier_receipt_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_allocations" ADD CONSTRAINT "supplier_receipt_cost_allocations_lot_id_inventory_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_components" ADD CONSTRAINT "supplier_receipt_cost_components_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_components" ADD CONSTRAINT "supplier_receipt_cost_components_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_components" ADD CONSTRAINT "supplier_receipt_cost_components_document_id_supplier_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."supplier_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_receipt_cost_components" ADD CONSTRAINT "supplier_receipt_cost_components_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

CREATE UNIQUE INDEX "supplier_cost_allocations_uq" ON "supplier_receipt_cost_allocations" USING btree ("component_id","receipt_line_id");--> statement-breakpoint

CREATE INDEX "supplier_cost_allocations_lot_idx" ON "supplier_receipt_cost_allocations" USING btree ("lot_id");--> statement-breakpoint

CREATE INDEX "supplier_cost_components_receipt_idx" ON "supplier_receipt_cost_components" USING btree ("organization_id","receipt_id","created_at");
