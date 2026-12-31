CREATE TYPE "public"."supplier_account_entry_type" AS ENUM('INVOICE', 'PAYMENT', 'ADJUSTMENT');--> statement-breakpoint

CREATE TYPE "public"."supplier_invoice_status" AS ENUM('DRAFT', 'VALIDATED', 'PAID', 'CANCELLED');--> statement-breakpoint

CREATE TYPE "public"."supplier_payment_method" AS ENUM('CASH', 'BANK_TRANSFER', 'MOBILE_MONEY', 'CHEQUE', 'OTHER');--> statement-breakpoint

CREATE TYPE "public"."supplier_payment_status" AS ENUM('RECORDED', 'CANCELLED');
