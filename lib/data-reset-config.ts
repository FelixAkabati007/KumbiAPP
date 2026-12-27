export type DataResetGroupId =
  | "pos_restaurant"
  | "hotel_reservations"
  | "events"
  | "gym"
  | "finance_maintenance"
  | "workforce_payroll"
  | "inventory_activity"
  | "comms_logs";

export type DataResetPresetId =
  | "go_live"
  | "sales_hospitality"
  | "workforce_payroll"
  | "custom";

export interface DataResetGroupDefinition {
  id: DataResetGroupId;
  label: string;
  description: string;
  tables: readonly string[];
  recommendedInGoLive: boolean;
}

export const ONE_TIME_REFUNDREQUESTS_SETTING_KEY =
  "data_reset_refundrequests_one_time_consumed";

export const CORE_PRESERVED_TABLES = [
  "users",
  "staff_profiles",
  "deleted_staff_accounts",
  "attendance_feature_permissions",
  "work_schedules",
  "compensation_profiles",
  "audit_logs",
  "staff_audit_logs",
  "refund_audit_logs",
  "inventory_top_up_audit",
  "inventory_unit_migration_audit",
  "categories",
  "gym_plans",
  "inventory",
  "inventory_item_uoms",
  "housekeeping_supply_kits",
  "menu_items",
  "menu_change_events",
  "recipe_ingredients",
  "recipe_steps",
  "reward_catalog",
  "rooms",
  "room_types",
  "settings",
  "system_settings",
  "settings_change_log",
  "system_state",
  "canonical_clock_config",
  "feature_toggles",
  "restaurant_profile",
  "software_updates",
] as const;

export const DATA_RESET_GROUPS: readonly DataResetGroupDefinition[] = [
  {
    id: "pos_restaurant",
    label: "Restaurant, POS, Kitchen & Receipts",
    description:
      "Clears orders, kitchen prep queue, discounts, POS transactions, refund requests, and receipts while keeping menus & recipes.",
    tables: [
      "order_items",
      "order_idempotency_keys",
      "kitchen_orderitems",
      "discount_applications",
      "refund_requests",
      "canonical_receipt_print_attempts",
      "canonical_receipts",
      "transaction_logs",
      "transactions",
      "salesdata",
      "kitchenorders",
      "orders",
    ],
    recommendedInGoLive: true,
  },
  {
    id: "hotel_reservations",
    label: "Hotel Reservations, Folios, VIP Waivers & Housekeeping",
    description:
      "Clears guest stays, folios, hotel receipts, room change logs, VIP authorizations, and housekeeping tasks while preserving room types & room definitions.",
    tables: [
      "complimentary_authorization_audit",
      "complimentary_authorization_usage",
      "complimentary_authorizations",
      "reservation_cancellations",
      "reservation_room_changes",
      "guest_folio_items",
      "guest_folios",
      "hotel_receipts",
      "hotel_activity_ledger",
      "housekeeping_tasks",
      "reservations",
      "booking_groups",
      "guests",
    ],
    recommendedInGoLive: true,
  },
  {
    id: "events",
    label: "Events, Quotes & Catering",
    description:
      "Clears event bookings, quotes, quote audits, event payments, event refunds, staff assignments, tasks, and handover logs.",
    tables: [
      "event_quote_items",
      "event_quote_status_audit",
      "event_quotes",
      "event_payments",
      "event_refund_requests",
      "event_staff_assignments",
      "event_tasks",
      "event_handover_audit",
      "events",
    ],
    recommendedInGoLive: true,
  },
  {
    id: "gym",
    label: "Gym Bookings, Memberships & Payments",
    description:
      "Clears gym members, active memberships, session bookings, payments, and gym refunds while preserving Gym Plans.",
    tables: [
      "gym_refund_requests",
      "gym_payments",
      "gym_bookings",
      "gym_memberships",
      "gym_members",
    ],
    recommendedInGoLive: true,
  },
  {
    id: "finance_maintenance",
    label: "Finance Ledger, Expenses & Maintenance Tickets",
    description:
      "Clears canonical financial ledger, operational reconciliation, repair/operating expenses, expense approvals, and maintenance tickets.",
    tables: [
      "canonical_financial_ledger",
      "operational_reconciliation",
      "expense_approvals",
      "expenses",
      "maintenance_tickets",
    ],
    recommendedInGoLive: true,
  },
  {
    id: "workforce_payroll",
    label: "Attendance, Points, Rewards & Payroll Runs",
    description:
      "Clears attendance logs, leave/permission requests, shift runs, performance points, reward claims, and payroll runs while keeping staff profiles & salary templates.",
    tables: [
      "attendance_adjustments",
      "attendance_exceptions",
      "attendance_permission_requests",
      "attendance_policy_events",
      "attendance_logs",
      "attendance_records",
      "leave_requests",
      "staff_schedule_assignments",
      "staff_shifts",
      "staff_termination_cases",
      "staff_reward_claims",
      "performance_events",
      "payroll_deductions",
      "payroll_records",
      "payroll_runs",
      "payroll",
    ],
    recommendedInGoLive: true,
  },
  {
    id: "inventory_activity",
    label: "Inventory Stock Movements & Variances",
    description:
      "Clears stock movement history, inventory events, and variance reports while preserving inventory items, UOMs, and standard housekeeping kits.",
    tables: ["inventory_movements", "inventory_events", "inventory_variances"],
    recommendedInGoLive: true,
  },
  {
    id: "comms_logs",
    label: "Complaints, Announcements & Notification Queue",
    description:
      "Clears guest/staff complaints, announcement banners, notifications, delivery logs, and outbox events.",
    tables: [
      "complaint_messages",
      "complaints",
      "announcements",
      "notification_logs",
      "notifications",
      "operational_outbox",
      "system_events",
    ],
    recommendedInGoLive: true,
  },
] as const;

