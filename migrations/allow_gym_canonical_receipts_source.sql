-- Allow 'gym' as a canonical_receipts.source alongside restaurant, hotel, and event.
ALTER TABLE canonical_receipts
  DROP CONSTRAINT IF EXISTS canonical_receipts_source_check;

ALTER TABLE canonical_receipts
  ADD CONSTRAINT canonical_receipts_source_check
  CHECK (source IN ('restaurant', 'hotel', 'event', 'gym'));
