-- Phase 1 additive. Aucune ancienne migration ni valeur de poids réécrite.
CREATE TYPE "carton_weight_source" AS ENUM ('MEASURED', 'LEGACY_ESTIMATED');--> statement-breakpoint
CREATE TYPE "carton_discount_batch_status" AS ENUM ('DRAFT', 'ACTIVE', 'PENDING_DESTINATION', 'PARTIALLY_CONSUMED', 'CONSUMED', 'STOPPED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "carton_discount_assignment_status" AS ENUM ('ACTIVE', 'CONSUMED', 'CANCELLED');--> statement-breakpoint
ALTER TABLE "inventory_cartons"
  ADD COLUMN "weight_source" "carton_weight_source" NOT NULL DEFAULT 'LEGACY_ESTIMATED',
  ADD COLUMN "weight_verified_at" timestamptz,
  ADD COLUMN "weight_verified_by" uuid REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "inventory_cartons" ADD CONSTRAINT "inventory_carton_weight_evidence" CHECK (
  (weight_source = 'MEASURED' AND weight_verified_at IS NOT NULL AND weight_verified_by IS NOT NULL)
  OR (weight_source = 'LEGACY_ESTIMATED' AND weight_verified_at IS NULL AND weight_verified_by IS NULL)
);--> statement-breakpoint
CREATE TABLE "carton_discount_batches" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name text NOT NULL,
  reason text NOT NULL,
  discount_type discount_type NOT NULL,
  discount_value integer NOT NULL,
  source_site_id uuid NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  target_site_id uuid NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  status carton_discount_batch_status NOT NULL DEFAULT 'DRAFT',
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT carton_discount_value_valid CHECK (discount_value > 0 AND (discount_type <> 'PERCENTAGE' OR discount_value <= 100)),
  CONSTRAINT carton_discount_period_valid CHECK (ends_at IS NULL OR ends_at > starts_at)
);--> statement-breakpoint
CREATE INDEX carton_discount_target_status_idx ON carton_discount_batches(organization_id, target_site_id, status);--> statement-breakpoint
CREATE TABLE "carton_discount_assignments" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  discount_batch_id uuid NOT NULL REFERENCES carton_discount_batches(id) ON DELETE RESTRICT,
  inventory_carton_id uuid NOT NULL REFERENCES inventory_cartons(id) ON DELETE RESTRICT,
  target_site_id uuid NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  status carton_discount_assignment_status NOT NULL DEFAULT 'ACTIVE',
  applied_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT carton_discount_assignment_timestamps CHECK (
    (status = 'ACTIVE' AND consumed_at IS NULL AND cancelled_at IS NULL)
    OR (status = 'CONSUMED' AND consumed_at IS NOT NULL AND cancelled_at IS NULL)
    OR (status = 'CANCELLED' AND consumed_at IS NULL AND cancelled_at IS NOT NULL)
  )
);--> statement-breakpoint
CREATE UNIQUE INDEX carton_discount_one_active_uq ON carton_discount_assignments(inventory_carton_id) WHERE status = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX carton_discount_batch_carton_uq ON carton_discount_assignments(discount_batch_id, inventory_carton_id);--> statement-breakpoint
CREATE INDEX carton_discount_assignment_target_idx ON carton_discount_assignments(organization_id, target_site_id, status);--> statement-breakpoint
-- L'énumération et les clés étrangères seules ne garantissent pas l'isolation inter-organisations.
CREATE FUNCTION validate_carton_discount_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.created_by AND organization_id = NEW.organization_id AND role = 'OWNER' AND is_active) THEN
    RAISE EXCEPTION 'Seul un propriétaire actif de cette organisation peut créer une remise';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM sites WHERE id = NEW.target_site_id AND organization_id = NEW.organization_id AND type = 'SHOP' AND is_active)
    OR NOT EXISTS (SELECT 1 FROM sites WHERE id = NEW.source_site_id AND organization_id = NEW.organization_id AND is_active) THEN
    RAISE EXCEPTION 'Établissement de remise invalide';
  END IF;
  IF EXISTS (SELECT 1 FROM carton_discount_assignments WHERE discount_batch_id = NEW.id)
    AND (NEW.target_site_id IS DISTINCT FROM OLD.target_site_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.source_site_id IS DISTINCT FROM OLD.source_site_id OR NEW.discount_type IS DISTINCT FROM OLD.discount_type
      OR NEW.discount_value IS DISTINCT FROM OLD.discount_value OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
      OR NEW.ends_at IS DISTINCT FROM OLD.ends_at) THEN
    RAISE EXCEPTION 'Une remise affectée doit être annulée et recréée pour changer ses conditions';
  END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER carton_discount_batch_integrity BEFORE INSERT OR UPDATE ON carton_discount_batches FOR EACH ROW EXECUTE FUNCTION validate_carton_discount_batch();--> statement-breakpoint
