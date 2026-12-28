import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

describe("UI responsiveness, low-vision typography, and runtime performance guards", () => {
  it("loads Atkinson Hyperlegible and enables accessible mobile zoom in app/layout.tsx", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toContain("Atkinson_Hyperlegible");
    expect(layout).toContain("--font-sans");
    expect(layout).toContain("userScalable: true");
    expect(layout).not.toContain("userScalable: false");
    expect(layout).toContain("kumbi_text_scale");
  });

  it("wires accessible text scaling and sticky-safe overflow-x: clip in app/globals.css", () => {
    const css = read("app/globals.css");
    expect(css).toContain('html[data-text-scale="lg"]');
    expect(css).toContain('html[data-text-scale="xl"]');
    expect(css).toContain("overflow-x: clip;");
    expect(css).toContain(".workspace-navbar");
    expect(css).toContain(".workspace-page-container");
  });

  it("provides a persisted text-size selector inside UserNav", () => {
    const userNav = read("components/user-nav.tsx");
    expect(userNav).toContain("TEXT_SCALE_OPTIONS");
    expect(userNav).toContain("kumbi_text_scale");
    expect(userNav).toContain("Readable text size");
  });

  it("avoids whole-tree MutationObserver DOM scans and per-route theme refetches", () => {
    const sanitizer = read("components/dom-sanitizer.tsx");
    expect(sanitizer).toContain("subtree: false");
    expect(sanitizer).not.toContain("createTreeWalker");

    const themeCtrl = read("components/theme/theme-controller.tsx");
    expect(themeCtrl).toContain("[isMounted, userId, setTheme]");
    expect(themeCtrl).not.toContain("[isMounted, userId, pathname, setTheme]");
  });

  it("isolates 1-second PropertyClock ticks from DashboardContent in app/page.tsx", () => {
    const dash = read("app/page.tsx");
    expect(dash).toContain("function LiveAttendanceShiftStatus");
    expect(dash).not.toContain("const [attendanceLoaded, setAttendanceLoaded] = useState(false);\n  const { currentTime } = usePropertyTime();");
    expect(dash).not.toContain("md:hover:scale-105");
  });

  it("enforces bounded visible vertical-scroll-panel containers across all departments", () => {
    const css = read("app/globals.css");
    expect(css).toContain(".vertical-scroll-panel");
    expect(css).toContain("scrollbar-width: thin !important;");

    const targets = [
      "app/hotels/reservations/page.tsx",
      "app/hotels/check-in/page.tsx",
      "app/hotels/rooms/page.tsx",
      "app/hotels/housekeeping/page.tsx",
      "components/admin/complimentary-authorizations-panel.tsx",
      "app/finance/page.tsx",
      "components/refunds/RefundList.tsx",
      "components/finance/payroll-desk.tsx",
      "components/operations/operations-workspace.tsx",
      "app/events/page.tsx",
      "app/gym/page.tsx",
      "app/attendance/page.tsx",
      "app/attendance/reports/page.tsx",
      "app/staff/page.tsx",
      "app/complaints/page.tsx",
      "app/performance/page.tsx",
      "components/settings/staff-management-panel.tsx",
      "components/settings/staff-schedule-panel.tsx",
      "components/system/admin-observability-panels.tsx",
    ];

    for (const file of targets) {
      expect(read(file)).toContain("vertical-scroll-panel");
    }
  });

  it("enables visible vertical scrolling inside all Dialog and AlertDialog boxes", () => {
    expect(read("components/ui/dialog.tsx")).toContain("vertical-scroll-panel");
    expect(read("components/ui/alert-dialog.tsx")).toContain("vertical-scroll-panel");
    expect(read("app/globals.css")).toContain('[role="dialog"]:not(.overflow-hidden)');
    expect(read("components/global-search.tsx")).toContain("vertical-scroll-panel");
    expect(read("app/menu/page.tsx")).toContain("vertical-scroll-panel");
    expect(read("app/inventory/page.tsx")).toContain("vertical-scroll-panel");
    expect(read("app/pos/page.tsx")).toContain("vertical-scroll-panel");
  });

  it("removes the utensil icon before the dashboard title and uses a cycle symbol for software updates", () => {
    const dash = read("app/page.tsx");
    expect(dash).not.toContain(
      '<Utensils className="h-5 w-5 sm:h-6 sm:w-6 text-orange-600 dark:text-orange-400 shrink-0" aria-hidden="true" />',
    );
    const updateMenu = read("components/app-update-menu.tsx");
    expect(updateMenu).toContain("<RefreshCw");
    expect(updateMenu).not.toContain("<Sparkles");
  });

  it("uses responsive workspace-navbar containers across department workspaces without clipped floating badges", () => {
    const css = read("app/globals.css");
    expect(css).toContain(".workspace-navbar-inner");
    expect(css).toContain(".workspace-navbar-brand");
    expect(css).toContain(".workspace-navbar-actions");
    expect(css).toContain("120rem");

    const departmentPagesWithNavbar = [
      "app/pos/page.tsx",
      "app/finance/page.tsx",
      "app/inventory/page.tsx",
      "app/kitchen/page.tsx",
      "app/order-display/page.tsx",
      "app/menu/page.tsx",
      "app/expenses/page.tsx",
      "app/payroll/page.tsx",
      "app/payments/page.tsx",
      "app/refunds/page.tsx",
      "app/reports/page.tsx",
      "app/events/page.tsx",
      "components/events/event-detail-workspace.tsx",
      "app/gym/page.tsx",
      "app/hotels/reservations/page.tsx",
      "app/hotels/check-in/page.tsx",
      "app/hotels/housekeeping/page.tsx",
      "app/hotels/rooms/page.tsx",
      "app/hotel-split-workspace/page.tsx",
      "components/operations/operations-workspace.tsx",
      "app/attendance/page.tsx",
      "app/attendance/reports/page.tsx",
      "app/staff/page.tsx",
      "app/announcements/page.tsx",
      "app/settings/page.tsx",
      "app/system/page.tsx",
      "app/receipt/page.tsx",
    ];

    for (const file of departmentPagesWithNavbar) {
      expect(read(file)).toContain("workspace-navbar");
    }

    expect(read("app/complaints/page.tsx")).toContain("<WorkspaceHeader");
    expect(read("app/inventory/page.tsx")).not.toContain("-top-2.5 -right-2.5");
  });
});
