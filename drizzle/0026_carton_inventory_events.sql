-- Additive : aucun poids ni état existant n'est corrigé automatiquement.
ALTER TYPE inventory_carton_status ADD VALUE IF NOT EXISTS 'MISSING';--> statement-breakpoint
CREATE TABLE carton_inventory_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  inventory_carton_id uuid NOT NULL REFERENCES inventory_cartons(id) ON DELETE RESTRICT,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('WEIGH', 'CONFIRM_PRESENT', 'MARK_DAMAGED', 'MARK_MISSING')),
  old_weight_grams integer NOT NULL CHECK (old_weight_grams > 0),
  new_weight_grams integer NOT NULL CHECK (new_weight_grams > 0),
  old_weight_source carton_weight_source NOT NULL,
  new_weight_source carton_weight_source NOT NULL,
  old_verified_at timestamptz,
  old_verified_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  new_verified_at timestamptz,
  new_verified_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  old_status text NOT NULL,
  new_status text NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) >= 3),
  evidence text NOT NULL CHECK (length(trim(evidence)) >= 3),
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT carton_inventory_events_org_key_uq UNIQUE(organization_id, idempotency_key)
);--> statement-breakpoint
CREATE INDEX carton_inventory_events_carton_idx ON carton_inventory_events(inventory_carton_id, created_at);--> statement-breakpoint
CREATE FUNCTION validate_carton_inventory_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c inventory_cartons%ROWTYPE;
BEGIN
  SELECT * INTO c FROM inventory_cartons WHERE id = NEW.inventory_carton_id FOR UPDATE;
  IF c.id IS NULL OR c.organization_id <> NEW.organization_id OR c.current_site_id <> NEW.site_id
    OR c.net_weight_grams <> NEW.new_weight_grams OR c.weight_source <> NEW.new_weight_source OR c.status::text <> NEW.new_status
    OR c.weight_verified_at IS DISTINCT FROM NEW.new_verified_at OR c.weight_verified_by IS DISTINCT FROM NEW.new_verified_by THEN
    RAISE EXCEPTION 'Événement physique incompatible avec le carton';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.actor_id AND u.organization_id = NEW.organization_id AND u.is_active
    AND (u.role = 'OWNER' OR (NEW.action = 'CONFIRM_PRESENT' AND u.role = 'CENTRAL_MANAGER' AND u.assigned_site_id = NEW.site_id
      AND EXISTS (SELECT 1 FROM sites s WHERE s.id = NEW.site_id AND s.type = 'CENTRAL_WAREHOUSE')))) THEN
    RAISE EXCEPTION 'Auteur non autorisé pour cet événement physique';
  END IF;
  IF NEW.old_status <> 'IN_STOCK' OR (NEW.action IN ('WEIGH','CONFIRM_PRESENT') AND NEW.new_status <> 'IN_STOCK')
    OR (NEW.action = 'MARK_DAMAGED' AND NEW.new_status <> 'DAMAGED') OR (NEW.action = 'MARK_MISSING' AND NEW.new_status <> 'MISSING') THEN
    RAISE EXCEPTION 'Transition physique invalide';
  END IF;
  IF NEW.action = 'WEIGH' AND (NEW.new_weight_source <> 'MEASURED' OR NEW.old_status <> NEW.new_status) THEN
    RAISE EXCEPTION 'Événement de pesée invalide';
  END IF;
  IF NEW.action <> 'WEIGH' AND (NEW.new_weight_grams <> NEW.old_weight_grams OR NEW.new_weight_source <> NEW.old_weight_source) THEN
    RAISE EXCEPTION 'Un constat de présence ne modifie pas le poids';
  END IF;
  RETURN NEW;
END; $$;--> statement-breakpoint
CREATE TRIGGER carton_inventory_event_integrity BEFORE INSERT ON carton_inventory_events FOR EACH ROW EXECUTE FUNCTION validate_carton_inventory_event();--> statement-breakpoint
CREATE TRIGGER carton_inventory_events_append_only BEFORE UPDATE OR DELETE ON carton_inventory_events FOR EACH ROW EXECUTE FUNCTION reject_carton_commercial_history_delete();
