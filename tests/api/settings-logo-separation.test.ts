import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/db", () => ({
  query: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(),
}));

import { GET as settingsGet } from "@/app/api/settings/route";
import { GET as settingsLogoGet } from "@/app/api/settings/logo/route";
import { saveCanonicalSettings } from "@/lib/canonical-settings-service";

describe("Settings Logo Separation & Caching", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { getSession } = await import("@/lib/auth");
    (getSession as unknown as Mock).mockResolvedValue({ id: "u-1", role: "admin" });
  });

  it("omits large base64 data URI from GET /api/settings and returns cached /api/settings/logo?v=... reference", async () => {
    const { query } = await import("@/lib/db");
    (query as unknown as Mock)
      .mockResolvedValueOnce({ rows: [{ data: { theme: "light" }, version: 3 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            restaurant_name: "Kumbisaly Heritage Hotel",
            owner_name: "Felix",
            email: "admin@kumbiapp.com",
            phone: "0535975442",
            address: "Offinso",
            has_logo: true,
            logo_hash: "abcdef1234567890",
            light_logo: null,
          },
        ],
      });

    const res = await settingsGet(new Request("http://localhost/api/settings"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.account.logo).toBe("/api/settings/logo?v=abcdef123456");
    expect(body.account.logo).not.toContain("data:image");
  });

  it("decodes data URI logo with ETag and 304 support in GET /api/settings/logo", async () => {
    const { query } = await import("@/lib/db");
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const dataUrl = `data:image/png;base64,${pngBase64}`;
    (query as unknown as Mock).mockResolvedValueOnce({ rows: [{ logo: dataUrl }] });

    const res1 = await settingsLogoGet(new NextRequest("http://localhost/api/settings/logo"));
    expect(res1.status).toBe(200);
    expect(res1.headers.get("content-type")).toBe("image/png");
    expect(res1.headers.get("cache-control")).toContain("max-age=300");
    const etag = res1.headers.get("etag");
    expect(etag).toBeTruthy();

    (query as unknown as Mock).mockResolvedValueOnce({ rows: [{ logo: dataUrl }] });
    const res304 = await settingsLogoGet(
      new NextRequest("http://localhost/api/settings/logo", {
        headers: { "if-none-match": etag! },
      }),
    );
    expect(res304.status).toBe(304);
  });

  it("preserves stored base64 logo in SQL when saving other settings with /api/settings/logo URL", async () => {
    const { transaction } = await import("@/lib/db");
    const queries: string[] = [];
    (transaction as unknown as Mock).mockImplementationOnce(async (cb) => {
      const client = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          queries.push(sql);
          if (sql.includes("SELECT data, version")) return { rows: [{ data: {}, version: 1 }] };
          return { rowCount: 1, rows: [{ version: 2 }] };
        }),
      };
      return cb(client);
    });

    const result = await saveCanonicalSettings({
      request: new Request("http://localhost/api/settings", { method: "POST" }),
      actorId: "admin-1",
      actorRole: "admin",
      patch: {
        expectedVersion: 1,
        account: {
          restaurantName: "Kumbisaly Heritage",
          logo: "/api/settings/logo?v=abcdef123456",
        },
      },
    });
    expect(result.status).toBe(200);
    const profileSql = queries.find((q) => q.includes("INSERT INTO restaurant_profile")) ?? "";
    expect(profileSql).toContain("CASE WHEN $6::text LIKE '/api/settings/logo%' THEN restaurant_profile.logo ELSE EXCLUDED.logo END");
  });
});
