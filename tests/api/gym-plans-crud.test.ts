import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureGymSchema } from "@/lib/gym/schema";
import { createGymMemberTx, createGymMembershipTx } from "@/lib/gym/service";

let db: PGlite;
let mockSession: { id: string; email: string; name: string; role: string } | null = {
  id: "00000000-0000-4000-8000-000000000003",
  email: "hotel.manager@kumbisaly.com",
  name: "Hotel Manager",
  role: "hotelManager",
};

function makeExecutor(pg: PGlite) {
  return async <R = Record<string, unknown>>(text: string, params?: unknown[]) => {
    const res = await pg.query<R>(text, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  };
}

vi.mock("@/lib/db", () => ({
  query: async <R = Record<string, unknown>>(text: string, params?: unknown[]) =>
    makeExecutor(db)<R>(text, params),
}));

vi.mock("@/lib/auth", () => ({
  getSession: async () => mockSession,
}));

vi.mock("@/lib/api-auth", async () => {
  const { hasPermission } = await import("@/lib/roles");
  return {
    requirePermission: async (section: "gym" | "gymPricing") => {
      if (!mockSession) {
        return {
          session: null,
          error: Response.json({ error: "Unauthorized" }, { status: 401 }),
        };
      }
      if (!hasPermission(mockSession.role, section)) {
        return {
          session: null,
          error: Response.json({ error: "Forbidden" }, { status: 403 }),
        };
      }
      return { session: mockSession, error: null };
    },
  };
});

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => undefined),
}));

