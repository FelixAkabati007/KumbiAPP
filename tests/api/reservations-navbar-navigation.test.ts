import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { canAccessPageRoute, hasPermission } from "@/lib/roles";

describe("reservation navbar Check-In / Check-Out shortcut & handoff", () => {
  it("renders a permission-gated Check-In / Check-Out button in the reservations navbar and row actions", () => {
    const reservationsSource = readFileSync(
      path.join(process.cwd(), "app/hotels/reservations/page.tsx"),
      "utf8",
    );
    const checkInSource = readFileSync(
      path.join(process.cwd(), "app/hotels/check-in/page.tsx"),
      "utf8",
    );

    expect(reservationsSource).toContain("Check-In / Check-Out");
    expect(reservationsSource).toContain('"/hotels/check-in"');
    expect(reservationsSource).toContain('hasPermission(user.role as UserRole, "checkIn")');
    expect(reservationsSource).toContain('hasPermission(user.role as UserRole, "checkOut")');
    expect(reservationsSource).toContain("/hotels/check-in?tab=check-in&search=");
    expect(reservationsSource).toContain("/hotels/check-in?tab=check-out&search=");

    expect(checkInSource).toContain('new URLSearchParams(window.location.search)');
    expect(checkInSource).toContain('setActiveTab(requestedTab)');
    expect(checkInSource).toContain("setCheckoutSearchTerm");
  });

  it("allows every reservation-enabled role to access /hotels/check-in", () => {
    for (const role of ["admin", "manager", "hotelManager", "frontDesk"] as const) {
      expect(hasPermission(role, "reservations")).toBe(true);
      expect(hasPermission(role, "checkIn")).toBe(true);
      expect(hasPermission(role, "checkOut")).toBe(true);
      expect(canAccessPageRoute(role, "/hotels/check-in")).toBe(true);
    }
  });
});
