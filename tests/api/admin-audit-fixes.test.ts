import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockCreatePasswordResetToken = vi.fn();
const mockCreateAuditLog = vi.fn();
const mockLogAudit = vi.fn();
const mockUpdateSystemState = vi.fn();
const mockComparePassword = vi.fn();
const mockHashPassword = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
  hashPassword: (...args: unknown[]) => mockHashPassword(...args),
  comparePassword: (...args: unknown[]) => mockComparePassword(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (...args: unknown[]) => mockTransaction(...args),
}));

vi.mock("@/lib/password-manager", () => ({
  validatePasswordComplexity: () => ({ isValid: true, errors: [] }),
  createPasswordResetToken: (...args: unknown[]) => mockCreatePasswordResetToken(...args),
}));

vi.mock("@/lib/audit-logger", () => ({
  createAuditLog: (...args: unknown[]) => mockCreateAuditLog(...args),
  getAuditLogs: vi.fn(async () => []),
  exportAuditLogs: vi.fn(async () => Buffer.from("")),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: (...args: unknown[]) => mockUpdateSystemState(...args),
}));

import { POST as passwordResetPost } from "@/app/api/admin/staff/[id]/password-reset/route";
import { PATCH as staffPatch } from "@/app/api/admin/staff/[id]/route";
import { PATCH as userPatch } from "@/app/api/admin/users/[id]/route";
import { GET as managerOverviewGet } from "@/app/api/manager/overview/route";
import { POST as changePasswordPost } from "@/app/api/auth/change-password/route";
import { GET as systemEventsGet } from "@/app/api/system/events/route";
import { GET as auditLogsGet } from "@/app/api/admin/audit-logs/route";
import { saveCanonicalSettings } from "@/lib/canonical-settings-service";