describe("Gym Plans Audit: GET usage_count, full PATCH, safe DELETE & UI controls", () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255),
        name VARCHAR(255),
        role VARCHAR(60)
      );
      CREATE TABLE IF NOT EXISTS settings (
        id INT PRIMARY KEY DEFAULT 1,
        data JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE TABLE IF NOT EXISTS restaurant_profile (
        id INT PRIMARY KEY DEFAULT 1,
        restaurant_name VARCHAR(255),
        email VARCHAR(255),
        phone VARCHAR(80),
        address TEXT,
        logo TEXT
      );
    `);
    await ensureGymSchema(makeExecutor(db));
  });

  afterAll(async () => {
    await db.close();
  });

  beforeEach(() => {
    mockSession = {
      id: "00000000-0000-4000-8000-000000000003",
      email: "hotel.manager@kumbisaly.com",
      name: "Hotel Manager",
      role: "hotelManager",
    };
  });

  it("blocks frontDesk/finance from creating, editing, or deleting plans while allowing hotelManager", async () => {
    const { POST, PATCH, DELETE } = await import("@/app/api/gym/plans/route");

    for (const role of ["frontDesk", "finance"]) {
      mockSession = {
        id: "00000000-0000-4000-8000-000000000099",
        email: `${role}@kumbisaly.com`,
        name: role,
        role,
      };
      const postRes = await POST(
        new NextRequest("http://localhost/api/gym/plans", {
          method: "POST",
          body: JSON.stringify({ name: "Unauthorized Plan", basePrice: 100 }),
        }),
      );
      expect(postRes.status).toBe(403);

      const patchRes = await PATCH(
        new NextRequest("http://localhost/api/gym/plans", {
          method: "PATCH",
          body: JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", name: "X" }),
        }),
      );
      expect(patchRes.status).toBe(403);

      const delRes = await DELETE(
        new NextRequest("http://localhost/api/gym/plans", {
          method: "DELETE",
          body: JSON.stringify({ id: "00000000-0000-4000-8000-000000000001" }),
        }),
      );
      expect(delRes.status).toBe(403);
    }
  });

  it("creates, edits all editable fields (including planType and clearing description), and permanently deletes an unused custom plan", async () => {
    const { GET, POST, PATCH, DELETE } = await import("@/app/api/gym/plans/route");

    const createRes = await POST(
      new NextRequest("http://localhost/api/gym/plans", {
        method: "POST",
        body: JSON.stringify({
          name: "Weekend Bootcamp",
          description: "Group HIIT",
          planType: "day_pass",
          durationDays: 2,
          maxSessions: 4,
          basePrice: 180,
          includesTrainer: true,
          maxCapacityPerSlot: 15,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).plan;
    expect(created.name).toBe("Weekend Bootcamp");

    // Reject negative price on PATCH
    const badPatch = await PATCH(
      new NextRequest("http://localhost/api/gym/plans", {
        method: "PATCH",
        body: JSON.stringify({ id: created.id, basePrice: -5 }),
      }),
    );
    expect(badPatch.status).toBe(400);

    // Full PATCH including planType & clearing description to null
    const patchRes = await PATCH(
      new NextRequest("http://localhost/api/gym/plans", {
        method: "PATCH",
        body: JSON.stringify({
          id: created.id,
          name: "Corporate Wellness Week",
          description: "",
          planType: "corporate",
          durationDays: 7,
          maxSessions: null,
          basePrice: 450,
          includesTrainer: false,
          maxCapacityPerSlot: 25,
          isActive: false,
        }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()).plan;
    expect(updated.name).toBe("Corporate Wellness Week");
    expect(updated.description).toBeNull();
    expect(updated.plan_type).toBe("corporate");
    expect(updated.duration_days).toBe(7);
    expect(updated.max_sessions).toBeNull();
    expect(Number(updated.base_price)).toBe(450);
    expect(updated.includes_trainer).toBe(false);
    expect(updated.max_capacity_per_slot).toBe(25);
    expect(updated.is_active).toBe(false);

    // Unused plan -> DELETE permanently removes row
    const delRes = await DELETE(
      new NextRequest("http://localhost/api/gym/plans", {
        method: "DELETE",
        body: JSON.stringify({ id: created.id }),
      }),
    );
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.deleted).toBe(true);
    expect(delJson.archived).toBe(false);

    const listRes = await GET(new NextRequest("http://localhost/api/gym/plans?includeInactive=true"));
    const listJson = await listRes.json();
    expect(listJson.plans.some((p: { id: string }) => p.id === created.id)).toBe(false);
  });

  it("archives instead of failing FK RESTRICT when deleting a plan referenced by a membership", async () => {
    const { GET, DELETE } = await import("@/app/api/gym/plans/route");
    const exec = makeExecutor(db);
    const client = { query: exec } as unknown as Parameters<typeof createGymMemberTx>[0];

    const planRes = await db.query<{ id: string }>(
      `SELECT id::text AS id FROM gym_plans WHERE code = 'GYM-MONTHLY-STD' LIMIT 1`,
    );
    const planId = planRes.rows[0].id;

    const member = await createGymMemberTx(client, {
      firstName: "Ama",
      lastName: "Boateng",
      phone: "0244998877",
      actor: { id: mockSession!.id, name: "Hotel Manager" },
    });
    await createGymMembershipTx(client, {
      memberId: String(member.id),
      planId,
      startDate: "2026-12-27",
      actor: { id: mockSession!.id, name: "Hotel Manager" },
    });

    const delRes = await DELETE(
      new NextRequest("http://localhost/api/gym/plans", {
        method: "DELETE",
        body: JSON.stringify({ id: planId }),
      }),
    );
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.deleted).toBe(false);
    expect(delJson.archived).toBe(true);
    expect(delJson.usageCount).toBe(1);
    expect(delJson.plan.is_active).toBe(false);

    // Active-only GET excludes archived plan, while includeInactive=true preserves it with usage_count=1
    const activeOnly = await (
      await GET(new NextRequest("http://localhost/api/gym/plans"))
    ).json();
    expect(activeOnly.plans.some((p: { id: string }) => p.id === planId)).toBe(false);

    const allPlans = await (
      await GET(new NextRequest("http://localhost/api/gym/plans?includeInactive=true"))
    ).json();
    const archivedRow = allPlans.plans.find((p: { id: string }) => p.id === planId);
    expect(archivedRow.is_active).toBe(false);
    expect(Number(archivedRow.usage_count)).toBe(1);
  });

  it("renders Edit and Delete controls in app/gym/page.tsx", () => {
    const uiSrc = readFileSync(join(process.cwd(), "app/gym/page.tsx"), "utf8");
    expect(uiSrc).toContain("Edit Gym Plan");
    expect(uiSrc).toContain("openEditPlanModal");
    expect(uiSrc).toContain("handleUpdatePlan");
    expect(uiSrc).toContain("handleDeletePlan");
    expect(uiSrc).toContain("Delete Permanently");
    expect(uiSrc).toContain("Archive Plan");
  });

  it("ensureGymSchema upgrades legacy canonical_receipts_source_check to allow 'gym' receipts", async () => {
    const legacyDb = new PGlite();
    await legacyDb.exec(`
      CREATE TABLE canonical_receipts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        identity_key VARCHAR(255) UNIQUE NOT NULL,
        source VARCHAR(50) NOT NULL,
        entity_id VARCHAR(255) NOT NULL,
        receipt_number VARCHAR(120) NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        print_method VARCHAR(40) NOT NULL DEFAULT 'browser',
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT canonical_receipts_source_check CHECK (source IN ('restaurant', 'hotel', 'event'))
      );
    `);

    await ensureGymSchema(makeExecutor(legacyDb));

    const ins = await legacyDb.query<{ source: string }>(
      `INSERT INTO canonical_receipts (identity_key, source, entity_id, receipt_number, version, print_method, payload)
       VALUES ('gym:1:GYM-BK-1:1', 'gym', '1', 'GYM-BK-1', 1, 'browser', '{}'::jsonb)
       RETURNING source`,
    );
    expect(ins.rows[0]?.source).toBe("gym");
    await legacyDb.close();
  });
});
