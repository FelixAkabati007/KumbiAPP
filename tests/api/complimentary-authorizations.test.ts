import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canAccessApiRoute } from "@/lib/roles";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: vi.fn(async () => undefined),
}));

describe("complimentary authorization guest creation & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
  });

  it("does not insert a null surname for a single-word guest name", async () => {
    const source = await readFile(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../app/api/admin/complimentary-authorizations/route.ts",
      ),
      "utf8",
    );

    expect(source).toContain('guestParts.slice(1).join(" ") || ""');
    expect(source).not.toContain('guestParts.slice(1).join(" ") || null');
  });

  it("allows check-in roles through middleware for /api/admin/complimentary-authorizations while keeping /api/admin restricted", () => {
    for (const role of ["admin", "manager", "hotelManager", "frontDesk"]) {
      expect(canAccessApiRoute(role, "/api/admin/complimentary-authorizations")).toBe(true);
      expect(canAccessApiRoute(role, "/api/admin/complimentary-authorizations/export")).toBe(true);
      expect(canAccessApiRoute(role, "/api/admin/complimentary-authorizations/auth-1")).toBe(true);
    }

    expect(canAccessApiRoute("frontDesk", "/api/admin")).toBe(false);
    expect(canAccessApiRoute("manager", "/api/admin")).toBe(false);
    expect(canAccessApiRoute("hotelManager", "/api/admin")).toBe(false);

    for (const role of ["waiterWaitress", "kitchen", "housekeeping", "staff"]) {
      expect(canAccessApiRoute(role, "/api/admin/complimentary-authorizations")).toBe(false);
    }
  });

  it("allows admin, manager, hotelManager, and frontDesk to list, create, inspect, and export authorizations, while keeping revoke admin-only", async () => {
    const route = await import("@/app/api/admin/complimentary-authorizations/route");
    const detail = await import("@/app/api/admin/complimentary-authorizations/[id]/route");
    const exportRoute = await import("@/app/api/admin/complimentary-authorizations/export/route");

    mockGetSession.mockResolvedValueOnce(null);
    expect((await route.GET()).status).toBe(401);

    mockGetSession.mockResolvedValueOnce({ id: "w1", role: "waiterWaitress", email: "w@test.com" });
    expect(
      (
        await route.POST(
          new Request("http://localhost/api/admin/complimentary-authorizations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }),
        )
      ).status,
    ).toBe(403);

    const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    for (const role of ["frontDesk", "hotelManager", "manager", "admin"]) {
      mockGetSession.mockResolvedValue({ id: `u-${role}`, role, email: `${role}@test.com` });

      expect((await route.GET()).status).toBe(200);

      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: "auth-1",
            guest_name: "Mr. Frimpong",
            scope: "both",
            reservation_id: null,
            room_id: null,
            stay_nights: null,
            room_waived: false,
            folio_waived: true,
            approved_amount: "0",
            valid_until: futureIso,
            reason: "VIP guest",
            ceo_reference: "GUEST",
            status: "active",
            created_at: new Date().toISOString(),
          },
        ],
        rowCount: 1,
      });
      const postRes = await route.POST(
        new Request("http://localhost/api/admin/complimentary-authorizations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            guestName: "Mr. Frimpong",
            scope: "both",
            validUntil: futureIso,
            reason: "VIP guest",
            ceoReference: "GUEST",
          }),
        }),
      );
      expect(postRes.status).toBe(201);

      mockQuery.mockResolvedValueOnce({ rows: [{ id: "auth-1", guest_name: "Mr. Frimpong" }], rowCount: 1 });
      const detailRes = await detail.GET(
        new Request("http://localhost/api/admin/complimentary-authorizations/auth-1"),
        { params: Promise.resolve({ id: "auth-1" }) },
      );
      expect(detailRes.status).toBe(200);

      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
      const exportRes = await exportRoute.GET();
      expect(exportRes.status).toBe(200);
    }

    mockGetSession.mockResolvedValueOnce({ id: "fd1", role: "frontDesk", email: "fd@test.com" });
    const nonAdminRevoke = await route.PATCH(
      new Request("http://localhost/api/admin/complimentary-authorizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "auth-1" }),
      }),
    );
    expect(nonAdminRevoke.status).toBe(403);

    mockGetSession.mockResolvedValueOnce({ id: "a1", role: "admin", email: "admin@test.com" });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "auth-1", status: "revoked", revoked_at: new Date().toISOString() }],
      rowCount: 1,
    });
    const adminRevoke = await route.PATCH(
      new Request("http://localhost/api/admin/complimentary-authorizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "auth-1" }),
      }),
    );
    expect(adminRevoke.status).toBe(200);
  });

  it("links an existing confirmed reservation cleanly and waives room charges for hotel/both scopes", async () => {
    const route = await import("@/app/api/admin/complimentary-authorizations/route");
    const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    mockGetSession.mockResolvedValue({ id: "fd1", role: "frontDesk", email: "fd@test.com" });
    mockQuery
      // SELECT existing confirmed reservation
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "res-existing", guest_id: "g-1", room_id: "room-5", room_type_id: "rt-1" }],
      })
      // UPDATE guests SET is_vip = true
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      // INSERT complimentary_authorizations
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "auth-linked",
            guest_name: "Mr. Frimpong",
            scope: "both",
            reservation_id: "res-existing",
            room_id: "room-5",
            stay_nights: null,
            room_waived: true,
            folio_waived: true,
            approved_amount: "0",
            valid_until: futureIso,
            reason: "Existing VIP booking",
            ceo_reference: "CEO-1",
            status: "active",
            created_at: new Date().toISOString(),
          },
        ],
      })
      // INSERT complimentary_authorization_audit
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const res = await route.POST(
      new Request("http://localhost/api/admin/complimentary-authorizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestName: "Mr. Frimpong",
          scope: "both",
          reservationId: "res-existing",
          roomId: "room-5",
          validUntil: futureIso,
          reason: "Existing VIP booking",
          ceoReference: "CEO-1",
        }),
      }),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({
      id: "auth-linked",
      reservation_id: "res-existing",
      room_id: "room-5",
      room_waived: true,
    });
  });

  it("allows Admin to audit ended ('used') VIP sessions with itemized restaurant and room spendings", async () => {
    const detail = await import("@/app/api/admin/complimentary-authorizations/[id]/route");
    mockGetSession.mockResolvedValue({ id: "admin-1", role: "admin", email: "admin@test.com" });

    let capturedSql = "";
    mockQuery.mockImplementationOnce(async (sql: string) => {
      capturedSql = sql;
      return {
        rowCount: 1,
        rows: [
          {
            id: "auth-ended",
            guest_name: "joe",
            scope: "both",
            status: "used",
            approved_amount: "0",
            used_amount: "253.00",
            remaining_amount: null,
            hotel_waived: "250.00",
            restaurant_waived: "3.00",
            folio_waived: "0",
            reservation_number: "VIP-20261218-0001",
            reservation_status: "checked_out",
            room_number: "5",
            checked_out_at: "2026-12-18T05:00:00.000Z",
            usage: [
              {
                id: "u-2",
                transaction_type: "restaurant",
                order_number: "FO-1234",
                amount_used: "3.00",
                order_items: [{ name: "Water", quantity: 1, price: 3 }],
              },
            ],
            audit_log: [{ id: "al-1", action: "checked_out" }],
          },
        ],
      };
    });

    const res = await detail.GET(
      new Request("http://localhost/api/admin/complimentary-authorizations/auth-ended"),
      { params: Promise.resolve({ id: "auth-ended" }) },
    );

    expect(res.status).toBe(200);
    expect(capturedSql).toContain("kitchen_orderitems");
    expect(capturedSql).toContain("kitchenorders ko");
    expect(capturedSql).toContain("hotel_waived");
    expect(capturedSql).toContain("restaurant_waived");
    expect(capturedSql).toContain("checked_out_at");
    const body = await res.json();
    expect(body.status).toBe("used");
    expect(body.restaurant_waived).toBe("3.00");
    expect(body.usage[0].order_items).toHaveLength(1);
  });
});
