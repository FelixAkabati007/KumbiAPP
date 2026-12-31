// Role definitions and permissions for the Hospitality Management System
export type UserRole =
  | "admin"
  | "manager"
  | "hotelManager"
  | "restaurantManager"
  | "operationsManager"
  | "finance"
  | "staff"
  | "kitchen"
  | "frontDesk"
  | "restaurantFrontDesk"
  | "waiterWaitress"
  | "housekeeping";

export const managementRoles: UserRole[] = ["admin", "manager", "restaurantManager", "hotelManager", "finance", "operationsManager"];

export const roleOptions: { value: UserRole; label: string; description: string }[] = [
  { value: "staff", label: "Staff", description: "Operational staff access; duties are defined by the access profile." },
  { value: "kitchen", label: "Chef", description: "Prepare and complete kitchen orders with limited operational stock visibility." },
  { value: "frontDesk", label: "Reception", description: "Manage reservations, check-in/out, guest folios, and hotel front-desk service." },
  { value: "restaurantFrontDesk", label: "Front Desk (Restaurant)", description: "Open restaurant service, manage table orders, cashier handoff, and guest service." },
  { value: "waiterWaitress", label: "Waiter/Waitress", description: "Manage assigned tables, enter orders, and update service status." },
  { value: "housekeeping", label: "Housekeeping", description: "Manage room-cleaning tasks and housekeeping status." },
  { value: "finance", label: "Finance", description: "Review payments, expenses, payroll, refunds, and financial reports." },
  { value: "operationsManager", label: "Operations Manager", description: "Coordinate maintenance and operational tasks across departments." },
  { value: "hotelManager", label: "Hotel Manager", description: "Manage hotel rooms, reservations, reception, housekeeping, and hotel performance." },
  { value: "restaurantManager", label: "Restaurant Manager", description: "Manage restaurant service, kitchen production, orders, menu, and inventory." },
  { value: "manager", label: "General Manager", description: "Supervise hotel and restaurant operations and approve cross-department decisions." },
  { value: "admin", label: "Admin", description: "Manage system settings, staff access, and administrative controls." },
];

export const roleDisplayNames: Record<UserRole, string> = {
  admin: "Administrator",
  manager: "General Manager",
  hotelManager: "Hotel Manager",
  restaurantManager: "Restaurant Manager",
  operationsManager: "Operations Manager",
  finance: "Finance Manager",
  staff: "Staff",
  kitchen: "Chef",
  frontDesk: "Reception",
  restaurantFrontDesk: "Front Desk (Restaurant)",
  waiterWaitress: "Waiter/Waitress",
  housekeeping: "Housekeeping",
};

export function getRoleDisplayName(role: UserRole | string): string {
  return roleDisplayNames[role as UserRole] || "Unknown role";
}

/** Roles allowed to increase stock through the controlled top-up transaction. */
export const inventoryTopUpRoles: readonly UserRole[] = ["admin", "restaurantManager", "manager", "kitchen", "frontDesk"];

export function canTopUpInventory(role?: string | null): boolean {
  return Boolean(role && inventoryTopUpRoles.includes(role as UserRole));
}

/** Roles authorized to approve, reject, or process/confirm customer refunds. */
export const refundConfirmationRoles: readonly UserRole[] = [
  "admin",
  "manager",
  "hotelManager",
  "restaurantManager",
];

export function canConfirmRefund(role?: string | null): boolean {
  return Boolean(role && refundConfirmationRoles.includes(role as UserRole));
}

/** Roles authorized to review, approve (write off), or reject inventory stock issue variance reports. */
export const inventoryVarianceReviewRoles: readonly UserRole[] = ["admin", "manager", "restaurantManager"];

export function canReviewInventoryVariance(role?: string | null): boolean {
  return Boolean(role && inventoryVarianceReviewRoles.includes(role as UserRole));
}

/** Chefs may edit recipe ingredients, but not create/edit/delete menu items. */
export function canEditRecipes(role?: string | null): boolean {
  return role === "admin" || role === "restaurantManager" || role === "manager" || role === "kitchen";
}

export type StaffClassification =
  | "reception"
  | "restaurantPos"
  | "waiterWaitress"
  | "chef"
  | "housekeeping"
  | "security"
  | "labour"
  | "operations"
  | "accountsFinance"
  | "other";

export const STAFF_DEPARTMENTS = [
  "Administration",
  "Management",
  "Hotel",
  "Restaurant",
  "Finance",
  "Operations",
] as const;

export type StaffDepartment = (typeof STAFF_DEPARTMENTS)[number];

export const staffClassificationOptions: { value: StaffClassification; label: string; department: StaffDepartment; description: string }[] = [
  { value: "reception", label: "Reception", department: "Hotel", description: "Hotel guest reception, reservations, check-in, and check-out." },
  { value: "restaurantPos", label: "Restaurant Front Desk / POS", department: "Restaurant", description: "Restaurant POS, order entry, cashier, and payment handling." },
  { value: "waiterWaitress", label: "Waiter/Waitress", department: "Restaurant", description: "Serve food, manage tables, and update served orders." },
  { value: "chef", label: "Chef", department: "Restaurant", description: "Prepare and complete kitchen orders." },
  { value: "housekeeping", label: "Housekeeping", department: "Hotel", description: "Manage room-cleaning tasks and housekeeping status." },
  { value: "security", label: "Security", department: "Operations", description: "Security and site coverage." },
  { value: "labour", label: "Labourer", department: "Operations", description: "General labour and operational support." },
  { value: "operations", label: "Operations", department: "Operations", description: "Cross-department operational coordination." },
  { value: "accountsFinance", label: "Accounts/Finance", department: "Finance", description: "Payments, accounting, payroll, and statutory reporting." },
  { value: "other", label: "Other", department: "Administration", description: "Administrative, IT, or configurable staff classification." },
];

