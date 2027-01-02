-- Additif : les demandes et transferts historiques ne sont pas convertis.
ALTER TABLE replenishment_requests ADD COLUMN source_site_id uuid REFERENCES sites(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE stock_transfer_carton_items
  ADD COLUMN source_lot_id uuid REFERENCES inventory_lots(id) ON DELETE RESTRICT,
  ADD COLUMN reservation_status text NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN reserved_at timestamptz,
  ADD COLUMN released_at timestamptz,
  ADD CONSTRAINT transfer_carton_reservation_state CHECK (
    (reservation_status = 'LEGACY' AND reserved_at IS NULL AND released_at IS NULL)
    OR (reservation_status = 'RESERVED' AND source_lot_id IS NOT NULL AND reserved_at IS NOT NULL AND released_at IS NULL)
    OR (reservation_status = 'RELEASED' AND source_lot_id IS NOT NULL AND reserved_at IS NOT NULL AND released_at IS NOT NULL)
  );--> statement-breakpoint
-- Les anciennes références éventuellement orphelines restent signalables ; les nouvelles sont contrôlées.
ALTER TABLE stock_transfer_carton_items ADD CONSTRAINT transfer_carton_inventory_fk FOREIGN KEY(inventory_carton_id) REFERENCES inventory_cartons(id) ON DELETE RESTRICT NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX transfer_carton_one_reservation_uq ON stock_transfer_carton_items(inventory_carton_id) WHERE reservation_status = 'RESERVED';--> statement-breakpoint
CREATE FUNCTION validate_named_carton_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c inventory_cartons%ROWTYPE; t stock_transfers%ROWTYPE; r replenishment_requests%ROWTYPE; l inventory_lots%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.reservation_status <> 'RESERVED' OR NEW.reservation_status <> 'RELEASED'
      OR NEW.id IS DISTINCT FROM OLD.id OR NEW.transfer_id IS DISTINCT FROM OLD.transfer_id
      OR NEW.inventory_carton_id IS DISTINCT FROM OLD.inventory_carton_id OR NEW.source_lot_id IS DISTINCT FROM OLD.source_lot_id
      OR NEW.carton_reference_snapshot IS DISTINCT FROM OLD.carton_reference_snapshot
      OR NEW.net_weight_grams_snapshot IS DISTINCT FROM OLD.net_weight_grams_snapshot
      OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.reserved_at IS DISTINCT FROM OLD.reserved_at THEN
      RAISE EXCEPTION 'Identité et historique de réservation immuables';
    END IF;
  ELSIF NEW.reservation_status <> 'RESERVED' THEN
    RAISE EXCEPTION 'Toute nouvelle ligne doit être une réservation nominative';
  END IF;
  SELECT * INTO t FROM stock_transfers WHERE id = NEW.transfer_id;
  SELECT * INTO r FROM replenishment_requests WHERE id = t.replenishment_request_id;
  SELECT * INTO c FROM inventory_cartons WHERE id = NEW.inventory_carton_id FOR UPDATE;
  SELECT * INTO l FROM inventory_lots WHERE id = NEW.source_lot_id;
  IF t.id IS NULL OR r.id IS NULL OR c.id IS NULL OR l.id IS NULL OR t.status <> 'PREPARING'
    OR t.organization_id <> c.organization_id OR r.organization_id <> t.organization_id
    OR r.source_site_id IS DISTINCT FROM t.source_site_id OR r.target_site_id <> t.destination_site_id
    OR t.product_id <> c.product_id OR t.packaging_variant_id IS DISTINCT FROM c.packaging_variant_id
    OR t.unit <> 'CARTON' OR c.current_site_id <> t.source_site_id OR c.inventory_lot_id IS DISTINCT FROM l.id
    OR l.organization_id <> t.organization_id OR l.product_id <> c.product_id OR l.site_id <> t.source_site_id
    OR l.unit <> 'CARTON' OR l.packaging_variant_id IS DISTINCT FROM c.packaging_variant_id
    OR c.carton_reference <> NEW.carton_reference_snapshot OR c.net_weight_grams <> NEW.net_weight_grams_snapshot
    OR c.weight_source <> 'MEASURED' OR c.weight_verified_at IS NULL OR c.weight_verified_by IS NULL THEN
    RAISE EXCEPTION 'Réservation incompatible avec le carton, le lot ou le transfert';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF c.status <> 'RESERVED' OR c.sale_id IS NOT NULL OR c.sold_at IS NOT NULL
      OR r.status <> 'APPROVED' OR r.approved_qty IS DISTINCT FROM t.approved_qty
      OR NOT EXISTS (SELECT 1 FROM users WHERE id = r.decided_by AND organization_id = t.organization_id AND role = 'OWNER' AND is_active)
      OR NOT EXISTS (SELECT 1 FROM replenishment_approvals WHERE request_id = r.id AND decision = 'APPROVE' AND decided_by = r.decided_by)
      OR NOT EXISTS (SELECT 1 FROM sites WHERE id = t.source_site_id AND organization_id = t.organization_id AND type = 'CENTRAL_WAREHOUSE' AND is_active)
      OR NOT EXISTS (SELECT 1 FROM sites WHERE id = t.destination_site_id AND organization_id = t.organization_id AND type = 'SHOP' AND is_active)
      OR NOT EXISTS (SELECT 1 FROM products WHERE id = c.product_id AND organization_id = t.organization_id AND is_active) THEN
      RAISE EXCEPTION 'Approbation propriétaire ou état physique non valide';
    END IF;
    IF EXISTS (SELECT 1 FROM carton_discount_assignments WHERE inventory_carton_id = c.id AND status = 'ACTIVE'
      AND (target_site_id <> t.destination_site_id OR organization_id <> t.organization_id)) THEN
      RAISE EXCEPTION 'La remise de ce carton impose une autre boutique';
    END IF;
  ELSIF c.status <> 'IN_STOCK' THEN
    RAISE EXCEPTION 'La libération doit restaurer ce même carton en stock';
  END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER named_carton_reservation_integrity BEFORE INSERT OR UPDATE ON stock_transfer_carton_items FOR EACH ROW EXECUTE FUNCTION validate_named_carton_reservation();--> statement-breakpoint
CREATE TRIGGER transfer_carton_items_no_delete BEFORE DELETE ON stock_transfer_carton_items FOR EACH ROW EXECUTE FUNCTION reject_carton_commercial_history_delete();
