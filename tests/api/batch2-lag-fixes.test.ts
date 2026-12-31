import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const mockQuery = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  getClient: vi.fn(),
  transaction: vi.fn(),
}));

import { GET as publicBrandGet } from "@/app/api/public/brand/route";
import { GET as manifestGet } from "@/app/manifest.webmanifest/route";
import { fetchSettings } from "@/lib/settings";

describe("Batch 2 Frontend & Backend Lag Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (typeof localStorage !== "undefined") localStorage.clear();
  });

  it("normalizes inline base64 logos to /api/settings/logo?v=... in GET /api/public/brand while supporting ?includeLogo=1", async () => {
    const sampleDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    mockQuery.mockResolvedValue({
      rows: [
        {
          restaurant_name: "Kumbisaly Heritage Hotel & Restaurant",
          owner_name: "Management",
          email: "info@kumbisaly.com",
          phone: "0535975442",
          address: "Offinso",
          logo: sampleDataUrl,
          updated_at: "2026-12-30T10:00:00.000Z",
        },
      ],
    });

    const res = await publicBrandGet(new Request("http://localhost/api/public/brand"));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.logo).toMatch(/^\/api\/settings\/logo\?v=[a-f0-9]+$/);
    expect(res.headers.get("Cache-Control")).toContain("max-age=60");

    const fullRes = await publicBrandGet(new Request("http://localhost/api/public/brand?includeLogo=1"));
    const fullBody = await fullRes.json();
    expect(fullBody.logo).toBe(sampleDataUrl);
  });

  it("serves /manifest.webmanifest statically without hitting PostgreSQL", async () => {
    const res = await manifestGet();
    expect(res.status).toBe(200);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(res.headers.get("Cache-Control")).toContain("public, max-age=3600");
    const json = await res.json();
    expect(json.icons?.[0]?.src).toContain("/favicon.ico");
  });

  it("deduplicates simultaneous fetchSettings() calls into a single HTTP request", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ theme: "light", account: { restaurantName: "Kumbi" } }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const [a, b, c] = await Promise.all([fetchSettings(), fetchSettings(), fetchSettings()]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(a.account.restaurantName).toBe("Kumbi");
      expect(b.account.restaurantName).toBe("Kumbi");
      expect(c.account.restaurantName).toBe("Kumbi");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("isolates usePropertyTime out of large page roots and eliminates dual hotel SSE", () => {
    const paymentsSrc = readFileSync(path.join(process.cwd(), "app/payments/page.tsx"), "utf8");
    const posSrc = readFileSync(path.join(process.cwd(), "app/pos/page.tsx"), "utf8");
    const checkInSrc = readFileSync(path.join(process.cwd(), "app/hotels/check-in/page.tsx"), "utf8");
    const staffSrc = readFileSync(path.join(process.cwd(), "app/staff/page.tsx"), "utf8");
    const bellSrc = readFileSync(path.join(process.cwd(), "components/notification-bell.tsx"), "utf8");
    const liveSyncSrc = readFileSync(path.join(process.cwd(), "components/hotels/live-sync.tsx"), "utf8");
    const systemSyncSrc = readFileSync(path.join(process.cwd(), "hooks/use-system-sync.ts"), "utf8");

    expect(paymentsSrc).not.toContain("usePropertyTime");
    expect(checkInSrc).not.toContain("usePropertyTime");
    expect(posSrc).toContain("PosReceiptDateTimeRows");
    expect(posSrc).toContain("cartQtyById");
    expect(staffSrc).toContain("StaffLiveShiftStatusBanner");
    expect(bellSrc).toContain("NotificationShiftReminderDetails");
    expect(bellSrc).toContain("refreshWhenHidden: false");
    expect(liveSyncSrc).not.toContain("/api/hotels/events");
    expect(systemSyncSrc).toContain("sharedInFlight");
  });
});
