-- Add guest/folio selling price column on inventory items (used by Hotel Operations / Shared supplies)
ALTER TABLE public.inventory
  ADD COLUMN IF NOT EXISTS selling_price NUMERIC(12, 2);
