import { query } from "@/lib/db";

let schemaEnsured = false;

export async function ensureTopUpReviewSchema(): Promise<void> {
  if (schemaEnsured) return;
  try {
    await query(`
      ALTER TABLE notifications ADD COLUMN IF NOT EXISTS metadata JSONB;
      ALTER TABLE inventory_top_up_audit ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'pending_review';
      ALTER TABLE inventory_top_up_audit ADD COLUMN IF NOT EXISTS reviewed_by UUID;
      ALTER TABLE inventory_top_up_audit ADD COLUMN IF NOT EXISTS reviewed_by_name VARCHAR(255);
      ALTER TABLE inventory_top_up_audit ADD COLUMN IF NOT EXISTS reviewed_by_role VARCHAR(50);
      ALTER TABLE inventory_top_up_audit ADD COLUMN IF NOT EXISTS review_notes TEXT;
      ALTER TABLE inventory_top_up_audit ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;
      ALTER TABLE inventory_top_up_audit ADD COLUMN IF NOT EXISTS evidence_pathname VARCHAR(512);
      CREATE OR REPLACE FUNCTION prevent_inventory_top_up_audit_mutation()
      RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'inventory_top_up_audit is append-only';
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
    `);
    schemaEnsured = true;
  } catch (error) {
    console.error("Failed to ensure top up review schema:", error);
  }
}
