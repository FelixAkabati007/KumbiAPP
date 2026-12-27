import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimStaffReward,
  decideStaffRewardClaim,
  ensurePerformanceSchema,
  getStaffPointsBalance,
  recordWorkforcePerformanceEvent,
  RewardClaimError,
  syncOperationalPerformanceEvents,
  type PerformanceQueryExecutor,
} from "@/lib/performance-service";
import {
  getAccraMonthStartKey,
  getAccraTodayKey,
  normalizeStaffDepartment,
} from "@/lib/performance-utils";

const mockRequireRole = vi.fn<(...args: unknown[]) => unknown>();
const mockRequireSession = vi.fn<() => unknown>();
const mockDbQuery = vi.fn<(text: string, params?: unknown[]) => unknown>();
const mockLogAudit = vi.fn<(entry: unknown) => Promise<void>>(async () => undefined);

vi.mock("@/lib/api-auth", () => ({
  requireRole: (...args: unknown[]) => mockRequireRole(...args),
  requireSession: () => mockRequireSession(),
}));

vi.mock("@/lib/db", () => ({
  query: (text: string, params?: unknown[]) => mockDbQuery(text, params),
  transaction: vi.fn(),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: (entry: unknown) => mockLogAudit(entry),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => undefined),
}));

import { POST as performancePost } from "@/app/api/performance/route";

function makeExecutor(db: PGlite): PerformanceQueryExecutor {
  return async <R = Record<string, unknown>>(text: string, params?: unknown[]) => {
    const res = await db.query(text, params as unknown[]);
    return { rows: res.rows as unknown as R[], rowCount: res.affectedRows ?? res.rows.length };
  };
}