const classificationLabels: Record<StaffClassification, string> = {
  reception: "Reception",
  restaurantPos: "Restaurant Front Desk / POS",
  waiterWaitress: "Waiter/Waitress",
  chef: "Chef",
  housekeeping: "Housekeeping",
  security: "Security",
  labour: "Labourer",
  operations: "Operations",
  accountsFinance: "Accounts/Finance",
  other: "Other",
};

export function normalizeStaffClassification(value?: string | null): StaffClassification {
  const normalized = value?.trim().toLowerCase().replace(/[\s/-]+/g, "_");
  if (["reception", "frontdesk", "front_desk"].includes(normalized ?? "")) return "reception";
  if (["restaurantpos", "restaurant_pos", "restaurant_front_desk", "pos", "cashier"].includes(normalized ?? "")) return "restaurantPos";
  if (["waiterwaitress", "waiter", "waitress", "waiter_waitress", "server"].includes(normalized ?? "")) return "waiterWaitress";
  if (normalized === "chef" || normalized === "kitchen") return "chef";
  if (normalized === "housekeeping") return "housekeeping";
  if (normalized === "security") return "security";
  if (normalized === "labour" || normalized === "labor" || normalized === "labourer") return "labour";
  if (normalized === "operations" || normalized === "operations_manager" || normalized === "management") return "operations";
  if (["accountsfinance", "accounts_finance", "accounts", "finance"].includes(normalized ?? "")) return "accountsFinance";
  return "other";
}

export function getStaffClassificationLabel(value?: string | null): string {
  return classificationLabels[normalizeStaffClassification(value)];
}

export function getClassificationDepartment(value?: string | null): StaffDepartment {
  const classification = normalizeStaffClassification(value);
  if (classification === "reception" || classification === "housekeeping") return "Hotel";
  if (classification === "restaurantPos" || classification === "waiterWaitress" || classification === "chef") return "Restaurant";
  if (classification === "accountsFinance") return "Finance";
  if (classification === "other") return "Administration";
  return "Operations";
}

export type AppSection =
  | "pos"
  | "kitchen"
  | "orderBoard"
  | "menu"
  | "inventory"
  | "reports"
  | "finance"
  | "payments"
  | "receipt"
  | "system"
  | "refunds"
  | "rooms"
  | "reservations"
  | "checkIn"
  | "checkOut"
  | "housekeeping"
  | "maintenance"
  | "operations"
  | "guestFolio"
  | "events"
  | "eventPricing"
  | "gym"
  | "gymPricing";

export type CrudAction = "view" | "create" | "edit" | "delete" | "manage" | "approve" | "administer";
export type OperationalScope = "hotel" | "restaurant" | "general" | "events" | "staff" | "operations";

export const operationalScopeOptions: { value: OperationalScope; label: string; description: string }[] = [
  { value: "general", label: "All operations", description: "Cross-department access within the assigned authority." },
  { value: "hotel", label: "Hotel", description: "Rooms, reservations, reception, housekeeping, and hotel reporting." },
  { value: "restaurant", label: "Restaurant", description: "POS, orders, kitchen, menu, inventory, and restaurant reporting." },
  { value: "events", label: "Events", description: "Event planning and event pricing without finance or guest-management access." },
  { value: "staff", label: "Staff", description: "Assigned staff duties and day-to-day operational work." },
  { value: "operations", label: "Operations Manager", description: "Cross-functional operations, workforce coordination, and operational oversight." },
];

export type RoleCapability = Partial<Record<CrudAction, boolean>>;

export const roleOperationalScopes: Record<UserRole, OperationalScope[]> = {
  admin: ["general", "hotel", "restaurant", "events"],
  manager: ["general", "hotel", "restaurant", "events"],
  hotelManager: ["hotel"],
  restaurantManager: ["restaurant", "events"],
  operationsManager: ["general", "events", "operations"],
  finance: ["general"],
  staff: ["staff", "restaurant"],
  kitchen: ["staff", "restaurant"],
  frontDesk: ["hotel"],
  restaurantFrontDesk: ["restaurant"],
  waiterWaitress: ["restaurant", "staff"],
  housekeeping: ["hotel"],
};

export const classificationRoleHints: Record<StaffClassification, UserRole[]> = {
  reception: ["frontDesk", "hotelManager", "manager", "admin"],
  restaurantPos: ["restaurantFrontDesk", "restaurantManager", "manager", "admin"],
  waiterWaitress: ["waiterWaitress", "restaurantManager", "manager", "admin"],
  chef: ["kitchen", "restaurantManager", "manager", "admin"],
  housekeeping: ["housekeeping", "hotelManager", "manager", "admin"],
  security: ["operationsManager", "manager", "admin"],
  labour: ["operationsManager", "manager", "admin"],
  operations: ["operationsManager", "manager", "admin"],
  accountsFinance: ["finance", "manager", "admin"],
  other: ["staff", "manager", "admin"],
};

export const roleStaffProfileDefaults: Record<
  UserRole,
  {
    department: StaffDepartment;
    position: string;
    jobClassification: StaffClassification;
    operationalScope: OperationalScope;
    allowedClassifications: StaffClassification[];
  }
