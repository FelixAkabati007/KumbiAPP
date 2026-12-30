-- Segregate guest retail Folio amenities from internal Housekeeping/Maintenance consumables
ALTER TABLE public.inventory
  ADD COLUMN IF NOT EXISTS is_guest_folio_item BOOLEAN NOT NULL DEFAULT false;

-- Helpful partial index for Folio "Other" supply queries
CREATE INDEX IF NOT EXISTS idx_inventory_guest_folio_supplies
  ON public.inventory (department_scope, name)
  WHERE LOWER(COALESCE(category, '')) = 'supply'
    AND COALESCE(is_guest_folio_item, false) = true;
