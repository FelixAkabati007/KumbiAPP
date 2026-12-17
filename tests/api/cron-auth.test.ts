import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRunOperationalOutboxDrain = vi.fn();
const mockRunScheduledAutoCheckout = vi.fn();
const mockDispatchWorkforceShiftReminders = vi.fn();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: vi.fn(),
    getAll: vi.fn(() => []),
    set: vi.fn(),
  })),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/outbox-processor", () => ({
  runOperationalOutboxDrain: () => mockRunOperationalOutboxDrain(),
}));

vi.mock("@/lib/finance-backfill", () => ({
  backfillCanonicalFinancialLedger: vi.fn(async () => undefined),
}));

vi.mock("@/lib/property-time", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/property-time")>();
  return {
    ...actual,
    getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-17T00:00:00.000Z"),
  };
});

vi.mock("@/lib/attendance-service", () => ({
  runScheduledAutoCheckout: () => mockRunScheduledAutoCheckout(),
}));

vi.mock("@/lib/workforce-schedule", () => ({
  dispatchWorkforceShiftReminders: () => mockDispatchWorkforceShiftReminders(),
}));

describe("cron endpoint authorization & fail-closed behavior", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockResolvedValue({ rows: [{ count: 0 }], rowCount: 0 });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockRunOperationalOutboxDrain.mockResolvedValue({
      outbox: [{ id: "o1" }],
      remindersSent: 0,
      overstaysFlagged: 0,
    });
    mockRunScheduledAutoCheckout.mockResolvedValue({ updated: 1, records: [] });
    mockDispatchWorkforceShiftReminders.mockResolvedValue({ created: 3 });
  });

  afterEach(() => {
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalCronSecret;
  });

  it("rejects Bearer undefined when CRON_SECRET is unset across all cron routes", async () => {
    delete process.env.CRON_SECRET;

    const cleanup = await import("@/app/api/cron/cleanup-rate-limits/route");
    const reconcile = await import("@/app/api/cron/reconcile/route");
    const reminders = await import("@/app/api/v2/workforce/reminders/cron/route");
    const autoCheckout = await import("@/app/api/v2/attendance/auto-checkout/route");

    for (const handler of [cleanup.GET, reconcile.GET, reminders.GET, autoCheckout.GET]) {
      const req = new Request("http://localhost/api/cron/test", {
        headers: { authorization: "Bearer undefined" },
      });
      const res = await handler(req as never);
      expect(res.status).toBe(401);
    }
  });

  it("rejects wrong Bearer token when CRON_SECRET is configured", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";

    const cleanup = await import("@/app/api/cron/cleanup-rate-limits/route");
    const reconcile = await import("@/app/api/cron/reconcile/route");
    const reminders = await import("@/app/api/v2/workforce/reminders/cron/route");
    const autoCheckout = await import("@/app/api/v2/attendance/auto-checkout/route");

    for (const handler of [cleanup.GET, reconcile.GET, reminders.GET, autoCheckout.GET]) {
      const req = new Request("http://localhost/api/cron/test", {
        headers: { authorization: "Bearer wrong-token" },
      });
      const res = await handler(req as never);
      expect(res.status).toBe(401);
    }
  });

  it("accepts valid Bearer CRON_SECRET across all cron routes", async () => {
    process.env.CRON_SECRET = "super-secret-cron-token";

    const cleanup = await import("@/app/api/cron/cleanup-rate-limits/route");
    const reconcile = await import("@/app/api/cron/reconcile/route");
    const reminders = await import("@/app/api/v2/workforce/reminders/cron/route");
    const autoCheckout = await import("@/app/api/v2/attendance/auto-checkout/route");

    const authHeaders = { authorization: "Bearer super-secret-cron-token" };

    const cleanupRes = await cleanup.GET(new Request("http://localhost/api/cron/cleanup-rate-limits", { headers: authHeaders }));
    expect(cleanupRes.status).toBe(200);

    const reconcileRes = await reconcile.GET(new Request("http://localhost/api/cron/reconcile", { headers: authHeaders }));
    expect(reconcileRes.status).toBe(200);
    expect(mockRunOperationalOutboxDrain).toHaveBeenCalledTimes(1);

    const remindersRes = await reminders.GET(new Request("http://localhost/api/v2/workforce/reminders/cron", { headers: authHeaders }) as never);
    expect(remindersRes.status).toBe(200);

    const autoCheckoutRes = await autoCheckout.GET(new Request("http://localhost/api/v2/attendance/auto-checkout", { headers: authHeaders }) as never);
    expect(autoCheckoutRes.status).toBe(200);
  });
});