> = {
  admin: {
    department: "Administration",
    position: "System Administrator",
    jobClassification: "other",
    operationalScope: "general",
    allowedClassifications: ["other", "operations"],
  },
  manager: {
    department: "Management",
    position: "General Manager",
    jobClassification: "operations",
    operationalScope: "general",
    allowedClassifications: ["operations", "other"],
  },
  hotelManager: {
    department: "Hotel",
    position: "Hotel Manager",
    jobClassification: "reception",
    operationalScope: "hotel",
    allowedClassifications: ["reception", "housekeeping", "operations"],
  },
  restaurantManager: {
    department: "Restaurant",
    position: "Restaurant Manager",
    jobClassification: "restaurantPos",
    operationalScope: "restaurant",
    allowedClassifications: ["restaurantPos", "waiterWaitress", "chef", "operations"],
  },
  operationsManager: {
    department: "Operations",
    position: "Operations Manager",
    jobClassification: "operations",
    operationalScope: "operations",
    allowedClassifications: ["operations", "security", "labour", "other"],
  },
  finance: {
    department: "Finance",
    position: "Finance Officer",
    jobClassification: "accountsFinance",
    operationalScope: "general",
    allowedClassifications: ["accountsFinance"],
  },
  staff: {
    department: "Restaurant",
    position: "Staff",
    jobClassification: "other",
    operationalScope: "staff",
    allowedClassifications: ["other", "labour", "security", "waiterWaitress", "reception", "restaurantPos", "housekeeping", "chef"],
  },
  kitchen: {
    department: "Restaurant",
    position: "Chef",
    jobClassification: "chef",
    operationalScope: "restaurant",
    allowedClassifications: ["chef"],
  },
  frontDesk: {
    department: "Hotel",
    position: "Receptionist",
    jobClassification: "reception",
    operationalScope: "hotel",
    allowedClassifications: ["reception"],
  },
  restaurantFrontDesk: {
    department: "Restaurant",
    position: "Restaurant Front Desk / POS",
    jobClassification: "restaurantPos",
    operationalScope: "restaurant",
    allowedClassifications: ["restaurantPos"],
  },
  waiterWaitress: {
    department: "Restaurant",
    position: "Waiter/Waitress",
    jobClassification: "waiterWaitress",
    operationalScope: "restaurant",
    allowedClassifications: ["waiterWaitress"],
  },
  housekeeping: {
    department: "Hotel",
    position: "Housekeeping",
    jobClassification: "housekeeping",
    operationalScope: "hotel",
    allowedClassifications: ["housekeeping"],
  },
};

export function isStaffProfileAlignedWithRole({
  role,
  department,
  classification,
  scope,
}: {
  role: string;
  department?: string | null;
  classification?: string | null;
  scope?: string | null;
}): boolean {
  if (!isUserRole(role)) return false;
  const defaults = roleStaffProfileDefaults[role];
  const normalizedClass = normalizeStaffClassification(classification);
  const deptNorm = String(department ?? "").trim().toLowerCase();
  const expectedDeptNorm = defaults.department.toLowerCase();
  const deptMatches =
    deptNorm === expectedDeptNorm ||
    (role === "admin" && (deptNorm === "administration" || deptNorm === "it" || deptNorm === "operations"));
  const classMatches = defaults.allowedClassifications.includes(normalizedClass);
  const scopeMatches = !scope || roleOperationalScopes[role].includes(scope as OperationalScope);
  return deptMatches && classMatches && scopeMatches;
}

export function getRoleAccessSummary(role: UserRole | string) {
  if (!isUserRole(role)) return null;
  return {
    role,
    label: getRoleDisplayName(role),
    scopes: roleOperationalScopes[role],
    sections: Object.entries(rolePermissions[role])
      .filter(([, allowed]) => allowed)
      .map(([section]) => section as AppSection),
  };
}

