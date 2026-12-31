-- Soft-delete archival support on inventory & column-level immutability on inventory_top_up_audit.
-- Safe to re-run multiple times cleanly.

ALTER TABLE inventory ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS deleted_by UUID;

CREATE INDEX IF NOT EXISTS idx_inventory_active_updated
  ON inventory (is_active, last_updated DESC);

CREATE OR REPLACE FUNCTION prevent_inventory_top_up_audit_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inventory_top_up_audit is append-only (deletes forbidden)';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.inventory_item_id IS DISTINCT FROM OLD.inventory_item_id
      OR NEW.quantity_before IS DISTINCT FROM OLD.quantity_before
      OR NEW.quantity_added IS DISTINCT FROM OLD.quantity_added
      OR NEW.quantity_after IS DISTINCT FROM OLD.quantity_after
      OR NEW.performed_by IS DISTINCT FROM OLD.performed_by
      OR NEW.performed_at IS DISTINCT FROM OLD.performed_at
      OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
      OR NEW.source IS DISTINCT FROM OLD.source
      OR NEW.request_metadata IS DISTINCT FROM OLD.request_metadata
    THEN
      RAISE EXCEPTION 'inventory_top_up_audit financial/quantity fields are immutable';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS inventory_top_up_audit_immutable ON inventory_top_up_audit;
CREATE TRIGGER inventory_top_up_audit_immutable
  BEFORE UPDATE OR DELETE ON inventory_top_up_audit
  FOR EACH ROW EXECUTE FUNCTION prevent_inventory_top_up_audit_mutation();
