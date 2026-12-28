-- Fix Fresh tilapia yield conversion (1 whole tilapia unit = 0.35 kg culinary portion)
-- so "Plain Rice With Grilled Tilapia" deducts cleanly without unit mismatch,
-- and trim trailing whitespace on menu_items.name where present.

BEGIN;

UPDATE inventory
SET
  chef_yield_per_stock_unit = COALESCE(NULLIF(chef_yield_per_stock_unit, 0), 0.35),
  recipe_unit = COALESCE(NULLIF(TRIM(recipe_unit), ''), 'kg'),
  last_updated = NOW()
WHERE id = '1823e6ec-2c21-4392-afac-4649c3245e43'
  AND LOWER(unit) = 'unit';

UPDATE menu_items
SET name = TRIM(name)
WHERE name <> TRIM(name);

COMMIT;
