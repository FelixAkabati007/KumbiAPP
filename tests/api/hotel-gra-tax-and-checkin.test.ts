import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { calculateHotelStayPricing } from "@/lib/hotels/stay-pricing";
import { defaultTaxConfiguration } from "@/lib/tax-calc";

const mockRequirePermission = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRecordFinancialLedgerEntry = vi.fn();

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/financial-ledger", () => ({
  recordFinancialLedgerEntry: (...args: unknown[]) =>
    mockRecordFinancialLedgerEntry(...args),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn(async () => "2026-12-29T15:00:00.000Z"),
}));

vi.mock("@/lib/tax", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tax")>();
  return {
    ...actual,
    getTaxConfiguration: vi.fn(async () => ({
      ...actual.defaultTaxConfiguration,
      enabled: true,
      appliesToRooms: true,
      appliesToPos: true,
      appliesToEvents: true,
      appliesToGym: true,
      vatRate: 15,
      nhilRate: 2.5,
      getFundRate: 2.5,
      tourismLevyRate: 1.0,
      tourismLevyEnabled: true,
      covidLevyEnabled: false,
      covidLevyRate: 0,
      pricingMode: "exclusive" as const,
    })),
  };
});

import { POST as reservationPost } from "@/app/api/hotels/reservations/route";
import { POST as preCheckInPaymentPost } from "@/app/api/hotels/reservations/[id]/payment/route";
import { GET as hotelReceiptGet } from "@/app/api/hotels/receipts/[receiptId]/route";

