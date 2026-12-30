-- Admin Role Audit Cleanup Migration
-- 1. Normalize restaurant_profile.restaurant_name whitespace (remove double/trailing spaces)
-- 2. Backfill missing staff_profiles row(s) for active users (e.g. staff@kumbisaly.com)
-- 3. Seed Service Staff Shift into work_schedules if missing so / and /settings?tab=staff stay in parity

BEGIN;

UPDATE restaurant_profile
SET restaurant_name = REGEXP_REPLACE(TRIM(restaurant_name), '\s+', ' ', 'g'),
    updated_at = NOW()
WHERE id = 1
  AND restaurant_name IS DISTINCT FROM REGEXP_REPLACE(TRIM(restaurant_name), '\s+', ' ', 'g');

INSERT INTO staff_profiles (
  user_id,
  first_name,
  last_name,
  business_email,
  department,
  position,
  job_classification,
  employment_status,
  is_active,
  password_hash,
  manager_scope,
  event_scope
)
SELECT
  u.id,
  COALESCE(NULLIF(SPLIT_PART(TRIM(COALESCE(u.name, u.email)), ' ', 1), ''), 'System') AS first_name,
  CASE
    WHEN POSITION(' ' IN TRIM(COALESCE(u.name, ''))) > 0
      THEN COALESCE(NULLIF(TRIM(SUBSTRING(TRIM(u.name) FROM POSITION(' ' IN TRIM(u.name)) + 1)), ''), 'Staff')
    ELSE 'Staff'
  END AS last_name,
  LOWER(TRIM(u.email)) AS business_email,
  CASE
    WHEN u.role::text = 'admin' THEN 'Administration'
    WHEN u.role::text = 'manager' THEN 'Management'
    WHEN u.role::text = 'finance' THEN 'Finance'
    WHEN u.role::text = 'operationsManager' THEN 'Operations'
    WHEN u.role::text IN ('hotelManager', 'frontDesk', 'housekeeping') THEN 'Hotel'
    ELSE 'Restaurant'
  END AS department,
  CASE
    WHEN u.role::text = 'admin' THEN 'System Administrator'
    WHEN u.role::text = 'manager' THEN 'General Manager'
    WHEN u.role::text = 'finance' THEN 'Finance Officer'
    WHEN u.role::text = 'operationsManager' THEN 'Operations Manager'
    WHEN u.role::text = 'hotelManager' THEN 'Hotel Manager'
    WHEN u.role::text = 'restaurantManager' THEN 'Restaurant Manager'
    WHEN u.role::text = 'frontDesk' THEN 'Receptionist'
    WHEN u.role::text = 'restaurantFrontDesk' THEN 'Restaurant Front Desk / POS'
    WHEN u.role::text = 'housekeeping' THEN 'Housekeeping'
    WHEN u.role::text = 'kitchen' THEN 'Chef'
    WHEN u.role::text = 'waiterWaitress' THEN 'Waiter/Waitress'
    ELSE 'Staff'
  END AS position,
  CASE
    WHEN u.role::text = 'finance' THEN 'accountsFinance'
    WHEN u.role::text = 'operationsManager' THEN 'operations'
    WHEN u.role::text IN ('frontDesk', 'hotelManager') THEN 'reception'
    WHEN u.role::text = 'restaurantFrontDesk' THEN 'restaurantPos'
    WHEN u.role::text = 'waiterWaitress' THEN 'waiterWaitress'
    WHEN u.role::text = 'kitchen' THEN 'chef'
    WHEN u.role::text = 'housekeeping' THEN 'housekeeping'
    ELSE 'other'
  END AS job_classification,
  CASE WHEN COALESCE(u.is_active, true) THEN 'active' ELSE 'terminated' END AS employment_status,
  COALESCE(u.is_active, true) AS is_active,
  COALESCE(NULLIF(u.password_hash, ''), '!unusable') AS password_hash,
  CASE
    WHEN u.role::text IN ('hotelManager', 'frontDesk', 'housekeeping') THEN 'hotel'
    WHEN u.role::text IN ('restaurantManager', 'restaurantFrontDesk', 'waiterWaitress', 'kitchen') THEN 'restaurant'
    WHEN u.role::text = 'operationsManager' THEN 'operations'
    WHEN u.role::text = 'staff' THEN 'staff'
    ELSE 'general'
  END AS manager_scope,
  'restaurant' AS event_scope
FROM users u
WHERE NOT EXISTS (
  SELECT 1
  FROM staff_profiles sp
  WHERE sp.user_id = u.id
     OR LOWER(sp.business_email) = LOWER(TRIM(u.email))
);

INSERT INTO work_schedules (
  name,
  job_classification,
  department,
  shift_period,
  start_time,
  end_time,
  reminder_minutes,
  timezone,
  is_active
)
SELECT
  'Service Staff Shift',
  'Staff',
  'Restaurant',
  'standard',
  '08:00:00'::time,
  '17:00:00'::time,
  20,
  'Africa/Accra',
  true
WHERE NOT EXISTS (
  SELECT 1
  FROM work_schedules
  WHERE LOWER(TRIM(job_classification)) = 'staff'
);

COMMIT;
