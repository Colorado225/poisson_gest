-- Phase 4b1 : expédition complète des seules réservations nominatives.
-- Aucune conversion des anciens transferts ni réception implicite.
ALTER TABLE stock_transfer_carton_items ADD COLUMN dispatched_at timestamptz;--> statement-breakpoint
ALTER TABLE stock_transfers ADD COLUMN dispatch_note text NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE stock_transfer_carton_items DROP CONSTRAINT transfer_carton_reservation_state;--> statement-breakpoint
ALTER TABLE stock_transfer_carton_items ADD CONSTRAINT transfer_carton_reservation_state CHECK (
 (reservation_status='LEGACY' AND reserved_at IS NULL AND released_at IS NULL AND dispatched_at IS NULL)
 OR (reservation_status='RESERVED' AND source_lot_id IS NOT NULL AND reserved_at IS NOT NULL AND released_at IS NULL AND dispatched_at IS NULL)
 OR (reservation_status='RELEASED' AND source_lot_id IS NOT NULL AND reserved_at IS NOT NULL AND released_at IS NOT NULL AND dispatched_at IS NULL)
 OR (reservation_status='DISPATCHED' AND source_lot_id IS NOT NULL AND reserved_at IS NOT NULL AND released_at IS NULL AND dispatched_at IS NOT NULL)
);--> statement-breakpoint
DROP INDEX transfer_carton_one_reservation_uq;--> statement-breakpoint
CREATE UNIQUE INDEX transfer_carton_one_reservation_uq ON stock_transfer_carton_items(inventory_carton_id) WHERE reservation_status IN ('RESERVED','DISPATCHED');--> statement-breakpoint
CREATE OR REPLACE FUNCTION validate_named_carton_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c inventory_cartons%ROWTYPE; t stock_transfers%ROWTYPE; r replenishment_requests%ROWTYPE; l inventory_lots%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.reservation_status <> 'RESERVED' OR NEW.reservation_status NOT IN ('RELEASED','DISPATCHED')
      OR NEW.id IS DISTINCT FROM OLD.id OR NEW.transfer_id IS DISTINCT FROM OLD.transfer_id
      OR NEW.inventory_carton_id IS DISTINCT FROM OLD.inventory_carton_id OR NEW.source_lot_id IS DISTINCT FROM OLD.source_lot_id
      OR NEW.carton_reference_snapshot IS DISTINCT FROM OLD.carton_reference_snapshot
      OR NEW.net_weight_grams_snapshot IS DISTINCT FROM OLD.net_weight_grams_snapshot
      OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.reserved_at IS DISTINCT FROM OLD.reserved_at
      OR OLD.dispatched_at IS NOT NULL THEN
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
  ELSIF NEW.reservation_status = 'DISPATCHED' THEN
    IF c.status <> 'IN_TRANSIT' OR c.sale_id IS NOT NULL OR c.sold_at IS NOT NULL
      OR r.status <> 'APPROVED' OR t.dispatched_by IS NULL OR t.dispatched_at IS NULL
      OR NEW.dispatched_at IS DISTINCT FROM t.dispatched_at
      OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id=t.dispatched_by AND u.organization_id=t.organization_id
        AND u.is_active AND (u.role='OWNER' OR (u.role='CENTRAL_MANAGER' AND u.assigned_site_id=t.source_site_id))) THEN
      RAISE EXCEPTION 'Expédition nominative non autorisée';
    END IF;
  ELSIF c.status <> 'IN_STOCK' THEN
    RAISE EXCEPTION 'La libération doit restaurer ce même carton en stock';
  END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE FUNCTION guard_named_transfer_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM stock_transfer_carton_items WHERE transfer_id=OLD.id AND reservation_status IN ('RESERVED','DISPATCHED'))
    AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.replenishment_request_id IS DISTINCT FROM OLD.replenishment_request_id
      OR NEW.source_site_id IS DISTINCT FROM OLD.source_site_id OR NEW.destination_site_id IS DISTINCT FROM OLD.destination_site_id
      OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.packaging_variant_id IS DISTINCT FROM OLD.packaging_variant_id
      OR NEW.unit IS DISTINCT FROM OLD.unit OR NEW.approved_qty IS DISTINCT FROM OLD.approved_qty) THEN
    RAISE EXCEPTION 'Contexte de la sélection nominative immuable';
  END IF;
  IF OLD.status='DISPATCHED' AND NEW.status<>'DISPATCHED'
    AND EXISTS (SELECT 1 FROM stock_transfer_carton_items WHERE transfer_id=OLD.id AND reservation_status='DISPATCHED') THEN
    RAISE EXCEPTION 'Réception nominative non raccordée : état expédié protégé';
  END IF;
  IF OLD.dispatched_at IS NOT NULL AND (NEW.dispatched_at IS DISTINCT FROM OLD.dispatched_at
    OR NEW.dispatched_by IS DISTINCT FROM OLD.dispatched_by
    OR (NEW.dispatched_qty IS DISTINCT FROM OLD.dispatched_qty AND NOT (OLD.status='PREPARING' AND NEW.status='DISPATCHED'))
    OR NEW.dispatch_note IS DISTINCT FROM OLD.dispatch_note) THEN
    RAISE EXCEPTION 'Expédition déjà figée';
  END IF;
  IF NEW.status='DISPATCHED' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF OLD.status<>'PREPARING' OR NEW.unit<>'CARTON' OR NEW.packaging_variant_id IS NULL
      OR NEW.dispatched_qty<>NEW.approved_qty OR NEW.dispatched_at IS NULL OR NEW.dispatched_by IS NULL
      OR NEW.received_qty<>0 OR NEW.discrepancy_qty<>0
      OR (SELECT count(*) FROM stock_transfer_carton_items i WHERE i.transfer_id=NEW.id)<>NEW.approved_qty
      OR EXISTS (SELECT 1 FROM stock_transfer_carton_items i JOIN inventory_cartons c ON c.id=i.inventory_carton_id
        WHERE i.transfer_id=NEW.id AND (i.reservation_status<>'DISPATCHED' OR i.dispatched_at IS DISTINCT FROM NEW.dispatched_at
          OR c.status<>'IN_TRANSIT' OR c.current_site_id<>NEW.source_site_id)) THEN
      RAISE EXCEPTION 'Expédition complète des réservations nominatives requise';
    END IF;
  END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER named_transfer_dispatch_guard BEFORE UPDATE ON stock_transfers FOR EACH ROW EXECUTE FUNCTION guard_named_transfer_dispatch();
--> statement-breakpoint
-- Vérification différée : aucun état de préparation intermédiaire ne peut être committé après expédition.
CREATE FUNCTION check_named_dispatch_commit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t stock_transfers%ROWTYPE;
BEGIN
  SELECT * INTO t FROM stock_transfers WHERE id=NEW.transfer_id;
  IF EXISTS (SELECT 1 FROM stock_transfer_carton_items WHERE transfer_id=NEW.transfer_id AND reservation_status='DISPATCHED') THEN
    IF t.status<>'DISPATCHED' OR t.dispatched_qty<>t.approved_qty
      OR (SELECT count(*) FROM stock_transfer_carton_items WHERE transfer_id=t.id AND reservation_status='DISPATCHED')<>t.approved_qty THEN
      RAISE EXCEPTION 'Expédition nominative incomplète au commit';
    END IF;
  END IF;
  RETURN NULL;
END; $$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER named_dispatch_commit_guard AFTER INSERT OR UPDATE ON stock_transfer_carton_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_named_dispatch_commit();
