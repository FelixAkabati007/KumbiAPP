import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { PGlite } from "@electric-sql/pglite";
import {
  isStaffProfileAlignedWithRole,
  normalizeStaffClassification,
  roleOptions,
  roleStaffProfileDefaults,
} from "@/lib/roles";

const dbHolder = vi.hoisted(() => ({
  db: null as PGlite | null,
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    email: "felixakabati007@gmail.com",
    role: "admin",
  })),
  hashPassword: vi.fn(async (pw: string) => `hashed:${pw}`),
}));

vi.mock("@/lib/audit-logger", () => ({
  createAuditLog: vi.fn(async () => undefined),
}));

vi.mock("@/lib/db", () => ({
  query: vi.fn(async (text: string, params?: unknown[]) => {
    const res = await dbHolder.db!.query(text, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  }),
  transaction: vi.fn(async <T>(fn: (client: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }> }) => Promise<T>) => {
    return fn({
      query: async (text: string, params?: unknown[]) => {
        const res = await dbHolder.db!.query(text, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
    });
  }),
}));

import { GET as adminStaffGet, POST as adminStaffPost } from "@/app/api/admin/staff/route";
import { PATCH as adminStaffPatch } from "@/app/api/admin/staff/[id]/route";

describe("Role-synchronized staff classification & profile defaults", () => {
  beforeEach(async () => {
    const db = new PGlite();
    dbHolder.db = db;
    await db.exec(`
      CREATE TABLE users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255),
        role VARCHAR(50) NOT NULL,
        password_hash VARCHAR(255),
        email_verified BOOLEAN DEFAULT true,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT now(),
        updated_at TIMESTAMPTZ DEFAULT now()
      );
      CREATE TABLE staff_profiles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        first_name VARCHAR(255) NOT NULL,
        last_name VARCHAR(255) NOT NULL,
        business_email VARCHAR(255) NOT NULL UNIQUE,
        phone VARCHAR(50),
        department VARCHAR(100),
        position VARCHAR(100),
        employment_status VARCHAR(50) NOT NULL DEFAULT 'active',
        hire_date DATE,
        password_hash VARCHAR(255) NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_by UUID REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        manager_scope TEXT NOT NULL DEFAULT 'general',
        event_scope TEXT NOT NULL DEFAULT 'restaurant',
        job_classification VARCHAR(50) DEFAULT 'other'
      );
    `);

    await db.query(
      `INSERT INTO users (id, email, name, role, password_hash, is_active)
       VALUES ('11111111-1111-4111-8111-111111111111', 'felixakabati007@gmail.com', 'Felix Admin', 'admin', 'hash', true)`
    );
    await db.query(
      `INSERT INTO users (id, email, name, role, password_hash, is_active)
       VALUES ('22222222-2222-4222-8222-222222222222', 'waiter.demo@kumbiapp.com', 'Ama Waitress', 'waiterWaitress', 'hash', true)`
    );
    await db.query(
      `INSERT INTO staff_profiles (id, user_id, first_name, last_name, business_email, department, position, job_classification, manager_scope, password_hash)
       VALUES ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', 'Ama', 'Waitress', 'waiter.demo@kumbiapp.com', 'Restaurant', 'Waiter/Waitress', 'reception', 'restaurant', 'hash')`
    );
  });

  it("provides aligned defaults for every RBAC role and flags drifted rows", () => {
    for (const { value } of roleOptions) {
      const defaults = roleStaffProfileDefaults[value];
      expect(
        isStaffProfileAlignedWithRole({
          role: value,
          department: defaults.department,
          classification: defaults.jobClassification,
          scope: defaults.operationalScope,
        }),
      ).toBe(true);
    }

    expect(
      isStaffProfileAlignedWithRole({
        role: "waiterWaitress",
        department: "Restaurant",
        classification: "reception",
        scope: "restaurant",
      }),
    ).toBe(false);

    expect(normalizeStaffClassification("Reception")).toBe("reception");
    expect(normalizeStaffClassification("Management")).toBe("operations");
    expect(normalizeStaffClassification("Chef")).toBe("chef");
    expect(normalizeStaffClassification("waiterWaitress")).toBe("waiterWaitress");
    expect(normalizeStaffClassification("accountsFinance")).toBe("accountsFinance");
    expect(normalizeStaffClassification("restaurantPos")).toBe("restaurantPos");
  });

  it("auto-aligns department, position, classification, and scope when role changes on PATCH", async () => {
    const patchRes = await adminStaffPatch(
      new NextRequest("http://localhost/api/admin/staff/33333333-3333-4333-8333-333333333333", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "frontDesk" }),
      }),
      { params: Promise.resolve({ id: "33333333-3333-4333-8333-333333333333" }) },
    );

    expect(patchRes.status).toBe(200);

    const listRes = await adminStaffGet(new NextRequest("http://localhost/api/admin/staff"));
    const body = await listRes.json();
    const updatedRow = body.data.find((r: { business_email: string }) => r.business_email === "waiter.demo@kumbiapp.com");
    expect(updatedRow).toMatchObject({
      role: "frontDesk",
      department: "Hotel",
      position: "Receptionist",
      job_classification: "reception",
      manager_scope: "hotel",
    });
  });

  it("rejects mismatched role and operational scope combinations on PATCH and POST", async () => {
    const badPatch = await adminStaffPatch(
      new NextRequest("http://localhost/api/admin/staff/33333333-3333-4333-8333-333333333333", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "frontDesk", managerScope: "restaurant" }),
      }),
      { params: Promise.resolve({ id: "33333333-3333-4333-8333-333333333333" }) },
    );
    expect(badPatch.status).toBe(400);

    const badPost = await adminStaffPost(
      new NextRequest("http://localhost/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: "Kwame",
          lastName: "Mensah",
          businessEmail: "kwame.mensah@kumbiapp.com",
          password: "StrongPassword123!",
          role: "finance",
          managerScope: "hotel",
        }),
      }),
    );
    expect(badPost.status).toBe(400);
  });

  it("fills canonical role defaults on POST when classification or scope are omitted", async () => {
    const okPost = await adminStaffPost(
      new NextRequest("http://localhost/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: "Esi",
          lastName: "Boateng",
          businessEmail: "esi.boateng@kumbiapp.com",
          password: "StrongPassword123!",
          role: "finance",
        }),
      }),
    );
    expect(okPost.status).toBe(201);

    const listRes = await adminStaffGet(new NextRequest("http://localhost/api/admin/staff"));
    const body = await listRes.json();
    const created = body.data.find((r: { business_email: string }) => r.business_email === "esi.boateng@kumbiapp.com");
    expect(created).toMatchObject({
      role: "finance",
      department: "Finance",
      position: "Finance Officer",
      job_classification: "accountsFinance",
      manager_scope: "general",
    });
  });
});
