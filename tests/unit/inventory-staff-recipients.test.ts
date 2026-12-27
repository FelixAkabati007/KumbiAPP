import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";
import { PGlite } from "@electric-sql/pglite";
import {
  filterRecipientsByIssueDepartment,
  listInventoryStaffRecipients,
} from "@/lib/inventory-staff-recipients";

const mockRequirePermission = vi.fn();
const mockQuery = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
}));

import { GET } from "@/app/api/inventory/staff-recipients/route";

async function setupPg() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text,
      email text,
      role text NOT NULL,
      is_active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE staff_profiles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid UNIQUE REFERENCES users(id),
      first_name text,
      last_name text,
      department text,
      position text,
      job_classification text,
      employment_status text DEFAULT 'active',
      is_active boolean DEFAULT true
    );
  `);

  await db.exec(`
    INSERT INTO users (id, name, email, role, is_active) VALUES
      ('11111111-1111-1111-1111-111111111101', 'Felix Admin', 'admin@kumbisaly.com', 'admin', true),
      ('11111111-1111-1111-1111-111111111102', 'Bernard GM', 'gm@kumbisaly.com', 'manager', true),
      ('11111111-1111-1111-1111-111111111103', 'Hotel Boss', 'hm@kumbisaly.com', 'hotelManager', true),
      ('11111111-1111-1111-1111-111111111104', 'Rest Boss', 'rm@kumbisaly.com', 'restaurantManager', true),
      ('11111111-1111-1111-1111-111111111105', 'Finance Lead', 'fin@kumbisaly.com', 'finance', true),
      ('11111111-1111-1111-1111-111111111106', 'Victoria Nyarko', 'victoria@kumbisaly.com', 'housekeeping', true),
      ('11111111-1111-1111-1111-111111111107', 'Kwame Chef', 'chef@kumbisaly.com', 'kitchen', true),
      ('11111111-1111-1111-1111-111111111108', 'Ama Reception', 'ama@kumbisaly.com', 'frontDesk', true),
      ('11111111-1111-1111-1111-111111111109', 'Roseca Server', 'roseca@kumbisaly.com', 'waiterWaitress', true),
      ('11111111-1111-1111-1111-111111111110', 'Ops Lead', 'ops@kumbisaly.com', 'operationsManager', true),
      ('11111111-1111-1111-1111-111111111111', 'Kofi Handyman', 'kofi@kumbisaly.com', 'staff', true),
      ('11111111-1111-1111-1111-111111111112', 'Former Cleaner', 'old@kumbisaly.com', 'housekeeping', false);

    INSERT INTO staff_profiles (user_id, first_name, last_name, department, position, job_classification, employment_status, is_active) VALUES
      ('11111111-1111-1111-1111-111111111106', 'Victoria', 'Nyarko', 'Hotel', 'Housekeeper', 'Housekeeping', 'active', true),
      ('11111111-1111-1111-1111-111111111107', 'Kwame', 'Mensah', 'Restaurant', 'Head Chef', 'Chef', 'active', true),
      ('11111111-1111-1111-1111-111111111108', 'Ama', 'Osei', 'Hotel', 'Front Desk Agent', 'Reception', 'active', true),
      ('11111111-1111-1111-1111-111111111109', 'Roseca', 'Akuke', 'Restaurant', 'Waitress', 'Waiter/Waitress', 'active', true),
      ('11111111-1111-1111-1111-111111111110', 'Yaw', 'Boateng', 'Operations', 'Operations Manager', 'Operations', 'active', true),
      ('11111111-1111-1111-1111-111111111111', 'Kofi', 'Appiah', 'Operations', 'Maintenance Labourer', 'Labour', 'active', true);
  `);

  const executor = async (text: string, params?: unknown[]) => {
    const res = await db.query(text, params);
    return { rows: res.rows as Array<Record<string, unknown>> };
  };

  return { db, executor };
}

describe("inventory staff recipients directory & department filtering (real PostgreSQL)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("excludes Admin, General Manager, Hotel/Restaurant Managers, Finance, and inactive users, while including Operations Manager and floor staff", async () => {
    const { executor } = await setupPg();
    const list = await listInventoryStaffRecipients(executor);

    const roles = list.map((s) => s.role);
    expect(roles).not.toContain("admin");
    expect(roles).not.toContain("manager");
    expect(roles).not.toContain("hotelManager");
    expect(roles).not.toContain("restaurantManager");
    expect(roles).not.toContain("finance");

    expect(roles).toContain("housekeeping");
    expect(roles).toContain("kitchen");
    expect(roles).toContain("frontDesk");
    expect(roles).toContain("waiterWaitress");
    expect(roles).toContain("operationsManager");
    expect(roles).toContain("staff");

    expect(list.map((s) => s.name)).not.toContain("Former Cleaner");
    expect(list.map((s) => s.name)).toContain("Victoria Nyarko");
    expect(list.map((s) => s.name)).toContain("Yaw Boateng");
  });

  it("filters recipients accurately by Issue Stock Department and supports General/All bypass", async () => {
    const { executor } = await setupPg();
    const all = await listInventoryStaffRecipients(executor);

    const hk = filterRecipientsByIssueDepartment(all, "Housekeeping");
    expect(hk.map((s) => s.name)).toEqual(["Victoria Nyarko"]);

    const kitchen = filterRecipientsByIssueDepartment(all, "Kitchen");
    expect(kitchen.map((s) => s.name)).toEqual(["Kwame Mensah", "Roseca Akuke"]);

    const frontDesk = filterRecipientsByIssueDepartment(all, "Front Desk / Rooms");
    expect(frontDesk.map((s) => s.name)).toEqual(["Ama Osei"]);

    const techOps = filterRecipientsByIssueDepartment(all, "Technical Operations");
    expect(techOps.map((s) => s.name)).toEqual(["Kofi Appiah", "Yaw Boateng"]);

    const general = filterRecipientsByIssueDepartment(all, "General");
    expect(general).toHaveLength(6);

    const overrideAll = filterRecipientsByIssueDepartment(all, "Housekeeping", true);
    expect(overrideAll).toHaveLength(6);
  });

  it("GET /api/inventory/staff-recipients enforces inventory permission and returns eligible staff", async () => {
    const { executor } = await setupPg();
    mockQuery.mockImplementation((text: string, params?: unknown[]) => executor(text, params));

    mockRequirePermission.mockResolvedValueOnce({
      session: null,
      error: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    });
    const denied = await GET();
    expect(denied.status).toBe(403);

    mockRequirePermission.mockResolvedValueOnce({
      session: { id: "11111111-1111-1111-1111-111111111102", role: "manager" },
      error: null,
    });
    const allowed = await GET();
    expect(allowed.status).toBe(200);
    const payload = await allowed.json();
    expect(Array.isArray(payload.staff)).toBe(true);
    expect(payload.staff.some((s: { role: string }) => s.role === "manager")).toBe(false);
    expect(payload.staff.some((s: { role: string }) => s.role === "operationsManager")).toBe(true);
  });
});
