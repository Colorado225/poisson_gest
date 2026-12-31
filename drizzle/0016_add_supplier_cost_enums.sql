CREATE TYPE "public"."supplier_cost_allocation_method" AS ENUM('BY_VALUE', 'BY_CARTON', 'EQUAL_LINES');--> statement-breakpoint

CREATE TYPE "public"."supplier_cost_kind" AS ENUM('TRANSPORT', 'CUSTOMS', 'HANDLING', 'COLD_STORAGE', 'OTHER');--> statement-breakpoint

CREATE TYPE "public"."supplier_cost_treatment" AS ENUM('CAPITALIZE', 'EXPENSE');