export function validateStaffAccessProfile({
  role,
  classification,
  scope,
}: {
  role: string;
  classification?: string | null;
  scope?: string | null;
}) {
  const normalizedRole = isUserRole(role) ? role : null;
  const normalizedClassification = normalizeStaffClassification(classification);
  const normalizedScope = scope as OperationalScope | undefined;
  const errors: string[] = [];

  if (!normalizedRole) errors.push("Select a valid role.");
  if (normalizedScope && !["hotel", "restaurant", "general", "events", "staff", "operations"].includes(normalizedScope)) {
    errors.push("Select a valid operational scope.");
  }
  if (normalizedRole && normalizedScope && !roleOperationalScopes[normalizedRole].includes(normalizedScope)) {
    errors.push(`${getRoleDisplayName(normalizedRole)} cannot be assigned to the ${normalizedScope} scope.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    role: normalizedRole,
    classification: normalizedClassification,
    scope: normalizedScope,
    classificationIsGuidance: Boolean(normalizedRole),
  };
}

/** Traceable least-privilege capability defaults. Section booleans remain the UI visibility contract. */
export const roleCapabilities: Record<
  UserRole,
  Partial<Record<AppSection, RoleCapability>>
> = {
  admin: {
    system: {
      view: true,
      create: true,
      edit: true,
      delete: true,
      manage: true,
    },
  },
  manager: {
    pos: { view: true, create: true, edit: true, delete: false, manage: true },
    kitchen: { view: true, create: true, edit: true, delete: false, manage: true },
    orderBoard: { view: true, create: true, edit: true, delete: false, manage: true },
    menu: { view: true, create: true, edit: true, delete: false, manage: true },
    rooms: { view: true, create: true, edit: true, delete: false, manage: true },
    reservations: { view: true, create: true, edit: true, delete: false, manage: true },
    checkIn: { view: true, create: true, edit: true, delete: false, manage: true },
    checkOut: { view: true, create: true, edit: true, delete: false, manage: true },
    housekeeping: { view: true, create: true, edit: true, delete: false, manage: true },
    maintenance: { view: true, create: true, edit: true, delete: false, manage: true },
    operations: { view: true, create: false, edit: true, delete: false, manage: true },
    events: { view: true, create: true, edit: true, delete: false, manage: true },
    gym: { view: true, create: true, edit: true, delete: false, manage: true },
    refunds: { view: true, create: true, edit: true, delete: false, manage: true },
    payments: { view: true, create: true, edit: true, delete: false, manage: true },
    receipt: { view: true, create: true, edit: false, delete: false, manage: true },
    reports: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    finance: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
  },
  hotelManager: {
    rooms: { view: true, create: true, edit: true, delete: false, manage: true },
    reservations: { view: true, create: true, edit: true, delete: false, manage: true },
    housekeeping: { view: true, create: true, edit: true, delete: false, manage: true },
    maintenance: { view: true, create: true, edit: true, delete: false, manage: true },
    operations: { view: true, create: false, edit: false, delete: false, manage: true },
    checkIn: { view: true, create: true, edit: true, delete: false, manage: true },
    checkOut: { view: true, create: true, edit: true, delete: false, manage: true },
    guestFolio: { view: true, create: true, edit: true, delete: false, manage: true },
    refunds: { view: true, create: true, edit: true, delete: false, manage: true },
    reports: { view: true, create: true, edit: true, delete: false, manage: false },
    gym: { view: true, create: true, edit: true, delete: false, manage: true },
    gymPricing: { view: true, create: true, edit: true, delete: false, manage: true },
  },
  restaurantManager: {
    pos: { view: true, create: true, edit: true, delete: false, manage: true },
    kitchen: { view: true, create: true, edit: true, delete: false, manage: true },
    orderBoard: { view: true, create: true, edit: true, delete: false, manage: true },
    menu: { view: true, create: true, edit: true, delete: false, manage: true },
    inventory: { view: true, create: true, edit: true, delete: false, manage: true },
    reports: { view: true, create: true, edit: true, delete: false, manage: false },
  },
  operationsManager: {
    operations: { view: true, create: false, edit: false, delete: false, manage: true },
    maintenance: { view: true, create: true, edit: true, delete: false, manage: true },
  },
  finance: {
    finance: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    payments: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    refunds: {
      view: true,
      create: true,
      edit: false,
      delete: false,
      manage: false,
    },
  },
  staff: {
    pos: { view: true, create: true, edit: true, delete: false, manage: false },
    orderBoard: { view: true, create: false, edit: true, delete: false, manage: false },
    payments: { view: true, create: true, edit: false, delete: false, manage: false },
    receipt: {
      view: true,
      create: true,
      edit: false,
      delete: false,
      manage: false,
    },
    refunds: {
      view: true,
      create: true,
      edit: false,
      delete: false,
      manage: false,
    },
  },
  kitchen: {
    kitchen: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    menu: { view: true, create: false, edit: false, delete: false, manage: false },
    inventory: { view: true, create: false, edit: true, delete: false, manage: false },
    orderBoard: {
      view: true,
      create: false,
      edit: true,
      delete: false,
      manage: false,
    },
  },
  frontDesk: {
    inventory: { view: true, create: false, edit: true, delete: false, manage: false },
    reservations: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    checkIn: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    checkOut: {
      view: true,
      create: false,
      edit: true,
      delete: false,
      manage: false,
    },
    guestFolio: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    refunds: {
      view: true,
      create: true,
      edit: false,
      delete: false,
      manage: false,
    },
  },
  restaurantFrontDesk: {
    pos: { view: true, create: true, edit: true, delete: false, manage: false },
    orderBoard: { view: true, create: false, edit: true, delete: false, manage: false },
    payments: { view: true, create: true, edit: false, delete: false, manage: false },
    receipt: { view: true, create: true, edit: false, delete: false, manage: false },
    events: { view: true, create: false, edit: false, delete: false, manage: false },
  },
  waiterWaitress: {
    pos: { view: true, create: true, edit: true, delete: false, manage: false },
    orderBoard: { view: true, create: false, edit: true, delete: false, manage: false },
    receipt: { view: true, create: true, edit: false, delete: false, manage: false },
  },
  housekeeping: {
    housekeeping: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    maintenance: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      manage: false,
    },
    rooms: {
      view: true,
      create: false,
      edit: true,
      delete: false,
      manage: false,
    },
  },
};

export const rolePermissions = {
  admin: {
    pos: true,
    kitchen: true,
    orderBoard: true,
    menu: true,
    inventory: true,
    reports: true,
    finance: true,
    payments: true,
    receipt: true,
    system: true,
    refunds: true,
    rooms: true,
    reservations: true,
    checkIn: true,
    checkOut: true,
    housekeeping: true,
    maintenance: true,
    operations: true,
    guestFolio: true,
    events: true,
    eventPricing: true,
    gym: true,
    gymPricing: true,
  },
  operationsManager: {
    pos: false,
    kitchen: false,
    orderBoard: false,
    menu: false,
    inventory: false,
    reports: false,
    finance: false,
    payments: false,
    receipt: false,
    system: false,
    refunds: false,
    rooms: false,
    reservations: false,
    checkIn: false,
    checkOut: false,
    housekeeping: false,
    maintenance: true,
    operations: true,
    guestFolio: false,
    events: true,
    eventPricing: true,
    gym: true,
    gymPricing: true,
  },
  finance: {
    pos: false,
    kitchen: false,
    orderBoard: false,
    menu: false,
    inventory: false,
    reports: true,
    finance: true,
    payments: true,
    receipt: true,
    system: false,
    refunds: true,
    rooms: false,
    reservations: false,
    checkIn: false,
    checkOut: false,
    housekeeping: false,
    maintenance: false,
    operations: false,
    guestFolio: true,
    events: true,
    eventPricing: false,
    gym: true,
    gymPricing: false,
  },
  manager: {
  pos: true,
  kitchen: true,
  orderBoard: true,
  menu: true,
  inventory: true,
  reports: true,
  finance: true,
  payments: true,
  receipt: true,
  system: false,
    refunds: true,
    rooms: true,
    reservations: true,
    checkIn: true,
    checkOut: true,
    housekeeping: true,
    maintenance: true,
    operations: true,
    guestFolio: true,
    events: true,
    eventPricing: true,
    gym: true,
    gymPricing: true,
  },
  kitchen: {
    pos: false,
    kitchen: true,
    orderBoard: true,
    menu: false,
    inventory: true,
    reports: false,
    finance: false,
    payments: false,
    receipt: false,
    system: false,
    refunds: false,
    rooms: false,
    reservations: false,
    checkIn: false,
    checkOut: false,
    housekeeping: false,
    maintenance: false,
    operations: false,
    guestFolio: false,
    events: false,
    eventPricing: false,
    gym: false,
    gymPricing: false,
  },
  staff: {
    pos: true,
    kitchen: false,
    orderBoard: true,
    menu: false,
    inventory: false,
    reports: false,
    finance: false,
    payments: true,
    receipt: true,
    system: false,
    refunds: true,
    rooms: false,
    reservations: false,
    checkIn: false,
    checkOut: false,
    housekeeping: false,
    maintenance: false,
    operations: false,
    guestFolio: false,
    events: false,
    eventPricing: false,
    gym: false,
    gymPricing: false,
  },
  frontDesk: {
    pos: false,
    kitchen: false,
    orderBoard: false,
    menu: false,
    inventory: true,
    reports: false,
    finance: false,
    payments: true,
    receipt: true,
    system: false,
    refunds: true,
    rooms: true,
    reservations: true,
    checkIn: true,
    checkOut: true,
    housekeeping: true,
    maintenance: true,
    operations: false,
    guestFolio: true,
    events: true,
    eventPricing: false,
    gym: true,
    gymPricing: false,
  },
  restaurantFrontDesk: {
    pos: true,
    kitchen: false,
    orderBoard: true,
    menu: false,
    inventory: false,
    reports: false,
    finance: false,
    payments: true,
    receipt: true,
    system: false,
    refunds: false,
    rooms: false,
    reservations: false,
    checkIn: false,
    checkOut: false,
    housekeeping: false,
    maintenance: false,
    operations: false,
    guestFolio: false,
    events: true,
    eventPricing: false,
    gym: false,
    gymPricing: false,
  },
  waiterWaitress: {
    pos: true,
    kitchen: false,
    orderBoard: true,
    menu: false,
    inventory: false,
    reports: false,
    finance: false,
    payments: false,
    receipt: true,
    system: false,
    refunds: false,
    rooms: false,
    reservations: false,
    checkIn: false,
    checkOut: false,
    housekeeping: false,
    maintenance: false,
    operations: false,
    guestFolio: false,
    events: false,
    eventPricing: false,
    gym: false,
    gymPricing: false,
  },
  housekeeping: {
    pos: false,
    kitchen: false,
    orderBoard: false,
    menu: false,
    inventory: false,
    reports: false,
    finance: false,
    payments: false,
    receipt: false,
    system: false,
    refunds: false,
    rooms: true,
    reservations: false,
    checkIn: false,
    checkOut: false,
    housekeeping: true,
    maintenance: true,
    operations: false,
    guestFolio: false,
    events: false,
    eventPricing: false,
    gym: false,
    gymPricing: false,
  },
} as Record<UserRole, Record<AppSection, boolean>>;

rolePermissions.hotelManager = {
  ...rolePermissions.manager,
  pos: false,
  kitchen: false,
  orderBoard: false,
  menu: false,
  inventory: false,
  reports: true,
  finance: false,
  payments: false,
  receipt: false,
  system: false,
  refunds: true,
  rooms: true,
  reservations: true,
  checkIn: true,
  checkOut: true,
  housekeeping: true,
  maintenance: true,
  operations: true,
  guestFolio: true,
  events: false,
  eventPricing: false,
  gym: true,
  gymPricing: true,
};

rolePermissions.restaurantManager = {
  ...rolePermissions.manager,
  operations: false,
  rooms: false,
  reservations: false,
  checkIn: false,
  checkOut: false,
  housekeeping: false,
  maintenance: false,
  guestFolio: false,
  events: false,
  eventPricing: false,
  gym: false,
  gymPricing: false,
};

export type DashboardCategory = "hotel" | "restaurant" | "finance" | "technical" | "administration" | "events" | "gym";

export type RoleDashboardConfig = {
  summary: string;
  focus: string;
  primaryAction: string;
  primaryHref: string;
  categories: DashboardCategory[];
  visibilityNote: string;
};

export const roleDashboardConfig: Record<UserRole, RoleDashboardConfig> = {
  admin: {
    summary: "System control center",
    focus: "Monitor the whole property, access audit tools, and keep permissions safe.",
    primaryAction: "Open system controls",
    primaryHref: "/system",
    categories: ["administration", "hotel", "restaurant", "finance", "technical", "events", "gym"],
    visibilityNote: "Full operational visibility with audited configuration access.",
  },
  manager: {
    summary: "Property command center",
    focus: "Review today’s operations, attendance, approvals, and department performance.",
    primaryAction: "Review operations",
    primaryHref: "/operations",
    categories: ["administration", "hotel", "restaurant", "technical", "finance", "events", "gym"],
    visibilityNote: "Cross-department visibility; sensitive changes remain approval-controlled.",
  },
  hotelManager: {
    summary: "Hotel management center",
    focus: "Coordinate rooms, reservations, reception, housekeeping, and hotel performance.",
    primaryAction: "Open hotel operations",
    primaryHref: "/hotels/rooms",
    categories: ["hotel", "finance", "technical", "gym"],
    visibilityNote: "Hotel operations and approved workforce data only.",
  },
  restaurantManager: {
    summary: "Restaurant management center",
    focus: "Coordinate service, kitchen production, orders, menu, inventory, and restaurant performance.",
    primaryAction: "Open restaurant operations",
    primaryHref: "/pos",
    categories: ["restaurant", "finance"],
    visibilityNote: "Restaurant operations and approved workforce data only.",
  },
  operationsManager: {
    summary: "Operations control center",
    focus: "Resolve maintenance issues, coordinate teams, and keep daily operations moving.",
    primaryAction: "Open operations",
    primaryHref: "/operations",
    categories: ["technical", "events", "gym", "administration"],
    visibilityNote: "Operational and maintenance data only; payroll remains restricted.",
  },
  finance: {
    summary: "Finance and payroll desk",
    focus: "Review approved performance, reconcile payments, and prepare payroll decisions.",
    primaryAction: "Open finance",
    primaryHref: "/finance",
    categories: ["finance", "events", "gym", "administration"],
    visibilityNote: "Financial data and approved performance inputs; no operational editing.",
  },
  staff: {
    summary: "Service workspace",
    focus: "Process assigned orders, keep your register current, and serve guests accurately.",
    primaryAction: "Open Staff Attendance",
    primaryHref: "/staff/attendance",
    categories: ["restaurant"],
    visibilityNote: "Your assigned service work and personal notifications only.",
  },
  kitchen: {
    summary: "Kitchen production desk",
    focus: "Prioritize active orders, update preparation status, and watch relevant stock alerts.",
    primaryAction: "Open kitchen",
    primaryHref: "/kitchen",
    categories: ["restaurant"],
    visibilityNote: "Kitchen and order-board access; guest and payroll data stays private.",
  },
  frontDesk: {
    summary: "Guest arrival desk",
    focus: "Manage arrivals, departures, reservations, rooms, and guest folios.",
    primaryAction: "Open check-in",
    primaryHref: "/hotels/check-in",
    categories: ["hotel", "finance", "technical", "events", "gym"],
    visibilityNote: "Guest-service information needed for the current shift.",
  },
  restaurantFrontDesk: {
    summary: "Restaurant front desk",
    focus: "Open service, coordinate table orders, and support restaurant cashier handoff.",
    primaryAction: "Open POS",
    primaryHref: "/pos",
    categories: ["restaurant", "finance", "events"],
    visibilityNote: "Restaurant service and payment handoff only.",
  },
  waiterWaitress: {
    summary: "Table service workspace",
    focus: "Enter table orders, follow service progress, and close assigned guest receipts.",
    primaryAction: "Open POS",
    primaryHref: "/pos",
    categories: ["restaurant"],
    visibilityNote: "Assigned table-service work only; no menu, inventory, or finance administration.",
  },
  housekeeping: {
    summary: "Room readiness desk",
    focus: "Complete assigned rooms, report maintenance, and keep room status accurate.",
    primaryAction: "Open housekeeping",
    primaryHref: "/hotels/housekeeping",
    categories: ["hotel", "technical"],
    visibilityNote: "Assigned room and maintenance context; no guest financial data.",
  },
};

export function isUserRole(role: string | null | undefined): role is UserRole {
  return typeof role === "string" && role in rolePermissions;
}

export function isAdmin(role: string | null | undefined): boolean {
  return role === "admin";
}

export function hasPermission(
  role: string | null | undefined,
  section: AppSection,
): boolean {
  if (!isUserRole(role)) return false;
  return rolePermissions[role][section] ?? false;
}

export function canPerformAction(
  role: string | null | undefined,
  section: AppSection,
  action: CrudAction,
): boolean {
  if (!isUserRole(role) || !hasPermission(role, section)) return false;
  if (isAdmin(role)) return true;
  return Boolean(roleCapabilities[role]?.[section]?.[action]);
}

export const roleRouteFallbacks: Record<UserRole, string[]> = {
  admin: ["/system", "/operations"], manager: ["/operations", "/events", "/reports"], hotelManager: ["/hotels/rooms", "/hotels/reservations"], restaurantManager: ["/pos", "/kitchen", "/menu"], operationsManager: ["/operations", "/hotels/maintenance"], finance: ["/finance", "/payments", "/reports"], staff: ["/pos", "/receipt"], kitchen: ["/kitchen", "/order-display"], frontDesk: ["/hotels/check-in", "/hotels/reservations"], restaurantFrontDesk: ["/pos", "/receipt"], waiterWaitress: ["/pos", "/receipt"], housekeeping: ["/hotels/housekeeping", "/hotels/maintenance"],
};

export function getDefaultRouteForRole(role: string | null | undefined): string {
  if (!isUserRole(role)) return "/unauthorized";
  return roleRouteFallbacks[role].find((route) => {
    const sectionByRoute: Record<string, AppSection> = { "/system": "system", "/operations": "operations", "/events": "events", "/reports": "reports", "/hotels/rooms": "rooms", "/hotels/reservations": "reservations", "/pos": "pos", "/kitchen": "kitchen", "/menu": "menu", "/finance": "finance", "/payments": "payments", "/receipt": "receipt", "/order-display": "orderBoard", "/hotels/maintenance": "maintenance", "/hotels/check-in": "checkIn", "/hotels/housekeeping": "housekeeping" };
    return Boolean(sectionByRoute[route] && hasPermission(role, sectionByRoute[route]));
  }) ?? "/unauthorized";
}

export function canManageFeatureToggles(
  role: string | null | undefined,
): boolean {
  return isAdmin(role);
}

/**
 * Restaurant Front Desk and Waiter/Waitress have read-only coordination visibility
 * into scheduled events; creating, securing, cancelling, or collecting event funds
 * stays restricted to hotel/event/finance managers and hotel front desk.
 */
export function canManageEvents(role: string | null | undefined): boolean {
  if (!hasPermission(role, "events")) return false;
  return !["restaurantFrontDesk", "waiterWaitress"].includes(String(role));
}

export const ALL_USER_ROLES: readonly UserRole[] = [
  "admin",
  "manager",
  "hotelManager",
  "restaurantManager",
  "operationsManager",
  "finance",
  "staff",
  "kitchen",
  "frontDesk",
  "restaurantFrontDesk",
  "waiterWaitress",
  "housekeeping",
];

export function rolesWithAnySection(...sections: AppSection[]): UserRole[] {
  return ALL_USER_ROLES.filter((role) =>
    sections.some((section) => hasPermission(role, section)),
  );
}

/**
 * Canonical Page Route RBAC Matrix derived directly from rolePermissions.
 * More specific paths are listed before broader prefixes.
 */
export const ROUTE_PERMISSIONS: Record<string, UserRole[]> = {
  "/admin": ["admin"],
  "/sign-up": ["admin"],
  "/signup": ["admin"],
  "/settings": ["admin", "manager"],
  "/pos": rolesWithAnySection("pos"),
  "/kitchen": rolesWithAnySection("kitchen"),
  "/inventory": rolesWithAnySection("inventory"),
  "/reports": rolesWithAnySection("reports"),
  "/finance": rolesWithAnySection("finance"),
  "/expenses": rolesWithAnySection("finance"),
  "/payroll": ["admin", "manager", "finance"],
  "/events": rolesWithAnySection("events"),
  "/menu": ALL_USER_ROLES.filter(
    (role) => hasPermission(role, "menu") || canEditRecipes(role),
  ),
  "/refunds": rolesWithAnySection("refunds"),
  "/order-display": rolesWithAnySection("orderBoard"),
  "/receipt": rolesWithAnySection("receipt"),
  "/payments": rolesWithAnySection("payments"),
  "/system": ["admin", "manager"],
  "/operations": rolesWithAnySection("operations"),
  "/complaints": [...ALL_USER_ROLES],
  "/staff": [...ALL_USER_ROLES],
  "/performance": [...ALL_USER_ROLES],
  "/attendance/reports": [...managementRoles],
  "/attendance": [...ALL_USER_ROLES],
  "/announcements": [...ALL_USER_ROLES],
  "/account": [...ALL_USER_ROLES],
  "/hotel-split-workspace": rolesWithAnySection("reservations", "checkIn", "checkOut", "rooms"),
  "/menu-inventory-split-workspace": ALL_USER_ROLES.filter(
    (role) => (hasPermission(role, "menu") || canEditRecipes(role)) && hasPermission(role, "inventory"),
  ),
  "/split-workspace": rolesWithAnySection("pos", "kitchen", "orderBoard"),
  // Hospitality module routes
  "/hotels/rooms": rolesWithAnySection("rooms"),
  "/hotels/reservations": rolesWithAnySection("reservations"),
  "/hotels/check-in": rolesWithAnySection("checkIn"),
  "/hotels/check-out": rolesWithAnySection("checkOut"),
  "/hotels/housekeeping": rolesWithAnySection("housekeeping"),
  "/hotels/maintenance": rolesWithAnySection("maintenance"),
  "/gym": rolesWithAnySection("gym"),
};

/**
 * Canonical API Route RBAC Matrix derived directly from rolePermissions.
 * More specific paths are listed before broader prefixes.
 */
export const API_PERMISSIONS: Record<string, UserRole[]> = {
  "/api/admin/staff-approvals": ["admin", "manager"],
  "/api/admin/staff": ["admin"],
  "/api/admin/termination-requests": ["admin", "manager"],
  "/api/admin/work-schedules": [...managementRoles],
  "/api/admin/complimentary-authorizations": rolesWithAnySection("checkIn"),
  "/api/admin": ["admin"],
  "/api/manager": ["admin", "manager"],
  "/api/hotel/overview": ["admin", "manager", "hotelManager"],
  "/api/restaurant": ["admin", "manager", "restaurantManager"],
  "/api/inventory": rolesWithAnySection("inventory"),
  "/api/menu": rolesWithAnySection("menu", "pos", "kitchen", "orderBoard"),
  "/api/refunds": rolesWithAnySection("refunds"),
  "/api/orders": rolesWithAnySection("pos", "kitchen", "orderBoard", "guestFolio"),
  "/api/receipts": rolesWithAnySection("receipt", "pos", "finance", "guestFolio"),
  "/api/reports": rolesWithAnySection("reports"),
  "/api/finance/overview": ["admin", "manager", "finance"],
  "/api/finance": rolesWithAnySection("finance"),
  "/api/expenses": rolesWithAnySection("finance"),
  "/api/payroll": ["admin", "manager", "finance"],
  "/api/transactions/log": rolesWithAnySection("payments", "pos"),
  "/api/monitoring/alert": rolesWithAnySection("payments", "pos", "refunds", "finance"),
  "/api/transactions": rolesWithAnySection("finance", "reports", "payments"),
  "/api/release": [...ALL_USER_ROLES],
  "/api/software-updates": [...ALL_USER_ROLES],
  "/api/system": [...ALL_USER_ROLES],
  "/api/realtime": [...ALL_USER_ROLES],
  "/api/sync": [...ALL_USER_ROLES],
  "/api/kitchen": ["kitchen", "restaurantManager", "manager", "admin"],
  // Hospitality module API routes
  "/api/hotels/events": rolesWithAnySection("rooms", "reservations", "housekeeping"),
  "/api/hotels/rooms": [...ALL_USER_ROLES],
  "/api/hotels/room-types": [...ALL_USER_ROLES],
  "/api/hotels/reservations": rolesWithAnySection("reservations", "checkIn", "checkOut"),
  "/api/hotels/check-in": rolesWithAnySection("checkIn"),
  "/api/hotels/check-out": rolesWithAnySection("checkOut"),
  "/api/hotels/checked-in": rolesWithAnySection("checkIn", "checkOut", "guestFolio"),
  "/api/hotels/short-stay": rolesWithAnySection("checkIn", "checkOut", "guestFolio"),
  "/api/hotels/folios": rolesWithAnySection("guestFolio", "checkIn", "checkOut", "finance"),
  "/api/hotels/guests": rolesWithAnySection("reservations", "checkIn", "checkOut", "guestFolio"),
  "/api/hotels/housekeeping": rolesWithAnySection("housekeeping", "rooms"),
  "/api/hotels/maintenance": rolesWithAnySection("maintenance", "operations"),
  "/api/complaints": [...ALL_USER_ROLES],
  "/api/events": rolesWithAnySection("events"),
  "/api/gym": rolesWithAnySection("gym", "finance"),
  "/api/settings": [...ALL_USER_ROLES],
  "/api/favicon": ["admin", "manager"],
  "/api/hardware": [...ALL_USER_ROLES],
  "/api/attendance": [...ALL_USER_ROLES],
  "/api/workforce/schedule": [...ALL_USER_ROLES],
  "/api/workforce/reminders": [...ALL_USER_ROLES],
  "/api/operations/overview": rolesWithAnySection("operations"),
  "/api/workforce": ["admin", "manager", "operationsManager"],
  "/api/canonical-receipts": rolesWithAnySection("receipt", "pos", "finance", "guestFolio", "gym", "events"),
  "/api/feature-toggles": [...ALL_USER_ROLES],
  "/api/chef": ["kitchen", "restaurantManager", "manager", "admin"],
  "/api/hotel-activity": rolesWithAnySection("reservations", "checkIn", "checkOut"),
  "/api/user/avatar": [...ALL_USER_ROLES],
  "/api/theme": [...ALL_USER_ROLES],
  "/api/announcements": [...ALL_USER_ROLES],
  "/api/units": rolesWithAnySection("inventory", "kitchen"),
  "/api/blob": Array.from(
    new Set<UserRole>([
      ...rolesWithAnySection("menu", "pos", "kitchen", "orderBoard", "inventory", "operations", "finance"),
      "hotelManager",
    ]),
  ),
  "/api/maintenance/evidence": rolesWithAnySection("maintenance", "operations", "finance"),
  "/api/metrics": ["admin", "manager"],
  "/api/performance": [...ALL_USER_ROLES],
  "/api/notifications": [...ALL_USER_ROLES],
  "/api/print": rolesWithAnySection("pos", "receipt"),
};

export function getProtectedPageAllowedRoles(pathname: string): UserRole[] | null {
  const matched = Object.keys(ROUTE_PERMISSIONS).find((route) =>
    pathname.startsWith(route),
  );
  return matched ? ROUTE_PERMISSIONS[matched] : null;
}

export function getProtectedApiAllowedRoles(normalizedApiPath: string): UserRole[] | null {
  if (normalizedApiPath === "/api/auth/signup") return ["admin"];
  const matched = Object.keys(API_PERMISSIONS).find((route) =>
    normalizedApiPath.startsWith(route),
  );
  return matched ? API_PERMISSIONS[matched] : null;
}

export function canAccessPageRoute(role: string | null | undefined, pathname: string): boolean {
  const allowed = getProtectedPageAllowedRoles(pathname);
  if (!allowed) return true;
  if (!isUserRole(role)) return false;
  return allowed.includes(role);
}

export function canAccessApiRoute(role: string | null | undefined, normalizedApiPath: string): boolean {
  const allowed = getProtectedApiAllowedRoles(normalizedApiPath);
  if (!allowed) return true;
  if (!isUserRole(role)) return false;
  return allowed.includes(role);
}

