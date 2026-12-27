import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  canAccessApiRoute,
  canAccessPageRoute,
  canPerformAction,
  hasPermission,
} from "@/lib/roles";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: vi.fn(),
}));

import { requireFinanceAccess } from "@/lib/api-auth";
import { GET as managerOverviewGet } from "@/app/api/manager/overview/route";
import { GET as adminStaffGet } from "@/app/api/admin/staff/route";
import { POST as adminStaffPasswordResetPost } from "@/app/api/admin/staff/[id]/password-reset/route";

describe("General Manager (manager) Role & Cross-Department Audit Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("aligns middleware API/page permissions and RoleGuard capabilities for General Manager", () => {
    expect(canAccessPageRoute("manager", "/settings")).toBe(true);
    expect(canAccessPageRoute("manager", "/system")).toBe(true);

    // Unblocked GM endpoints previously caught under /api/admin prefix or /api/chef
    expect(canAccessApiRoute("manager", "/api/admin/termination-requests")).toBe(true);
    expect(canAccessApiRoute("manager", "/api/admin/work-schedules")).toBe(true);
    expect(canAccessApiRoute("manager", "/api/chef/recipes")).toBe(true);
    expect(canAccessApiRoute("manager", "/api/manager/overview")).toBe(true);

    // Admin-only endpoints (including Staff Accounts & password reset) remain strictly restricted from General Manager
    expect(canAccessApiRoute("manager", "/api/admin/staff")).toBe(false);
    expect(canAccessApiRoute("manager", "/api/admin/staff/123")).toBe(false);
    expect(canAccessApiRoute("manager", "/api/admin/staff/123/password-reset")).toBe(false);
    expect(canAccessApiRoute("admin", "/api/admin/staff")).toBe(true);
    expect(canAccessApiRoute("manager", "/api/admin/audit-logs")).toBe(false);
    expect(canAccessApiRoute("manager", "/api/admin/data-reset")).toBe(false);
    expect(canAccessApiRoute("manager", "/api/admin/users")).toBe(false);
    expect(hasPermission("manager", "system")).toBe(false);

    // GM can edit menu items via requireCapability('menu', 'edit'), while admin retains inventory.manage
    expect(canPerformAction("manager", "menu", "edit")).toBe(true);
    expect(canPerformAction("manager", "inventory", "manage")).toBe(false);
  });

  it("blocks General Manager from Staff Accounts API & UI in Application Settings", async () => {
    mockGetSession.mockResolvedValue({ id: "gm-1", role: "manager", email: "gm@kumbiapp.com" });

    const staffListRes = await adminStaffGet(new NextRequest("http://localhost/api/admin/staff"));
    expect(staffListRes.status).toBe(403);

    const resetRes = await adminStaffPasswordResetPost(
      new NextRequest("http://localhost/api/admin/staff/11111111-1111-4111-8111-111111111111/password-reset", {
        method: "POST",
        body: JSON.stringify({ reason: "Suspicious login detected by security" }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) },
    );
    expect(resetRes.status).toBe(403);

    mockGetSession.mockResolvedValueOnce({ id: "adm-1", role: "admin", email: "admin@kumbiapp.com" });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const adminStaffListRes = await adminStaffGet(new NextRequest("http://localhost/api/admin/staff"));
    expect(adminStaffListRes.status).toBe(200);

    const settingsSrc = readFileSync(join(process.cwd(), "app/settings/page.tsx"), "utf8");
    expect(settingsSrc).toContain("{isAdmin && <StaffManagementPanel");

    const panelSrc = readFileSync(join(process.cwd(), "components/settings/staff-management-panel.tsx"), "utf8");
    expect(panelSrc).toContain("if (!isAdminActor)");
  });

  it("grants GM read-only Finance oversight when a Finance Manager is active while keeping writes strict", async () => {
    mockGetSession.mockResolvedValue({ id: "gm-1", role: "manager" });
    mockQuery.mockResolvedValue({ rows: [{ has_manager: true }] });

    const writeCheck = await requireFinanceAccess();
    expect(writeCheck.session).toBeNull();
    expect(writeCheck.error?.status).toBe(403);

    const readCheck = await requireFinanceAccess({ allowManagerReadOnly: true });
    expect(readCheck.error).toBeNull();
    expect(readCheck.session?.role).toBe("manager");
    expect(readCheck.readOnlyOversight).toBe(true);
    expect(readCheck.actingAuthority).toBe(false);
  });

  it("grants GM acting Finance authority when no active Finance Manager exists", async () => {
    mockGetSession.mockResolvedValue({ id: "gm-1", role: "manager" });
    mockQuery.mockResolvedValue({ rows: [{ has_manager: false }] });

    const access = await requireFinanceAccess();
    expect(access.error).toBeNull();
    expect(access.actingAuthority).toBe(true);
    expect(access.readOnlyOversight).toBe(false);
  });

  it("serves Executive Approvals & Property Pulse only to admin and manager", async () => {
    mockGetSession.mockResolvedValueOnce({ id: "fd-1", role: "frontDesk" });
    const denied = await managerOverviewGet();
    expect(denied.status).toBe(403);

    mockGetSession.mockResolvedValueOnce({ id: "gm-1", role: "manager" });
    mockQuery.mockResolvedValue({ rows: [{ count: 3 }] });
    const allowed = await managerOverviewGet();
    expect(allowed.status).toBe(200);
    const body = await allowed.json();
    expect(body.role).toBe("manager");
    expect(body.metrics.pendingAttendance).toBe(3);
    expect(body.metrics.pendingRefunds).toBe(3);
    expect(body.metrics.pendingInventoryReviews).toBe(6);
  });
});
