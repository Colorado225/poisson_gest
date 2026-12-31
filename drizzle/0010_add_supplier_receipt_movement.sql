ALTER TYPE "public"."stock_movement_type" ADD VALUE 'SUPPLIER_RECEIPT';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'SUPPLIER_RECEIPT_PENDING';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'SUPPLIER_RECEIPT_VALIDATED';
