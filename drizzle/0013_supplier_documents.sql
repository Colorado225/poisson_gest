CREATE TABLE "supplier_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_receipt_id" uuid,
	"invoice_id" uuid,
	"payment_id" uuid,
	"document_type" "supplier_document_type" NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"storage_bucket" text DEFAULT 'supplier-documents' NOT NULL,
	"storage_key" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"uploaded_by" uuid,
	"uploaded_by_name" text DEFAULT '' NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_document_single_link" CHECK (((("supplier_documents"."supplier_receipt_id" IS NOT NULL)::integer + ("supplier_documents"."invoice_id" IS NOT NULL)::integer + ("supplier_documents"."payment_id" IS NOT NULL)::integer) = 1)),
	CONSTRAINT "supplier_document_size_positive" CHECK ("supplier_documents"."size_bytes" > 0 AND "supplier_documents"."size_bytes" <= 15000000),
	CONSTRAINT "supplier_document_sha256_format" CHECK ("supplier_documents"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "supplier_document_version_positive" CHECK ("supplier_documents"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_supplier_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("supplier_receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_documents_receipt_idx" ON "supplier_documents" USING btree ("organization_id","supplier_receipt_id","created_at");--> statement-breakpoint
CREATE INDEX "supplier_documents_supplier_idx" ON "supplier_documents" USING btree ("organization_id","supplier_id","created_at");--> statement-breakpoint
CREATE INDEX "supplier_documents_sha256_idx" ON "supplier_documents" USING btree ("organization_id","sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_documents_receipt_version_uq" ON "supplier_documents" USING btree ("organization_id","supplier_receipt_id","document_type","version") WHERE "supplier_documents"."supplier_receipt_id" IS NOT NULL;
