import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  actorName,
  calculateDepartmentNetRevenue,
  classifyTransaction,
  filterTransactionsBySearch,
  formatTransactionItems,
  isRefundEntry,
  resolveDateRange,
  type Transaction,
} from "@/components/finance/finance-utils";

describe("Finance workspace frontend helpers & structure", () => {
  it("classifies business areas consistently including room-service and prefixes", () => {
    expect(
      classifyTransaction({
        transaction_id: "TX-1",
        source: "hotel-folio-restaurant",
        metadata: {},
      }),
    ).toBe("restaurant");

    expect(
      classifyTransaction({
        transaction_id: "TX-2",
        source: "hotel-folio-instant",
        metadata: {},
      }),
    ).toBe("hotel");

    expect(
      classifyTransaction({
        transaction_id: "event-payment:EV-1",
        source: "event_payment",
        metadata: {},
      }),
    ).toBe("event");

    expect(
      classifyTransaction({
        transaction_id: "gym-20261220-1",
        source: "gym_membership",
        metadata: {},
      }),
    ).toBe("gym");

    expect(
      classifyTransaction({
        transaction_id: "vip-authorization-9",
        source: "hotel",
        metadata: {},
      }),
    ).toBe("shared_event");

    expect(
      classifyTransaction({
        transaction_id: "F0-1234",
        source: "misc",
        metadata: {},
      }),
    ).toBe("shared");
  });

  it("identifies refund entries without false positives on standard credits", () => {
    expect(
      isRefundEntry({
        status: "completed",
        journal_type: "refund",
        direction: "debit",
        source: "event_refund",
        metadata: {},
      }),
    ).toBe(true);

    expect(
      isRefundEntry({
        status: "posted",
        journal_type: "sale",
        direction: "debit",
        source: "hotel_folio_refund",
        metadata: {},
      }),
    ).toBe(true);

    expect(
      isRefundEntry({
        status: "completed",
        journal_type: "sale",
        direction: "credit",
        source: "restaurant",
        metadata: {},
      }),
    ).toBe(false);
  });

  it("formats item lists, reasons, and guest context into concise audit text", () => {
    expect(
      formatTransactionItems({
        transaction_id: "TX-99",
        source: "hotel-folio-restaurant",
        metadata: {
          items: [
            { name: "Jollof Rice", quantity: 2 },
            { name: "Grilled Tilapia", quantity: 1 },
          ],
          customerName: "Ama Mensah",
          roomNumber: "204",
          orderNumber: "ORD-55",
        },
      }),
    ).toBe("2x Jollof Rice, Grilled Tilapia (Ama Mensah · Rm 204 · ORD-55)");

    expect(
      formatTransactionItems({
        transaction_id: "REF-1",
        source: "event_refund",
        metadata: {
          reason: "Event cancelled by client",
        },
      }),
    ).toBe("Reason: Event cancelled by client");
  });

  it("computes department net revenue while ignoring unpaid event_booking commitments", () => {
    const net = calculateDepartmentNetRevenue([
      {
        source: "event_booking",
        amount: 5000,
        direction: "credit",
        journal_type: "sale",
      },
      {
        source: "event_payment",
        amount: 1200,
        direction: "credit",
        journal_type: "sale",
      },
      {
        source: "event_refund",
        amount: 200,
        direction: "debit",
        journal_type: "refund",
      },
    ]);
    expect(net).toBe(1000);
  });

  it("resolves reporting period date ranges deterministically", () => {
    const anchor = new Date("2026-12-20T12:00:00.000Z");
    expect(resolveDateRange("all", "", "", anchor)).toEqual({});
    expect(resolveDateRange("today", "", "", anchor)).toEqual({
      startDate: "2026-12-20",
      endDate: "2026-12-20",
    });
    expect(resolveDateRange("7d", "", "", anchor)).toEqual({
      startDate: "2026-12-14",
      endDate: "2026-12-20",
    });
    expect(resolveDateRange("30d", "", "", anchor)).toEqual({
      startDate: "2026-11-21",
      endDate: "2026-12-20",
    });
    expect(
      resolveDateRange("custom", "2026-12-01", "2026-12-15", anchor),
    ).toEqual({
      startDate: "2026-12-01",
      endDate: "2026-12-15",
    });
  });

  it("filters transactions quickly across reference, guest, actor, and item text", () => {
    const rows: Transaction[] = [
      {
        transaction_id: "TX-HOTEL-10",
        amount: 450,
        status: "completed",
        payment_method: "cash",
        source: "hotel-folio",
        metadata: { customerName: "Kwame Boateng", roomNumber: "105" },
        created_at: "2026-12-20T05:00:00.000Z",
        performed_by_account_name: "Issaka Rahinatu",
      },
      {
        transaction_id: "TX-POS-20",
        amount: 85,
        status: "completed",
        payment_method: "momo",
        source: "restaurant",
        metadata: { items: [{ name: "Banku & Tilapia", quantity: 1 }] },
        created_at: "2026-12-20T05:30:00.000Z",
        performed_by_account_name: "Grace Koomson",
      },
    ];
    expect(filterTransactionsBySearch(rows, "boateng")).toHaveLength(1);
    expect(filterTransactionsBySearch(rows, "banku")).toHaveLength(1);
    expect(filterTransactionsBySearch(rows, "rahinatu")).toHaveLength(1);
    expect(actorName(rows[0], "performed")).toBe("Issaka Rahinatu");
    expect(actorName(rows[0], "approved")).toBe("—");
  });

  it("renders RefundsDeductionsCard once, uses AbortController, and lazy-loads department modal", () => {
    const pageSrc = readFileSync(
      join(process.cwd(), "app", "finance", "page.tsx"),
      "utf-8",
    );
    const refundCardMatches = pageSrc.match(/<RefundsDeductionsCard\b/g) ?? [];
    expect(refundCardMatches).toHaveLength(1);
    expect(pageSrc).toContain("useDebouncedValue(");
    expect(pageSrc).toContain("new AbortController()");
    expect(pageSrc).toContain('dynamic(\n  () =>\n    import("@/components/finance/department-transactions-dialog")');
  });
});
