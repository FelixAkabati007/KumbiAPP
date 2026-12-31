-- Performance composite and partial indexes for high-traffic operational queries.
-- Safe to run multiple times (idempotent IF NOT EXISTS).

CREATE INDEX IF NOT EXISTS idx_attendance_user_status_created
  ON attendance_records (user_id, verification_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ledger_occurred_at
  ON canonical_financial_ledger (occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_ledger_status_occurred_at
  ON canonical_financial_ledger (occurred_at DESC, status);

CREATE INDEX IF NOT EXISTS idx_ledger_entity_id
  ON canonical_financial_ledger (entity_id);

CREATE INDEX IF NOT EXISTS idx_ledger_event_key
  ON canonical_financial_ledger (event_key);

CREATE INDEX IF NOT EXISTS idx_inv_movements_order_type
  ON inventory_movements (order_id, movement_type);

CREATE INDEX IF NOT EXISTS idx_inv_movements_source_type
  ON inventory_movements (source_id, movement_type);

CREATE INDEX IF NOT EXISTS idx_kitchen_orderitems_orderid
  ON kitchen_orderitems (kitchenorderid);

CREATE INDEX IF NOT EXISTS idx_signup_attempts_created_at
  ON signup_attempts (created_at);

CREATE INDEX IF NOT EXISTS idx_reservations_capacity_lookup
  ON reservations (room_type_id, status, check_in_date, check_out_date);

CREATE INDEX IF NOT EXISTS idx_guest_folio_items_folio_created
  ON guest_folio_items (folio_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
  ON notifications (recipient_user_id, created_at DESC);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'kitchenorders' AND column_name = 'created_at'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_kitchenorders_closed_created_at
      ON kitchenorders (kitchen_closed_at, created_at DESC);
  ELSIF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'kitchenorders' AND column_name = 'createdat'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_kitchenorders_closed_createdat
      ON kitchenorders (kitchen_closed_at, createdat DESC);
  END IF;
END $$;
