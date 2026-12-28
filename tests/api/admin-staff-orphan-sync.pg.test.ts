import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PGlite } from "@electric-sql/pglite";

const dbHolder = vi.hoisted(() => ({
  db: null as PGlite | null,
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(async () => ({
    id: "2e2b8821-f3d9-40c9-8128-24c2203ebfb2",
    email: "felixakabati007@gmail.com",
    role: "admin",
  })),
  hashPassword: vi.fn(async (pw: string) => `hashed:${pw}`),
}));

vi.mock("@/lib/db", () => ({
  query: vi.fn(async (text: string, params?: unknown[]) => {
    const res = await dbHolder.db!.query(text, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  }),
  transaction: vi.fn(),
}));

import { GET as adminStaffGet } from "@/app/api/admin/staff/route";

describe("GET /api/admin/staff orphan user synchronization (PGlite)", () => {
  it("automatically provisions and returns staff_profiles for orphan users such as founder@kumbiapp.com", async () => {
    const db = new PGlite();
    dbHolder.db = db;

    await db.exec(`
      CREATE TABLE users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255),
        role VARCHAR(50) NOT NULL,
        password_hash VARCHAR(255),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT now()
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
       VALUES ('ab53fd58-29f1-41bc-88e9-357b46f78220', 'founder@kumbiapp.com', 'Forster Adamu Armand', 'admin', '$2b$10$hash', true)`,
    );

    const res = await adminStaffGet(new NextRequest("http://localhost/api/admin/staff"));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      user_id: "ab53fd58-29f1-41bc-88e9-357b46f78220",
      first_name: "Forster",
      last_name: "Adamu Armand",
      business_email: "founder@kumbiapp.com",
      department: "Administration",
      position: "System Administrator",
      role: "admin",
      staff_is_active: true,
      user_is_active: true,
    });

    // Idempotent second read must not create duplicate rows
    const res2 = await adminStaffGet(new NextRequest("http://localhost/api/admin/staff"));
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.data).toHaveLength(1);

    await db.close();
  });
});