CREATE FUNCTION validate_carton_discount_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c inventory_cartons%ROWTYPE; b carton_discount_batches%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.inventory_carton_id IS DISTINCT FROM OLD.inventory_carton_id OR NEW.discount_batch_id IS DISTINCT FROM OLD.discount_batch_id
    OR NEW.target_site_id IS DISTINCT FROM OLD.target_site_id) THEN
    RAISE EXCEPTION 'Identité de l’affectation immuable';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'ACTIVE' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Une affectation terminée ne peut pas être réactivée';
  END IF;
  SELECT * INTO c FROM inventory_cartons WHERE id = NEW.inventory_carton_id FOR UPDATE;
  SELECT * INTO b FROM carton_discount_batches WHERE id = NEW.discount_batch_id FOR UPDATE;
  IF c.id IS NULL OR b.id IS NULL OR c.organization_id <> NEW.organization_id OR b.organization_id <> NEW.organization_id OR b.target_site_id <> NEW.target_site_id THEN
    RAISE EXCEPTION 'Organisation ou destination incompatible avec la remise';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF c.current_site_id <> b.source_site_id OR c.status NOT IN ('IN_STOCK', 'RETURNED')
      OR c.weight_source <> 'MEASURED' OR c.weight_verified_at IS NULL OR c.weight_verified_by IS NULL THEN
      RAISE EXCEPTION 'Carton indisponible ou poids non vérifié';
    END IF;
    IF b.source_site_id <> b.target_site_id AND NOT EXISTS (SELECT 1 FROM sites WHERE id = b.source_site_id AND type = 'CENTRAL_WAREHOUSE') THEN
      RAISE EXCEPTION 'Préaffectation autorisée depuis le central uniquement';
    END IF;
  END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER carton_discount_assignment_integrity BEFORE INSERT OR UPDATE ON carton_discount_assignments FOR EACH ROW EXECUTE FUNCTION validate_carton_discount_assignment();--> statement-breakpoint
