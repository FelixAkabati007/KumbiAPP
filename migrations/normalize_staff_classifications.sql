-- Normalize drifted staff_profiles.department, job_classification, and manager_scope
-- to align with users.role defaults while preserving custom position titles where appropriate.

BEGIN;

UPDATE staff_profiles sp
SET
  department = CASE
    WHEN u.role::text = 'admin' AND sp.department IN ('IT', 'Finance', 'Other') THEN 'Administration'
    WHEN u.role::text = 'manager' THEN 'Management'
    WHEN u.role::text IN ('hotelManager', 'frontDesk', 'housekeeping') THEN 'Hotel'
    WHEN u.role::text IN ('restaurantManager', 'restaurantFrontDesk', 'waiterWaitress', 'kitchen', 'staff') THEN 'Restaurant'
    WHEN u.role::text = 'operationsManager' THEN 'Operations'
    WHEN u.role::text = 'finance' THEN 'Finance'
    ELSE sp.department
  END,
  position = CASE
    WHEN u.role::text = 'manager' AND LOWER(TRIM(sp.position)) = 'management' THEN 'General Manager'
    WHEN u.role::text = 'frontDesk' AND LOWER(TRIM(sp.position)) = 'reception' THEN 'Receptionist'
    WHEN u.role::text = 'admin' AND LOWER(TRIM(sp.business_email)) = 'founder@kumbiapp.com' AND sp.department = 'Finance' THEN 'System Administrator'
    ELSE sp.position
  END,
  job_classification = CASE
    WHEN u.role::text = 'admin' THEN
      CASE
        WHEN LOWER(TRIM(COALESCE(sp.job_classification, ''))) IN ('other', 'operations') THEN LOWER(TRIM(sp.job_classification))
        ELSE 'other'
      END
    WHEN u.role::text = 'manager' THEN
      CASE
        WHEN LOWER(TRIM(COALESCE(sp.job_classification, ''))) IN ('operations', 'other') THEN LOWER(TRIM(sp.job_classification))
        ELSE 'operations'
      END
    WHEN u.role::text = 'hotelManager' THEN
      CASE
        WHEN LOWER(TRIM(COALESCE(sp.job_classification, ''))) IN ('reception', 'housekeeping', 'operations') THEN LOWER(TRIM(sp.job_classification))
        ELSE 'reception'
      END
    WHEN u.role::text = 'restaurantManager' THEN
      CASE
        WHEN LOWER(TRIM(COALESCE(sp.job_classification, ''))) IN ('restaurantpos', 'waiterwaitress', 'chef', 'operations') THEN
          CASE LOWER(TRIM(sp.job_classification))
            WHEN 'restaurantpos' THEN 'restaurantPos'
            WHEN 'waiterwaitress' THEN 'waiterWaitress'
            ELSE LOWER(TRIM(sp.job_classification))
          END
        ELSE 'restaurantPos'
      END
    WHEN u.role::text = 'operationsManager' THEN
      CASE
        WHEN LOWER(TRIM(COALESCE(sp.job_classification, ''))) IN ('operations', 'security', 'labour', 'other') THEN LOWER(TRIM(sp.job_classification))
        ELSE 'operations'
      END
    WHEN u.role::text = 'finance' THEN 'accountsFinance'
    WHEN u.role::text = 'kitchen' THEN 'chef'
    WHEN u.role::text = 'frontDesk' THEN 'reception'
    WHEN u.role::text = 'restaurantFrontDesk' THEN 'restaurantPos'
    WHEN u.role::text = 'waiterWaitress' THEN 'waiterWaitress'
    WHEN u.role::text = 'housekeeping' THEN 'housekeeping'
    ELSE 'other'
  END,
  manager_scope = CASE
    WHEN u.role::text = 'admin' THEN 'general'
    WHEN u.role::text = 'manager' AND sp.manager_scope IN ('general', 'hotel', 'restaurant', 'events') THEN sp.manager_scope
    WHEN u.role::text = 'manager' THEN 'general'
    WHEN u.role::text IN ('hotelManager', 'frontDesk', 'housekeeping') THEN 'hotel'
    WHEN u.role::text IN ('restaurantManager', 'waiterWaitress') THEN
      CASE WHEN u.role::text = 'restaurantManager' AND sp.manager_scope IN ('restaurant', 'events') THEN sp.manager_scope
           WHEN u.role::text = 'waiterWaitress' AND sp.manager_scope IN ('restaurant', 'staff') THEN sp.manager_scope
           ELSE 'restaurant'
      END
    WHEN u.role::text IN ('restaurantFrontDesk', 'kitchen') THEN 'restaurant'
    WHEN u.role::text = 'operationsManager' AND sp.manager_scope IN ('general', 'events', 'operations') THEN sp.manager_scope
    WHEN u.role::text = 'operationsManager' THEN 'operations'
    WHEN u.role::text = 'finance' THEN 'general'
    WHEN u.role::text = 'staff' AND sp.manager_scope IN ('staff', 'restaurant') THEN sp.manager_scope
    WHEN u.role::text = 'staff' THEN 'staff'
    ELSE sp.manager_scope
  END,
  updated_at = NOW()
FROM users u
WHERE sp.user_id = u.id;

COMMIT;