describe("Staff Points & Rewards Audit Fixes + Redemption Lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDbQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("normalizes free-text departments cleanly into Hotel, Restaurant, and Operations", () => {
    expect(normalizeStaffDepartment("Housekeeping", null, "housekeeping")).toBe("Hotel");
    expect(normalizeStaffDepartment("Front Desk", null, "frontDesk")).toBe("Hotel");
    expect(normalizeStaffDepartment("Kitchen", null, "kitchen")).toBe("Restaurant");
    expect(normalizeStaffDepartment("Operations", null, "staff")).toBe("Operations");
    expect(normalizeStaffDepartment("", "restaurant", "staff")).toBe("Restaurant");
    expect(getAccraMonthStartKey(new Date("2026-12-01T00:05:00Z"))).toBe("2026-12-01");
    expect(getAccraTodayKey(new Date("2026-12-27T04:40:00Z"))).toBe("2026-12-27");
  });

  it("claims rewards atomically, blocks double-spend, restores points on reject, and enforces four-eyes + department scope (PGlite)", async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE TABLE users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255),
        role VARCHAR(50) NOT NULL
      );
      CREATE TABLE staff_profiles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID UNIQUE REFERENCES users(id),
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        department VARCHAR(100)
      );
      CREATE TABLE attendance_records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        staff_id UUID NOT NULL,
        user_id UUID,
        verification_status VARCHAR(50) NOT NULL,
        verified_at TIMESTAMPTZ,
        verified_by UUID,
        check_in_at TIMESTAMPTZ,
        check_out_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT now()
      );
      CREATE TABLE housekeeping_tasks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        assigned_to UUID,
        status VARCHAR(50),
        completed_at TIMESTAMPTZ
      );
      CREATE TABLE maintenance_tickets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        assigned_to UUID,
        status VARCHAR(50),
        resolved_at TIMESTAMPTZ
      );
      CREATE TABLE orders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        order_number VARCHAR(80),
        status VARCHAR(40),
        created_by UUID,
        created_at TIMESTAMPTZ DEFAULT now()
      );
    `);

    const exec = makeExecutor(db);
    await ensurePerformanceSchema(exec);

    const chefRes = await db.query<{ id: string }>(
      `INSERT INTO users (email, name, role) VALUES ('chef@kumbi.test', 'Chef Kwame', 'kitchen') RETURNING id::text AS id`,
    );
    const chefUserId = chefRes.rows[0].id;
    const chefSpRes = await db.query<{ id: string }>(
      `INSERT INTO staff_profiles (user_id, first_name, last_name, department) VALUES ($1::uuid, 'Kwame', 'Mensah', 'Kitchen') RETURNING id::text AS id`,
      [chefUserId],
    );
    const chefStaffId = chefSpRes.rows[0].id;

    const adminRes = await db.query<{ id: string }>(
      `INSERT INTO users (email, name, role) VALUES ('admin@kumbi.test', 'System Admin', 'admin') RETURNING id::text AS id`,
    );
    const adminId = adminRes.rows[0].id;

    // Verify Admin accounts are strictly excluded from receiving operational points
    const adminAwarded = await recordWorkforcePerformanceEvent(
      {
        staffOrUserId: adminId,
        sourceType: "hotel_guest_checkin",
        sourceId: "res-admin-test",
        points: 1,
        category: "Front Desk Check-In",
        reason: "Admin test check-in",
      },
      exec,
    );
    expect(adminAwarded).toBe(false);

    // Sync excludes admin attendance too
    await db.query(
      `INSERT INTO attendance_records (staff_id, user_id, verification_status, check_in_at)
       VALUES ($1::uuid, $1::uuid, 'verified', now())`,
      [adminId],
    );
    const syncStats = await syncOperationalPerformanceEvents({}, exec);
    expect(syncStats.attendance).toBe(0);

    // Give Chef Kwame 60 points across operational tasks
    const okAward = await recordWorkforcePerformanceEvent(
      {
        staffOrUserId: chefUserId,
        sourceType: "manager_adjustment",
        sourceId: "bonus-base-60",
        points: 60,
        category: "Performance",
        reason: "Outstanding kitchen leadership",
      },
      exec,
    );
    expect(okAward).toBe(true);

    const catalogRes = await db.query<{ id: string; title: string; points_cost: string }>(
      `SELECT rc.id::text, rc.title, rc.points_cost::text AS points_cost_text
       FROM reward_catalog rc
       WHERE rc.reward_type = 'cash_bonus'
       ORDER BY rc.points_cost ASC
       LIMIT 1`,
    );
    const cash50 = catalogRes.rows[0] as unknown as { id: string; title: string; points_cost_text: string };
    expect(Number(cash50.points_cost_text)).toBe(50);

    // 1. Claim 50-pt cash bonus -> leaves 10 available, 60 operational
    const claim1 = await claimStaffReward(
      {
        staffOrUserId: chefUserId,
        rewardId: cash50.id,
        requestedBy: chefUserId,
        notes: "Monthly bonus claim",
      },
      exec,
    );
    expect(claim1.status).toBe("pending_manager");

    const balAfterClaim = await getStaffPointsBalance(chefUserId, exec);
    expect(balAfterClaim?.netOperationalPoints).toBe(60);
    expect(balAfterClaim?.redeemedPoints).toBe(50);
    expect(balAfterClaim?.availablePoints).toBe(10);

    // 2. Second claim must fail cleanly (only 10 pts remaining)
    await expect(
      claimStaffReward(
        {
          staffOrUserId: chefUserId,
          rewardId: cash50.id,
          requestedBy: chefUserId,
        },
        exec,
      ),
    ).rejects.toThrow(RewardClaimError);

    // 3. Separation of duties: Chef cannot approve own claim
    await expect(
      decideStaffRewardClaim(
        {
          claimId: String(claim1.id),
          action: "approve",
          actorId: chefUserId,
          actorRole: "restaurantManager",
          actorDepartmentScope: "Restaurant",
        },
        exec,
      ),
    ).rejects.toMatchObject({ status: 403 });

    // 4. Cross-department guard: Hotel Manager cannot approve Restaurant (Kitchen) claim
    await expect(
      decideStaffRewardClaim(
        {
          claimId: String(claim1.id),
          action: "approve",
          actorId: "00000000-0000-4000-8000-000000000088",
          actorRole: "hotelManager",
          actorDepartmentScope: "Hotel",
        },
        exec,
      ),
    ).rejects.toMatchObject({ status: 403 });

    // 5. Reject restores points back to 60 via compensating ledger row
    const rejected = await decideStaffRewardClaim(
      {
        claimId: String(claim1.id),
        action: "reject",
        actorId: "00000000-0000-4000-8000-000000000099",
        actorRole: "restaurantManager",
        actorDepartmentScope: "Restaurant",
        reason: "Wait for end-of-month count",
      },
      exec,
    );
    expect(rejected.status).toBe("rejected");
    const balAfterReject = await getStaffPointsBalance(chefStaffId, exec);
    expect(balAfterReject?.availablePoints).toBe(60);
    expect(balAfterReject?.redeemedPoints).toBe(0);

    // 6. Re-claim and approve by Restaurant Manager -> moves to approved_for_payroll
    const claim2 = await claimStaffReward(
      {
        staffOrUserId: chefUserId,
        rewardId: cash50.id,
        requestedBy: chefUserId,
      },
      exec,
    );
    const approved = await decideStaffRewardClaim(
      {
        claimId: String(claim2.id),
        action: "approve",
        actorId: "00000000-0000-4000-8000-000000000099",
        actorRole: "restaurantManager",
        actorDepartmentScope: "Restaurant",
      },
      exec,
    );
    expect(approved.status).toBe("approved_for_payroll");

    await db.close();
  });

  it("blocks self-awarding, out-of-department awards, and out-of-range points on POST /api/performance", async () => {
    const gmUserId = "00000000-0000-4000-8000-000000000101";
    const hotelMgrId = "00000000-0000-4000-8000-000000000102";
    const chefId = "00000000-0000-4000-8000-000000000103";

    // Points out of range [-50, 50] -> 400
    mockRequireRole.mockResolvedValueOnce({
      session: { id: gmUserId, email: "gm@kumbi.com", name: "GM", role: "manager" },
      error: null,
    });
    const overMaxRes = await performancePost(
      new Request("http://localhost/api/performance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: chefId,
          points: 500,
          reason: "Too many points",
        }),
      }),
    );
    expect(overMaxRes.status).toBe(400);

    // Self-award -> 403
    mockRequireRole.mockResolvedValueOnce({
      session: { id: gmUserId, email: "gm@kumbi.com", name: "GM", role: "manager" },
      error: null,
    });
    mockDbQuery.mockResolvedValueOnce({
      rows: [
        {
          staff_id: "00000000-0000-4000-8000-000000000201",
          user_id: gmUserId,
          role: "manager",
          raw_department: "Operations",
          manager_scope: "general",
          staff_name: "Bernard GM",
        },
      ],
    });
    const selfAwardRes = await performancePost(
      new Request("http://localhost/api/performance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: gmUserId,
          points: 10,
          reason: "Self reward test",
        }),
      }),
    );
    expect(selfAwardRes.status).toBe(403);

    // Cross-department award by hotelManager -> 403
    mockRequireRole.mockResolvedValueOnce({
      session: { id: hotelMgrId, email: "hm@kumbi.com", name: "Hotel Mgr", role: "hotelManager" },
      error: null,
    });
    mockDbQuery
      .mockResolvedValueOnce({
        rows: [
          {
            staff_id: "00000000-0000-4000-8000-000000000203",
            user_id: chefId,
            role: "kitchen",
            raw_department: "Kitchen",
            manager_scope: "restaurant",
            staff_name: "Chef Kojo",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            staff_id: "00000000-0000-4000-8000-000000000202",
            user_id: hotelMgrId,
            role: "hotelManager",
            raw_department: "Hotel",
            manager_scope: "hotel",
            staff_name: "Hotel Mgr",
          },
        ],
      });
    const crossDeptRes = await performancePost(
      new Request("http://localhost/api/performance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: chefId,
          points: 5,
          reason: "Kitchen teamwork",
        }),
      }),
    );
    expect(crossDeptRes.status).toBe(403);
  });
});
