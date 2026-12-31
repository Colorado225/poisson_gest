CREATE TABLE "supplier_account_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"entry_type" "supplier_account_entry_type" NOT NULL,
	"amount_fcfa" integer NOT NULL,
	"label" text NOT NULL,
	"invoice_id" uuid,
	"payment_id" uuid,
	"receipt_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_account_entry_amount_non_zero" CHECK ("supplier_account_entries"."amount_fcfa" <> 0)
);
--> statement-breakpoint

CREATE TABLE "supplier_invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"description" text NOT NULL,
	"qty" integer DEFAULT 1 NOT NULL,
	"unit_price_fcfa" integer NOT NULL,
	"line_total_fcfa" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_invoice_line_qty_positive" CHECK ("supplier_invoice_lines"."qty" > 0),
	CONSTRAINT "supplier_invoice_line_amounts_non_negative" CHECK ("supplier_invoice_lines"."unit_price_fcfa" >= 0 AND "supplier_invoice_lines"."line_total_fcfa" >= 0),
	CONSTRAINT "supplier_invoice_line_total_is_qty_times_price" CHECK ("supplier_invoice_lines"."line_total_fcfa" = "supplier_invoice_lines"."qty" * "supplier_invoice_lines"."unit_price_fcfa")
);
--> statement-breakpoint

CREATE TABLE "supplier_invoice_receipt_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"amount_fcfa" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_invoice_receipt_allocation_positive" CHECK ("supplier_invoice_receipt_allocations"."amount_fcfa" > 0)
);
--> statement-breakpoint

CREATE TABLE "supplier_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"invoice_date" timestamp with time zone NOT NULL,
	"due_date" timestamp with time zone,
	"status" "supplier_invoice_status" DEFAULT 'DRAFT' NOT NULL,
	"net_fcfa" integer NOT NULL,
	"tax_fcfa" integer DEFAULT 0 NOT NULL,
	"total_fcfa" integer NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"validated_by" uuid,
	"validated_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_invoice_amounts_non_negative" CHECK ("supplier_invoices"."net_fcfa" >= 0 AND "supplier_invoices"."tax_fcfa" >= 0 AND "supplier_invoices"."total_fcfa" >= 0),
	CONSTRAINT "supplier_invoice_total_is_net_plus_tax" CHECK ("supplier_invoices"."total_fcfa" = "supplier_invoices"."net_fcfa" + "supplier_invoices"."tax_fcfa")
);
--> statement-breakpoint

CREATE TABLE "supplier_payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount_fcfa" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payment_allocation_positive" CHECK ("supplier_payment_allocations"."amount_fcfa" > 0)
);
--> statement-breakpoint

CREATE TABLE "supplier_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"amount_fcfa" integer NOT NULL,
	"method" "supplier_payment_method" NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" "supplier_payment_status" DEFAULT 'RECORDED' NOT NULL,
	"created_by" uuid,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payment_amount_positive" CHECK ("supplier_payments"."amount_fcfa" > 0)
);
--> statement-breakpoint

ALTER TABLE "supplier_account_entries" ADD CONSTRAINT "supplier_account_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_account_entries" ADD CONSTRAINT "supplier_account_entries_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_account_entries" ADD CONSTRAINT "supplier_account_entries_invoice_id_supplier_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."supplier_invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_account_entries" ADD CONSTRAINT "supplier_account_entries_payment_id_supplier_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."supplier_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_account_entries" ADD CONSTRAINT "supplier_account_entries_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_account_entries" ADD CONSTRAINT "supplier_account_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoice_lines" ADD CONSTRAINT "supplier_invoice_lines_invoice_id_supplier_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."supplier_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoice_receipt_allocations" ADD CONSTRAINT "supplier_invoice_receipt_allocations_invoice_id_supplier_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."supplier_invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoice_receipt_allocations" ADD CONSTRAINT "supplier_invoice_receipt_allocations_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_payment_id_supplier_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."supplier_payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_invoice_id_supplier_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."supplier_invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

CREATE INDEX "supplier_account_entries_supplier_idx" ON "supplier_account_entries" USING btree ("organization_id","supplier_id","created_at");--> statement-breakpoint

CREATE INDEX "supplier_invoice_lines_invoice_idx" ON "supplier_invoice_lines" USING btree ("invoice_id");--> statement-breakpoint

CREATE UNIQUE INDEX "supplier_invoice_receipt_allocations_uq" ON "supplier_invoice_receipt_allocations" USING btree ("invoice_id","receipt_id");--> statement-breakpoint

CREATE INDEX "supplier_invoice_receipt_allocations_receipt_idx" ON "supplier_invoice_receipt_allocations" USING btree ("receipt_id");--> statement-breakpoint

CREATE UNIQUE INDEX "supplier_invoices_org_supplier_ref_uq" ON "supplier_invoices" USING btree ("organization_id","supplier_id",lower("reference"));--> statement-breakpoint

CREATE INDEX "supplier_invoices_supplier_idx" ON "supplier_invoices" USING btree ("organization_id","supplier_id","invoice_date");--> statement-breakpoint

CREATE INDEX "supplier_invoices_status_idx" ON "supplier_invoices" USING btree ("organization_id","status","due_date");--> statement-breakpoint

CREATE UNIQUE INDEX "supplier_payment_allocations_uq" ON "supplier_payment_allocations" USING btree ("payment_id","invoice_id");--> statement-breakpoint

CREATE INDEX "supplier_payment_allocations_invoice_idx" ON "supplier_payment_allocations" USING btree ("invoice_id");--> statement-breakpoint

CREATE INDEX "supplier_payments_supplier_idx" ON "supplier_payments" USING btree ("organization_id","supplier_id","paid_at");--> statement-breakpoint

ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_invoice_id_supplier_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."supplier_invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_payment_id_supplier_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."supplier_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE UNIQUE INDEX "supplier_documents_invoice_version_uq" ON "supplier_documents" USING btree ("organization_id","invoice_id","document_type","version") WHERE "supplier_documents"."invoice_id" IS NOT NULL;--> statement-breakpoint

CREATE UNIQUE INDEX "supplier_documents_payment_version_uq" ON "supplier_documents" USING btree ("organization_id","payment_id","document_type","version") WHERE "supplier_documents"."payment_id" IS NOT NULL;--> statement-breakpoint
-- Journal fournisseur immuable (même fonction que 0001) : aucune écriture
-- ne se modifie ni ne se supprime ; les corrections sont des écritures inverses.
CREATE TRIGGER supplier_account_entries_immutable
  BEFORE UPDATE OR DELETE ON "supplier_account_entries"
  FOR EACH ROW EXECUTE FUNCTION prevent_journal_mutation();
