-- Journaux immuables : les clés étrangères ENTRANTES passent en ON DELETE RESTRICT.
--
-- Conflit corrigé : les anciennes règles SET NULL (audit_logs.actor_id/site_id,
-- stock_movements.created_by/lot_id, payments.created_by,
-- supplier_account_entries.created_by) et CASCADE (payments.sale_id,
-- sale_allocations.sale_line_id) tentaient de réécrire ou de supprimer des
-- lignes des tables protégées par prevent_journal_mutation (migration 0001,
-- étendue à supplier_account_entries en 0015). La suppression d'un parent
-- référencé (ex. un utilisateur présent dans audit_logs) échouait donc avec
-- « Journal immuable : UPDATE est interdit sur la table audit_logs ».
-- RESTRICT refuse proprement la suppression du parent référencé, sans jamais
-- toucher à l'historique. Le cycle de vie applicatif d'un utilisateur reste
-- la désactivation (is_active), jamais la suppression.
--
-- Ré-exécutable sans erreur : DROP CONSTRAINT IF EXISTS puis ADD, même nom
-- de contrainte. Aucune donnée n'est modifiée par cette migration.
ALTER TABLE "audit_logs" DROP CONSTRAINT IF EXISTS "audit_logs_actor_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "audit_logs" DROP CONSTRAINT IF EXISTS "audit_logs_site_id_sites_id_fk";--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_created_by_users_id_fk";--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_sale_id_sales_id_fk";--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "sale_allocations" DROP CONSTRAINT IF EXISTS "sale_allocations_sale_line_id_sale_lines_id_fk";--> statement-breakpoint
ALTER TABLE "sale_allocations" ADD CONSTRAINT "sale_allocations_sale_line_id_sale_lines_id_fk" FOREIGN KEY ("sale_line_id") REFERENCES "public"."sale_lines"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT IF EXISTS "stock_movements_created_by_users_id_fk";--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT IF EXISTS "stock_movements_lot_id_inventory_lots_id_fk";--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_lot_id_inventory_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lots"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "supplier_account_entries" DROP CONSTRAINT IF EXISTS "supplier_account_entries_created_by_users_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_account_entries" ADD CONSTRAINT "supplier_account_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE RESTRICT;
