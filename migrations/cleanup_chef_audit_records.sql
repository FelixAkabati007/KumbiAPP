-- Clean up Chef & Kitchen Neon database inconsistencies found during system audit:
-- 1. Disambiguate duplicate 'Pepper' inventory item names by SKU
UPDATE inventory
   SET name = 'Pepper (Black)', last_updated = NOW()
 WHERE id = '3d9692e3-611e-4b8c-9569-aab17724abc0'
   AND name = 'Pepper'
   AND NOT EXISTS (SELECT 1 FROM inventory WHERE name = 'Pepper (Black)');

UPDATE inventory
   SET name = 'Pepper (Red)', last_updated = NOW()
 WHERE id = 'a7f82502-c365-4f22-b8d3-2a1f49bac9bd'
   AND name = 'Pepper'
   AND NOT EXISTS (SELECT 1 FROM inventory WHERE name = 'Pepper (Red)');

-- 2. Fix double space in Chef schedule name
UPDATE work_schedules
   SET name = 'Chef Weekly Schedule', updated_at = NOW()
 WHERE id = '9056c471-3c79-4f47-966f-23cf821316da'
   AND name = 'Chef  Weekly Schedule';

-- 3. Split placeholder last_name on Esther Aloah's staff_profiles record
UPDATE staff_profiles
   SET first_name = 'Esther',
       last_name = 'Aloah',
       updated_at = NOW()
 WHERE id = '25d0f7b2-8ef4-41df-ac88-b7a3dd483dd6'
   AND first_name = 'Esther Aloah'
   AND last_name = 'Staff';

-- 4. Remove orphaned recipe_steps referencing deleted menu items
DELETE FROM recipe_steps
 WHERE NOT EXISTS (
   SELECT 1 FROM menu_items mi WHERE mi.id = recipe_steps.menu_item_id
 );

-- 5. Add preparation steps for active dishes currently missing recipe_steps
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM menu_items WHERE id = 'da848ac6-8a9b-44e3-b4db-ff8122103dee')
     AND NOT EXISTS (SELECT 1 FROM recipe_steps WHERE menu_item_id = 'da848ac6-8a9b-44e3-b4db-ff8122103dee') THEN
    INSERT INTO recipe_steps (menu_item_id, step_number, instruction, duration_minutes) VALUES
      ('da848ac6-8a9b-44e3-b4db-ff8122103dee', 1, 'Clean chicken portion and marinate with blended garlic, onions, and seasoning.', 10),
      ('da848ac6-8a9b-44e3-b4db-ff8122103dee', 2, 'Wash measured rice and steam in salted water until tender and fluffy.', 20),
      ('da848ac6-8a9b-44e3-b4db-ff8122103dee', 3, 'Grill or pan-sear seasoned chicken until golden and cooked through cleanly.', 18),
      ('da848ac6-8a9b-44e3-b4db-ff8122103dee', 4, 'Plate steamed plain rice hot with chicken, sliced onions, and side sauce.', 3);
  END IF;

  IF EXISTS (SELECT 1 FROM menu_items WHERE id = 'b3559f65-b9fd-4bd0-ad2f-069ec27eafba')
     AND NOT EXISTS (SELECT 1 FROM recipe_steps WHERE menu_item_id = 'b3559f65-b9fd-4bd0-ad2f-069ec27eafba') THEN
    INSERT INTO recipe_steps (menu_item_id, step_number, instruction, duration_minutes) VALUES
      ('b3559f65-b9fd-4bd0-ad2f-069ec27eafba', 1, 'Scale and score fresh tilapia; rub thoroughly with garlic, onions, pepper, and seasoning.', 15),
      ('b3559f65-b9fd-4bd0-ad2f-069ec27eafba', 2, 'Wash measured rice and steam gently over low heat until grains separate cleanly.', 20),
      ('b3559f65-b9fd-4bd0-ad2f-069ec27eafba', 3, 'Charcoal-grill marinated tilapia, turning evenly until skin is crisp and flesh flakes cleanly.', 25),
      ('b3559f65-b9fd-4bd0-ad2f-069ec27eafba', 4, 'Serve grilled tilapia hot alongside steamed plain rice, onion garnish, and pepper sauce.', 3);
  END IF;
END $$;
