import { beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockLogAudit = vi.fn();
const mockPublishRealtime = vi.fn();
const mockSyncShortStayRoomCharges = vi.fn();
const mockRequirePermission = vi.fn();
const mockGetCanonicalTransactionTimestamp = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: (...args: unknown[]) => mockPublishRealtime(...args),
}));

vi.mock("@/lib/services/hotel-folio", () => ({
  syncShortStayRoomCharges: (...args: unknown[]) =>
    mockSyncShortStayRoomCharges(...args),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: (...args: unknown[]) =>
    mockGetCanonicalTransactionTimestamp(...args),
}));

import {
  getShortStayAlertStatus,
  SHORT_STAY_DURATION_MINUTES,
  SHORT_STAY_REMINDER_MINUTES,
  SHORT_STAY_WARNING_AFTER_MINUTES,
} from "@/lib/hotels/short-stay";
import { dispatchShortStayAlerts } from "@/lib/hotels/short-stay-alerts";
import { POST as alertsPost } from "@/app/api/hotels/short-stay/alerts/route";

describe("Short-Stay 2-Hour Alert & 2h 10m Escalation (Authoritative Clock)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockLogAudit.mockResolvedValue(undefined);
    mockPublishRealtime.mockResolvedValue(undefined);
    mockSyncShortStayRoomCharges.mockResolvedValue({ addedBlocks: 1, billableBlocks: 2 });
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-fd", name: "Reception", email: "fd@kumbi.com", role: "frontDesk" },
      error: null,
    });
  });

  it("evaluates active, 2h warning (10m remaining), and 2h 10m overstay phases precisely", () => {
    expect(SHORT_STAY_DURATION_MINUTES).toBe(130);
    expect(SHORT_STAY_WARNING_AFTER_MINUTES).toBe(120);
    expect(SHORT_STAY_REMINDER_MINUTES).toBe(10);

    const checkInAt = new Date("2026-12-29T16:00:00.000Z");
    const dueAt = new Date("2026-12-29T18:10:00.000Z"); // +130m

    const before2h = getShortStayAlertStatus({
      checkInAt,
      checkoutDueAt: dueAt,
      stayType: "short_stay",
      roomNumber: "19",
      roomTypeName: "Short Time",
      now: new Date(checkInAt.getTime() + 119 * 60_000 + 59_000),
    });
    expect(before2h?.phase).toBe("active");

    const atExactly2h = getShortStayAlertStatus({
      checkInAt,
      checkoutDueAt: dueAt,
      stayType: "short_stay",
      roomNumber: "19",
      roomTypeName: "Short Time",
      now: new Date(checkInAt.getTime() + 120 * 60_000),
    });
    expect(atExactly2h?.phase).toBe("warning");
    expect(atExactly2h?.remainingMs).toBe(10 * 60_000);

    const at2h10m = getShortStayAlertStatus({
      checkInAt,
      checkoutDueAt: dueAt,
      stayType: "short_stay",
      roomNumber: "19",
      roomTypeName: "Short Time",
      now: new Date(checkInAt.getTime() + 130 * 60_000),
    });
    expect(at2h10m?.phase).toBe("overstay");
    expect(at2h10m?.overstayMs).toBe(0);
  });

  it("dispatches 2h warning notifications & audit log at 120m elapsed using authoritative clock", async () => {
    const checkInAt = "2026-12-29T16:00:00.000Z";
    const twoHoursLater = "2026-12-29T18:01:00.000Z";

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM public.reservations r") && sql.includes("r.status = 'checked_in'")) {
        return {
          rows: [
            {
              id: "res-19",
              reservation_number: "RES-SHORT-19",
              stay_type: "short_stay",
              check_in_at: checkInAt,
              checkout_due_at: "2026-12-29T18:10:00.000Z",
              reminder_sent_at: null,
              overstay_started_at: null,
              room_id: "rm-19",
              room_number: "19",
              room_type_name: "Short Time",
              guest_name: "Adwoa Mensah",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("SET reminder_sent_at =")) {
        return { rows: [{ id: "res-19" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO public.notifications")) {
        return { rows: [{ id: "n-1" }, { id: "n-2" }], rowCount: 2 };
      }
      return { rows: [], rowCount: 0 };
    });

    const result = await dispatchShortStayAlerts({ referenceTimestamp: twoHoursLater });
    expect(result).toEqual({ warningsCreated: 2, overstaysCreated: 0, evaluated: 1 });
    expect(mockSyncShortStayRoomCharges).not.toHaveBeenCalled();
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "SHORT_STAY_TWO_HOUR_ALERT",
        entityId: "res-19",
        occurredAt: twoHoursLater,
      }),
    );
    expect(mockPublishRealtime).toHaveBeenCalledWith("notifications.updated", "short-stay");
  });

  it("uses getCanonicalTransactionTimestamp in POST /api/hotels/short-stay/alerts and escalates overstay at 131m", async () => {
    const checkInAt = "2026-12-29T16:00:00.000Z";
    const authoritativeOverstayNow = "2026-12-29T18:11:00.000Z";
    mockGetCanonicalTransactionTimestamp.mockResolvedValue(authoritativeOverstayNow);

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM public.reservations r") && sql.includes("r.status = 'checked_in'")) {
        return {
          rows: [
            {
              id: "res-20",
              reservation_number: "RES-SHORT-20",
              stay_type: "short_stay",
              check_in_at: checkInAt,
              checkout_due_at: "2026-12-29T18:10:00.000Z",
              reminder_sent_at: "2026-12-29T18:00:00.000Z",
              overstay_started_at: null,
              room_id: "rm-20",
              room_number: "20",
              room_type_name: "Short Time",
              guest_name: "Darrell Mensah",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("SET overstay_started_at =")) {
        return { rows: [{ id: "res-20" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO public.notifications")) {
        return { rows: [{ id: "n-over-1" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await alertsPost();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      warningsCreated: 0,
      overstaysCreated: 1,
      evaluated: 1,
      authoritativeNow: authoritativeOverstayNow,
    });
    expect(mockSyncShortStayRoomCharges).toHaveBeenCalledWith(
      expect.anything(),
      "res-20",
      new Date(authoritativeOverstayNow),
    );
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "SHORT_STAY_OVERSTAY_ALERT",
        entityId: "res-20",
        occurredAt: authoritativeOverstayNow,
      }),
    );
  });
});