describe("Hotel Statutory GRA VAT & Check-In Payment Alignment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-fd", name: "Reception", email: "fd@kumbiapp.com", role: "frontDesk" },
      error: null,
    });
    mockTransaction.mockImplementation(async (cb) => cb({ query: mockQuery }));
    mockRecordFinancialLedgerEntry.mockResolvedValue({ id: "led-1" });
  });

  it("computes GRA compounded statutory levies consistently for room bookings", () => {
    const pricing = calculateHotelStayPricing({
      basePricePerNight: 150,
      checkInDate: "2026-12-29",
      checkOutDate: "2026-12-29",
      stayType: "short_stay",
      taxConfig: defaultTaxConfiguration,
    });

    expect(pricing.nights).toBe(1);
    expect(pricing.grossSubtotal).toBe(150);
    expect(pricing.taxableSubtotal).toBe(150);
    expect(pricing.taxResult.breakdown.nhil).toBe(3.75);
    expect(pricing.taxResult.breakdown.getFund).toBe(3.75);
    expect(pricing.taxResult.breakdown.tourism).toBe(1.5);
    expect(pricing.taxResult.breakdown.vat).toBe(23.85);
    expect(pricing.taxAmount).toBe(32.85);
    expect(pricing.totalPayable).toBe(182.85);

    const stored = calculateHotelStayPricing({
      basePricePerNight: 150,
      stayType: "short_stay",
      taxConfig: defaultTaxConfiguration,
      storedBaseSubtotal: 150,
      storedDiscountAmount: 0,
      storedTaxAmount: 32.85,
      storedTotalPrice: 182.85,
    });
    expect(stored.totalPayable).toBe(182.85);
    expect(stored.taxAmount).toBe(32.85);
  });

  it("persists GRA subtotal, tax_amount, breakdown, and taxed total_price on reservation creation", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("ALTER TABLE reservations")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT name FROM room_types")) return { rows: [{ name: "Executive Room" }], rowCount: 1 };
      if (sql.includes("SELECT base_price FROM room_types")) return { rows: [{ base_price: "300.00" }], rowCount: 1 };
      if (sql.includes("SELECT COUNT(*) AS available")) return { rows: [{ available: "3" }], rowCount: 1 };
      if (sql.includes("AS number FROM reservations")) return { rows: [{ number: "RES2026122900003" }], rowCount: 1 };
      if (sql.includes("INSERT INTO reservations")) {
        return {
          rows: [{ id: "res-new", guest_id: "g-1", reservation_number: "RES2026122900003", total_price: "365.70", tax_amount: "65.70" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    });

    const req = new NextRequest("http://localhost/api/hotels/reservations", {
      method: "POST",
      body: JSON.stringify({
        guestId: "11111111-1111-4111-8111-111111111111",
        roomTypeId: "22222222-2222-4222-8222-222222222222",
        checkInDate: "2026-12-30",
        checkOutDate: "2026-12-31",
        numberOfGuests: 1,
      }),
    });
    const res = await reservationPost(req);
    expect(res.status).toBe(201);

    const insertCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("INSERT INTO reservations"));
    expect(insertCall?.[1]?.[6]).toBe(365.7); // total_price = 300 + 21.9% (65.70)
    expect(insertCall?.[1]?.[14]).toBe(300); // base_subtotal
    expect(insertCall?.[1]?.[15]).toBe(0); // discount_amount
    expect(insertCall?.[1]?.[16]).toBe(65.7); // tax_amount
  });

  it("charges GRA tax-inclusive total on unpaid legacy reservation at pre-check-in payment and syncs reservation columns", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM reservations r") && sql.includes("FOR UPDATE OF r")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: "res-legacy",
              reservation_number: "RES2026122900002",
              status: "confirmed",
              room_id: null,
              total_price: "150.00",
              base_subtotal: null,
              discount_amount: "0.00",
              tax_amount: null,
              tax_breakdown: null,
              discount_percent: "0.00",
              stay_type: "short_stay",
              check_in_date: "2026-12-29",
              check_out_date: "2026-12-29",
              base_price: "150.00",
              room_type_name: "Short Time",
              guest_name: "Adwoa",
              is_vip: false,
            },
          ],
        };
      }
      if (sql.includes("SELECT id FROM transactions")) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [] };
    });

    const res = await preCheckInPaymentPost(
      new NextRequest("http://localhost/api/hotels/reservations/res-legacy/payment", {
        method: "POST",
        body: JSON.stringify({ method: "cash" }),
      }),
      { params: Promise.resolve({ id: "res-legacy" }) },
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.amount).toBe(182.85);
    expect(body.subtotal).toBe(150);
    expect(body.taxAmount).toBe(32.85);

    const updateResCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes("UPDATE reservations"));
    expect(updateResCall?.[1]?.[3]).toBe("32.85");
    expect(updateResCall?.[1]?.[5]).toBe("182.85");
  });

  it("never double-taxes tax-inclusive hotel receipts or inflates legacy untaxed receipts", async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "rec-taxed",
          order_id: "res-1",
          order_number: "RES2026122900002",
          receipt_type: "check_in",
          version: 1,
          created_at: "2026-12-29T15:00:00Z",
          snapshot: {
            guestName: "Adwoa",
            roomNumber: "19",
            items: [{ description: "Room accommodation", quantity: 1, total_amount: 182.85 }],
            subtotal: 150,
            tax: 32.85,
            taxInclusive: true,
            total: 182.85,
          },
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] });

    const res1 = await hotelReceiptGet(new Request("http://localhost/api/hotels/receipts/rec-taxed"), {
      params: Promise.resolve({ receiptId: "rec-taxed" }),
    });
    const html1 = await res1.text();
    expect(html1).toContain("Taxable Subtotal: GHS 150.00");
    expect(html1).toContain("NHIL (2.5%):");
    expect(html1).toContain("Total: GHS 182.85");
    expect(html1).not.toContain("222.89");

    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: "rec-legacy",
          order_id: "res-old",
          order_number: "RES2026122900001",
          receipt_type: "check_in",
          version: 1,
          created_at: "2026-12-29T14:54:00Z",
          snapshot: {
            guestName: "Darrell",
            roomNumber: "20",
            items: [{ description: "Room accommodation", quantity: 1, total_amount: 150 }],
            total: 150,
          },
        }],
      })
      .mockResolvedValueOnce({ rows: [{ restaurant_name: "Kumbisaly" }] });

    const res2 = await hotelReceiptGet(new Request("http://localhost/api/hotels/receipts/rec-legacy"), {
      params: Promise.resolve({ receiptId: "rec-legacy" }),
    });
    const html2 = await res2.text();
    expect(html2).toContain("Total: GHS 150.00");
    expect(html2).not.toContain("Total: GHS 182.85");
  });

  it("wires POS-style GRA tax breakdowns and payment gating into check-in, reservations, gym, and events UI", () => {
    const checkInSrc = readFileSync(join(process.cwd(), "app/hotels/check-in/page.tsx"), "utf8");
    expect(checkInSrc).toContain("checkin-tax-preview");
    expect(checkInSrc).toContain("StatutoryLevyTotalsSection");
    expect(checkInSrc).toContain("disabled={processing || !selectedRoomId || !isPaidForCheckIn}");

    const resSrc = readFileSync(join(process.cwd(), "app/hotels/reservations/page.tsx"), "utf8");
    expect(resSrc).toContain("StatutoryLevyTotalsSection");
    expect(resSrc).toContain("calculateHotelStayPricing");

    const eventsSrc = readFileSync(join(process.cwd(), "app/events/page.tsx"), "utf8");
    expect(eventsSrc).toContain("GRA Event Tax Breakdown");
    expect(eventsSrc).toContain("StatutoryLevyTotalsSection");

    const gymSrc = readFileSync(join(process.cwd(), "app/gym/page.tsx"), "utf8");
    expect(gymSrc).toContain("membershipPricePreview");
    expect(gymSrc).toContain("StatutoryLevyTotalsSection");
  });
});
