-- Idempotently re-link orphaned Jollof Rice recipe steps from deleted menu UUID
-- to the active "Special Jollof Rice With Chicken" menu item if it currently has no steps.
DO $$
DECLARE
  v_orphaned_menu_id UUID := '9bbe0d32-b162-45e6-a6a6-d63237412a59';
  v_target_menu_id   UUID := '083f2dad-b00a-47f7-b519-863199ae74e1';
  v_target_exists    BOOLEAN;
  v_target_has_steps BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM menu_items WHERE id = v_target_menu_id
  ) INTO v_target_exists;

  SELECT EXISTS (
    SELECT 1 FROM recipe_steps WHERE menu_item_id = v_target_menu_id
  ) INTO v_target_has_steps;

  IF v_target_exists AND NOT v_target_has_steps THEN
    UPDATE recipe_steps
       SET menu_item_id = v_target_menu_id
     WHERE menu_item_id = v_orphaned_menu_id;
  END IF;
END $$;
