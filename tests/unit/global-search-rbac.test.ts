import { describe, expect, it } from "vitest";
import { getPermittedSearchDestinations } from "@/components/global-search";
import {
  ALL_USER_ROLES,
  canAccessPageRoute,
  managementRoles,
  type UserRole,
} from "@/lib/roles";

describe("GlobalSearch (Search workspaces) 12-Role RBAC & Attendance Security", () => {
  it("never exposes a route in Search workspaces that is forbidden by ROUTE_PERMISSIONS / middleware", () => {
    for (const role of ALL_USER_ROLES) {
      const results = getPermittedSearchDestinations({ role });
      expect(results.length).toBeGreaterThan(0);

      for (const item of results) {
        const cleanPath = item.href.split("?")[0];
        expect(
          canAccessPageRoute(role, cleanPath),
          `Role "${role}" received forbidden route "${item.href}" in GlobalSearch`,
        ).toBe(true);

        if (item.managementOnly) {
          expect(managementRoles).toContain(role);
        }
      }
    }
  });

  it("blocks restaurantManager from /payroll and /operations in GlobalSearch and RolePermissions", () => {
    const rmRoutes = getPermittedSearchDestinations({ role: "restaurantManager" }).map(
      (item) => item.href,
    );
    expect(rmRoutes).not.toContain("/payroll");
    expect(rmRoutes).not.toContain("/operations");
    expect(rmRoutes).not.toContain("/settings");
    expect(rmRoutes).not.toContain("/system");
    expect(rmRoutes).not.toContain("/hotels/check-in");
    expect(rmRoutes).toContain("/pos");
    expect(rmRoutes).toContain("/kitchen");
    expect(rmRoutes).toContain("/menu");
    expect(rmRoutes).toContain("/inventory");
    expect(canAccessPageRoute("restaurantManager", "/operations")).toBe(false);
    expect(canAccessPageRoute("restaurantManager", "/payroll")).toBe(false);
  });

  it("blocks operational workspaces when attendanceRestricted is true until attendance is verified", () => {
    const lockedRoles: UserRole[] = [
      "staff",
      "kitchen",
      "frontDesk",
      "restaurantFrontDesk",
      "waiterWaitress",
      "housekeeping",
    ];
    for (const role of lockedRoles) {
      const lockedResults = getPermittedSearchDestinations({
        role,
        attendanceRestricted: true,
        sectionAccess: {},
      });
      expect(lockedResults).toHaveLength(1);
      expect(lockedResults[0]?.href).toBe("/staff/attendance");
    }
  });

  it("fails closed for unauthenticated or unknown roles and keeps sensitive routes strictly role-isolated", () => {
    expect(getPermittedSearchDestinations({ role: null })).toEqual([]);
    expect(getPermittedSearchDestinations({ role: undefined })).toEqual([]);
    expect(getPermittedSearchDestinations({ role: "superuser" })).toEqual([]);

    const gmItems = getPermittedSearchDestinations({ role: "manager" });
    const gmSettings = gmItems.find((i) => i.href === "/settings");
    expect(gmSettings).toBeDefined();
    expect(gmSettings?.description.toLowerCase()).not.toContain("staff");

    const hkRoutes = getPermittedSearchDestinations({ role: "housekeeping" }).map(
      (i) => i.href,
    );
    expect(hkRoutes).toContain("/hotels/housekeeping");
    expect(hkRoutes).toContain("/hotels/rooms");
    expect(hkRoutes).not.toContain("/hotels/check-in");
    expect(hkRoutes).not.toContain("/hotels/reservations");
    expect(hkRoutes).not.toContain("/finance");
    expect(hkRoutes).not.toContain("/settings");
    expect(hkRoutes).not.toContain("/system");
    expect(hkRoutes).not.toContain("/inventory");

    const fdRoutes = getPermittedSearchDestinations({ role: "frontDesk" }).map(
      (i) => i.href,
    );
    expect(fdRoutes).toContain("/hotels/check-in");
    expect(fdRoutes).toContain("/hotels/reservations");
    expect(fdRoutes).not.toContain("/pos");
    expect(fdRoutes).not.toContain("/kitchen");
    expect(fdRoutes).not.toContain("/finance");
    expect(fdRoutes).not.toContain("/payroll");
    expect(fdRoutes).not.toContain("/settings");
    expect(fdRoutes).not.toContain("/system");
  });

  it("tailors Performance description so non-managers do not see management-only wording", () => {
    const waiterPerf = getPermittedSearchDestinations({ role: "waiterWaitress" }).find(
      (i) => i.href === "/performance",
    );
    expect(waiterPerf).toBeDefined();
    expect(waiterPerf?.description.toLowerCase()).not.toContain("award");

    const gmPerf = getPermittedSearchDestinations({ role: "manager" }).find(
      (i) => i.href === "/performance",
    );
    expect(gmPerf?.description.toLowerCase()).toContain("award");
  });
});
