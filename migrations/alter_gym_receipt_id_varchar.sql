-- Store canonical_receipts.id as text/varchar on gym tables so both BIGINT (legacy/Neon)
-- and UUID (fresh bootstrap) canonical_receipts primary keys are supported cleanly.
ALTER TABLE gym_memberships
  ALTER COLUMN receipt_id TYPE VARCHAR(120) USING receipt_id::text;

ALTER TABLE gym_bookings
  ALTER COLUMN receipt_id TYPE VARCHAR(120) USING receipt_id::text;

ALTER TABLE gym_payments
  ALTER COLUMN receipt_id TYPE VARCHAR(120) USING receipt_id::text;