-- Intervalles semi-ouverts [début, fin[. Verrou parent également au premier tarif.
CREATE FUNCTION validate_kg_price_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.price_per_kg_fcfa IS DISTINCT FROM OLD.price_per_kg_fcfa
    OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
    OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.reason IS DISTINCT FROM OLD.reason
    OR (OLD.effective_to IS NOT NULL AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)) THEN
    RAISE EXCEPTION 'Une version tarifaire publiée est immuable ; publier une nouvelle version';
  END IF;
  PERFORM 1 FROM products WHERE id = NEW.product_id AND organization_id = NEW.organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produit hors organisation'; END IF;
  IF NEW.effective_to IS NOT NULL AND NEW.effective_to <= NEW.effective_from THEN
    RAISE EXCEPTION 'Période tarifaire invalide';
  END IF;
  IF EXISTS (SELECT 1 FROM product_kg_price_versions p WHERE p.product_id = NEW.product_id AND p.id <> NEW.id
    AND (p.effective_to IS NULL OR NEW.effective_from < p.effective_to)
    AND (NEW.effective_to IS NULL OR p.effective_from < NEW.effective_to)) THEN
    RAISE EXCEPTION 'Chevauchement de versions tarifaires';
  END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER kg_price_period_integrity BEFORE INSERT OR UPDATE ON product_kg_price_versions FOR EACH ROW EXECUTE FUNCTION validate_kg_price_period();--> statement-breakpoint
-- Couche de consultation sans copie ni suppression des pièces comptables.
CREATE VIEW carton_legacy_sale_lines AS SELECT * FROM sale_lines WHERE unit <> 'CARTON';--> statement-breakpoint
CREATE VIEW carton_legacy_sales AS SELECT s.* FROM sales s WHERE EXISTS (SELECT 1 FROM sale_lines l WHERE l.sale_id = s.id AND l.unit <> 'CARTON');--> statement-breakpoint
CREATE VIEW carton_legacy_stock_movements AS SELECT * FROM stock_movements WHERE unit <> 'CARTON';--> statement-breakpoint
CREATE VIEW carton_legacy_format_prices AS SELECT * FROM product_packaging_price_versions;--> statement-breakpoint
CREATE FUNCTION reject_carton_archive_write() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Archives en lecture seule'; END; $$;--> statement-breakpoint
CREATE TRIGGER archive_sale_lines_readonly INSTEAD OF INSERT OR UPDATE OR DELETE ON carton_legacy_sale_lines FOR EACH ROW EXECUTE FUNCTION reject_carton_archive_write();--> statement-breakpoint
CREATE TRIGGER archive_sales_readonly INSTEAD OF INSERT OR UPDATE OR DELETE ON carton_legacy_sales FOR EACH ROW EXECUTE FUNCTION reject_carton_archive_write();--> statement-breakpoint
CREATE TRIGGER archive_movements_readonly INSTEAD OF INSERT OR UPDATE OR DELETE ON carton_legacy_stock_movements FOR EACH ROW EXECUTE FUNCTION reject_carton_archive_write();--> statement-breakpoint
CREATE TRIGGER archive_format_prices_readonly INSTEAD OF INSERT OR UPDATE OR DELETE ON carton_legacy_format_prices FOR EACH ROW EXECUTE FUNCTION reject_carton_archive_write();
--> statement-breakpoint
CREATE FUNCTION validate_carton_weight_verifier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'SOLD' AND (NEW.net_weight_grams IS DISTINCT FROM OLD.net_weight_grams
      OR NEW.weight_source IS DISTINCT FROM OLD.weight_source OR NEW.weight_verified_at IS DISTINCT FROM OLD.weight_verified_at
      OR NEW.weight_verified_by IS DISTINCT FROM OLD.weight_verified_by) THEN
      RAISE EXCEPTION 'Le poids d’un carton vendu est immuable';
    END IF;
    IF NEW.net_weight_grams IS NOT DISTINCT FROM OLD.net_weight_grams
      AND NEW.weight_source IS NOT DISTINCT FROM OLD.weight_source
      AND NEW.weight_verified_at IS NOT DISTINCT FROM OLD.weight_verified_at
      AND NEW.weight_verified_by IS NOT DISTINCT FROM OLD.weight_verified_by THEN
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.weight_source = 'MEASURED' AND NOT EXISTS (
    SELECT 1 FROM users u WHERE u.id = NEW.weight_verified_by AND u.organization_id = NEW.organization_id
    AND u.is_active AND (u.role = 'OWNER' OR (u.role = 'CENTRAL_MANAGER' AND u.assigned_site_id = NEW.current_site_id
      AND EXISTS (SELECT 1 FROM sites s WHERE s.id = u.assigned_site_id AND s.type = 'CENTRAL_WAREHOUSE')))
  ) THEN RAISE EXCEPTION 'Vérificateur du poids non autorisé'; END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER carton_weight_verifier_integrity BEFORE INSERT OR UPDATE ON inventory_cartons FOR EACH ROW EXECUTE FUNCTION validate_carton_weight_verifier();

--> statement-breakpoint
CREATE FUNCTION reject_carton_commercial_history_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Historique commercial : suppression interdite'; END; $$;--> statement-breakpoint
CREATE TRIGGER carton_discount_batches_no_delete BEFORE DELETE ON carton_discount_batches FOR EACH ROW EXECUTE FUNCTION reject_carton_commercial_history_delete();--> statement-breakpoint
CREATE TRIGGER carton_discount_assignments_no_delete BEFORE DELETE ON carton_discount_assignments FOR EACH ROW EXECUTE FUNCTION reject_carton_commercial_history_delete();--> statement-breakpoint
CREATE TRIGGER kg_price_versions_no_delete BEFORE DELETE ON product_kg_price_versions FOR EACH ROW EXECUTE FUNCTION reject_carton_commercial_history_delete();
--> statement-breakpoint
CREATE FUNCTION validate_carton_organization_links() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND organization_id = NEW.organization_id)
    OR NOT EXISTS (SELECT 1 FROM sites WHERE id = NEW.current_site_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Produit ou établissement hors organisation du carton';
  END IF;
  IF NEW.packaging_variant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM product_packaging_variants WHERE id = NEW.packaging_variant_id
      AND organization_id = NEW.organization_id AND product_id = NEW.product_id
  ) THEN RAISE EXCEPTION 'Conditionnement incompatible avec le carton'; END IF;
  IF NEW.inventory_lot_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM inventory_lots WHERE id = NEW.inventory_lot_id
      AND organization_id = NEW.organization_id AND product_id = NEW.product_id
  ) THEN RAISE EXCEPTION 'Lot incompatible avec le carton'; END IF;
  IF NEW.supplier_receipt_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM supplier_receipts WHERE id = NEW.supplier_receipt_id AND organization_id = NEW.organization_id
  ) THEN RAISE EXCEPTION 'Réception hors organisation du carton'; END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER carton_organization_links BEFORE INSERT OR UPDATE ON inventory_cartons FOR EACH ROW EXECUTE FUNCTION validate_carton_organization_links();