export const DATA_RESET_PRESETS: ReadonlyArray<{
  id: Exclude<DataResetPresetId, "custom">;
  label: string;
  summary: string;
  groups: readonly DataResetGroupId[];
  resetRoomsToAvailable: boolean;
  zeroInventoryQuantities: boolean;
}> = [
  {
    id: "go_live",
    label: "Recommended Go-Live Reset (All Transactional Data)",
    summary:
      "Clears all test/operational transactions across POS, Hotel, Events, Gym, Finance, Workforce & Inventory logs while preserving accounts, menus, stock levels, rooms, settings, and audit logs.",
    groups: [
      "pos_restaurant",
      "hotel_reservations",
      "events",
      "gym",
      "finance_maintenance",
      "workforce_payroll",
      "inventory_activity",
      "comms_logs",
    ],
    resetRoomsToAvailable: true,
    zeroInventoryQuantities: false,
  },
  {
    id: "sales_hospitality",
    label: "Guest Revenue Reset (POS, Hotel, Events & Gym Only)",
    summary:
      "Clears restaurant orders, hotel bookings, events, and gym activity while keeping Finance expenses, Maintenance tickets, Attendance, and Payroll intact.",
    groups: ["pos_restaurant", "hotel_reservations", "events", "gym"],
    resetRoomsToAvailable: true,
    zeroInventoryQuantities: false,
  },
  {
    id: "workforce_payroll",
    label: "Workforce & Payroll Cycle Reset",
    summary:
      "Clears attendance check-ins, leave requests, performance points, reward claims, and payroll runs while preserving all guest, POS, and Finance records.",
    groups: ["workforce_payroll"],
    resetRoomsToAvailable: false,
    zeroInventoryQuantities: false,
  },
];

export const ALL_RESETTABLE_TABLES = Array.from(
  new Set(DATA_RESET_GROUPS.flatMap((group) => group.tables)),
);