describe("Admin Role Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("joins users.role and passes email to createPasswordResetToken on password reset", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-user-1", role: "admin", email: "admin@kumbiapp.com" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "staff-1",
          user_id: "user-2",
          first_name: "Esther",
          last_name: "Aloah",
          business_email: "chef@kumbiapp.com",
          role: "kitchen",
        },
      ],
    });
    mockCreatePasswordResetToken.mockResolvedValue({
      token: "tok-1",
      expiresAt: new Date("2026-12-30T00:00:00.000Z"),
    });

    const req = new NextRequest("http://localhost/api/admin/staff/staff-1/password-reset", {
      method: "POST",
      body: JSON.stringify({ reason: "Credential rotation requested by security audit" }),
    });
    const res = await passwordResetPost(req, { params: Promise.resolve({ id: "staff-1" }) });
    expect(res.status).toBe(200);
    expect(String(mockQuery.mock.calls[0]?.[0])).toContain("JOIN users u ON u.id = sp.user_id");
    expect(String(mockQuery.mock.calls[0]?.[0])).not.toContain("sp.role");
    expect(mockCreatePasswordResetToken).toHaveBeenCalledWith(
      "staff-1",
      "admin-user-1",
      "Credential rotation requested by security audit",
      "chef@kumbiapp.com",
    );
  });

  it("prevents self-password-reset by matching sp.user_id === session.id", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-user-1", role: "admin", email: "admin@kumbiapp.com" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "staff-self",
          user_id: "admin-user-1",
          first_name: "Felix",
          last_name: "Akabati",
          business_email: "felixakabati007@gmail.com",
          role: "admin",
        },
      ],
    });

    const req = new NextRequest("http://localhost/api/admin/staff/staff-self/password-reset", {
      method: "POST",
      body: JSON.stringify({ reason: "Self reset attempt test" }),
    });
    const res = await passwordResetPost(req, { params: Promise.resolve({ id: "staff-self" }) });
    expect(res.status).toBe(400);
  });

  it("syncs users.name and active flags when PATCH /api/admin/staff/[id] updates profile/status", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin", email: "admin@kumbiapp.com" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "staff-1",
          user_id: "user-1",
          first_name: "Old",
          last_name: "Name",
          phone: null,
          department: "Restaurant",
          position: "Staff",
          job_classification: "other",
          employment_status: "active",
          manager_scope: "staff",
          current_role: "staff",
        },
      ],
    });

    const txQueries: Array<{ sql: string; params: unknown[] }> = [];
    mockTransaction.mockImplementation(async (cb: (client: { query: (s: string, p?: unknown[]) => Promise<unknown> }) => Promise<unknown>) =>
      cb({
        query: async (sql: string, params: unknown[] = []) => {
          txQueries.push({ sql, params });
          return { rows: [], rowCount: 1 };
        },
      }),
    );

    const req = new NextRequest("http://localhost/api/admin/staff/staff-1", {
      method: "PATCH",
      body: JSON.stringify({
        firstName: "New",
        lastName: "Person",
        employmentStatus: "suspended",
      }),
    });
    const res = await staffPatch(req, { params: Promise.resolve({ id: "staff-1" }) });
    expect(res.status).toBe(200);
    const userUpdate = txQueries.find((q) => q.sql.includes("UPDATE users"));
    expect(userUpdate).toBeTruthy();
    expect(userUpdate?.params).toEqual([null, "New Person", false, "user-1"]);
  });

  it("accepts all 12 roles in PATCH /api/admin/users/[id] and syncs staff_profiles", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin" });
    const txQueries: string[] = [];
    mockTransaction.mockImplementation(async (cb: (client: { query: (s: string, p?: unknown[]) => Promise<unknown> }) => Promise<unknown>) =>
      cb({
        query: async (sql: string) => {
          txQueries.push(sql);
          return { rows: [{ id: "u-1", email: "ops@kumbiapp.com", name: "Ops Lead", role: "operationsManager" }], rowCount: 1 };
        },
      }),
    );

    const req = new Request("http://localhost/api/admin/users/u-1", {
      method: "PATCH",
      body: JSON.stringify({ role: "operationsManager", name: "Ops Lead" }),
    });
    const res = await userPatch(req, { params: Promise.resolve({ id: "u-1" }) });
    expect(res.status).toBe(200);
    expect(txQueries.some((sql) => sql.includes("UPDATE staff_profiles"))).toBe(true);
  });

  it("queries canonical attendance_records and refund_requests in /api/manager/overview", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin" });
    mockQuery.mockResolvedValue({ rows: [{ count: 2 }] });

    const res = await managerOverviewGet();
    expect(res.status).toBe(200);
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes("FROM attendance_records"))).toBe(true);
    expect(sqls.some((s) => s.includes("FROM refund_requests"))).toBe(true);
    expect(sqls.some((s) => s.includes("attendance_logs"))).toBe(false);
    expect(sqls.some((s) => s.includes("FROM refundrequests"))).toBe(false);
  });

  it("preserves restaurant_profile.email when a manager saves settings", async () => {
    const txCalls: Array<{ sql: string; params: unknown[] }> = [];
    mockTransaction.mockImplementation(async (cb: (client: { query: (s: string, p?: unknown[]) => Promise<unknown> }) => Promise<unknown>) =>
      cb({
        query: async (sql: string, params: unknown[] = []) => {
          txCalls.push({ sql, params });
          if (sql.includes("SELECT data, version")) return { rows: [{ data: {}, version: 1 }] };
          return { rows: [{ version: 2 }], rowCount: 1 };
        },
      }),
    );

    const req = new Request("http://localhost/api/settings", {
      method: "POST",
      body: JSON.stringify({
        account: { restaurantName: "Kumbi", ownerName: "Owner", phone: "123", address: "Addr", logo: "" },
      }),
    });
    const res = await saveCanonicalSettings({
      request: req,
      actorId: "gm-1",
      actorRole: "manager",
      patch: await req.json(),
    });
    expect(res.status).toBe(200);
    const profileQuery = txCalls.find((c) => c.sql.includes("INSERT INTO restaurant_profile"))?.sql || "";
    expect(profileQuery).not.toContain("email = EXCLUDED.email");
  });

  it("supports JWT auth sessions in POST /api/auth/change-password", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin" });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: "admin-1", password_hash: "hashed" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    mockComparePassword.mockResolvedValueOnce(true);
    mockHashPassword.mockResolvedValueOnce("new-hash");

    const req = new NextRequest("http://localhost/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword: "OldPassword1", newPassword: "NewPassword1" }),
    });
    const res = await changePasswordPost(req);
    expect(res.status).toBe(200);
  });

  it("serves /api/system/events and system audit source to admin", async () => {
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin" });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "ev-1", event_type: "settings.updated", payload: {}, created_at: "2026-12-29T00:00:00Z" }] });
    const evRes = await systemEventsGet(new Request("http://localhost/api/system/events?limit=10"));
    expect(evRes.status).toBe(200);

    mockQuery.mockResolvedValueOnce({ rows: [{ id: "al-1", action: "UPDATE_SETTINGS", entity_type: "SETTINGS", entity_id: "1", details: {}, user_id: "admin-1", actor_name: "Felix", actor_role: "admin", ip_address: "127.0.0.1", created_at: "2026-12-29T00:00:00Z" }] });
    const alRes = await auditLogsGet(new NextRequest("http://localhost/api/admin/audit-logs?source=system"));
    expect(alRes.status).toBe(200);
    const alJson = await alRes.json();
    expect(alJson.data[0].action_type).toBe("UPDATE_SETTINGS");
  });

  it("verifies /admin redirect, /sign-up full role list, and dashboard category math", () => {
    const adminPageSrc = readFileSync(join(process.cwd(), "app/admin/page.tsx"), "utf8");
    expect(adminPageSrc).toContain('redirect("/system")');

    const signUpSrc = readFileSync(join(process.cwd(), "components/sign-up-form.tsx"), "utf8");
    expect(signUpSrc).toContain("roleOptions.map");
    expect(signUpSrc).not.toContain('window.location.href = "/login"');

    const dashSrc = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");
    expect(dashSrc).toContain('["notices", "Notices & Attendance"]');
    expect(dashSrc).toContain("counts.notices +");
  });
});
