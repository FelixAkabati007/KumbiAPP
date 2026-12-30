-- Migration: Persist statutory GRA tax breakdown across hotel reservations, group bookings, and folio items

ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS base_subtotal NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS tax_breakdown JSONB;

ALTER TABLE booking_groups
  ADD COLUMN IF NOT EXISTS base_subtotal NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS tax_breakdown JSONB;

ALTER TABLE guest_folio_items
  ADD COLUMN IF NOT EXISTS net_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2);
