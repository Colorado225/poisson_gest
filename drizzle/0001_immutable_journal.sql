-- Journal immuable : les traces comptables et de stock ne sont jamais réécrites.
-- Toute correction passe par une nouvelle écriture inverse (retour, ajustement
-- approuvé), jamais par un UPDATE ou un DELETE.

CREATE OR REPLACE FUNCTION prevent_journal_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Journal immuable : % est interdit sur la table %', TG_OP, TG_TABLE_NAME
    USING HINT = 'Enregistrez une écriture inverse tracée au lieu de modifier l''historique.';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER stock_movements_immutable
  BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION prevent_journal_mutation();--> statement-breakpoint

CREATE TRIGGER audit_logs_immutable
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION prevent_journal_mutation();--> statement-breakpoint

CREATE TRIGGER sale_allocations_immutable
  BEFORE UPDATE OR DELETE ON "sale_allocations"
  FOR EACH ROW EXECUTE FUNCTION prevent_journal_mutation();--> statement-breakpoint

CREATE TRIGGER payments_immutable
  BEFORE UPDATE OR DELETE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION prevent_journal_mutation();--> statement-breakpoint

-- Unités de stock : uniquement PIECE ou KG (aucune unité de découpe).
ALTER TABLE "products" ADD CONSTRAINT "products_unit_allowed" CHECK ("stock_unit" IN ('PIECE', 'KG'));
