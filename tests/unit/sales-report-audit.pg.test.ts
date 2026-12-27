import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { fetchCanonicalSalesRows } from "@/lib/server/sales-report-query";
import {
  buildRevenueTrendSeries,
  formatPaymentMethodLabel,
  summarizeSalesWorkspace,
} from "@/lib/sales-report";
import { defaultTaxConfiguration } from "@/lib/tax-calc";
import type { RefundRequest, SalesData } from "@/lib/types";

describe("Sales Report Workspace Audit & Regression Suite", () => {
  it("deduplicates cross-table POS, Gym, and Hotel records with zero double-counting and exact partition sums", async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE TABLE transaction_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        transaction_id VARCHAR(255) NOT NULL,
        amount NUMERIC(12, 2) NOT NULL,
        currency VARCHAR(10) DEFAULT 'GHS',
        status VARCHAR(50) NOT NULL,
        payment_method VARCHAR(50),
        customer_id VARCHAR(255),
        items JSONB,
        metadata JSONB,
        created_at TIMESTAMPTZ DEFAULT now()
      );
      CREATE TABLE transactions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id UUID,
        transaction_reference VARCHAR(255) NOT NULL,
        amount NUMERIC(12, 2) NOT NULL,
        currency VARCHAR(10) DEFAULT 'GHS',
        method VARCHAR(50),
        status VARCHAR(50) NOT NULL,
        metadata JSONB,
        created_at TIMESTAMPTZ DEFAULT now(),
        performed_by UUID
      );
      CREATE TABLE events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(255),
        client_name VARCHAR(255),
        status VARCHAR(50),
        total_paid NUMERIC(12, 2) DEFAULT 0
      );
      CREATE TABLE canonical_financial_ledger (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        event_key VARCHAR(255) UNIQUE NOT NULL,
        amount NUMERIC(12, 2) NOT NULL,
        currency VARCHAR(10) DEFAULT 'GHS',
        direction VARCHAR(20) NOT NULL,
        status VARCHAR(50) NOT NULL,
        source VARCHAR(100),
        payment_method VARCHAR(50),
        entity_type VARCHAR(100),
        entity_id VARCHAR(255),
        journal_type VARCHAR(50) DEFAULT 'operational',
        metadata JSONB DEFAULT '{}'::jsonb,
        occurred_at TIMESTAMPTZ DEFAULT now()
      );
    `);

    // 1. Single Gym booking payment recorded in both transaction_logs & canonical_financial_ledger
    const gymBookingId = "dde169b8-0e5d-4395-9d82-a66a079d7cc7";
    await db.query(
      `INSERT INTO transaction_logs (transaction_id, amount, status, payment_method, items, metadata, created_at)
       VALUES ($1, 670.45, 'completed', 'cash', $2::jsonb, $3::jsonb, '2026-12-27T11:23:05Z')`,
      [
        "GYM-PAY-20261227-0001",
        JSON.stringify([{ id: gymBookingId, name: "Monthly Unlimited Membership (30 Days)", price: 550, quantity: 1 }]),
        JSON.stringify({ source: "gym_payment", department: "Gym & Fitness", orderNumber: "GYM-BK-20261227-0001", customerName: "Andy Cole" }),
      ],
    );
    await db.query(
      `INSERT INTO canonical_financial_ledger (event_key, amount, direction, status, source, payment_method, entity_type, entity_id, metadata, occurred_at)
       VALUES ($1, 670.45, 'credit', 'posted', 'gym_payment', 'cash', 'gym_booking', $2, $3::jsonb, '2026-12-27T11:23:05Z')`,
      [
        "gym-payment:GYM-PAY-20261227-0001",
        gymBookingId,
        JSON.stringify({ source: "gym_payment", department: "Gym & Fitness", orderNumber: "GYM-BK-20261227-0001", paymentReference: "GYM-PAY-20261227-0001", customerName: "Andy Cole" }),
      ],
    );

    // 2. Single POS order in transaction_logs (items in metadata.items), transactions, & canonical_financial_ledger
    const ordId = "f9ff7b80-e3d0-4e2c-a945-e2032b4c793b";
    await db.query(
      `INSERT INTO transaction_logs (transaction_id, amount, status, payment_method, items, metadata, created_at)
       VALUES ('sale-ORD-20261130-0001', 12.00, 'success', 'cash', NULL, $1::jsonb, '2026-11-30T11:03:42Z')`,
      [
        JSON.stringify({
          source: "restaurant",
          orderType: "dine-in",
          orderNumber: "ORD-20261130-0001",
          items: [{ id: "m1", name: "Malta Guinness - 330ml", price: 12, category: "beverages", quantity: 1 }],
        }),
      ],
    );
    await db.query(
      `INSERT INTO transactions (transaction_reference, amount, method, status, created_at)
       VALUES ('ORD-20261130-0001', 12.00, 'cash', 'completed', '2026-11-30T11:03:41Z')`,
    );
    await db.query(
      `INSERT INTO canonical_financial_ledger (event_key, amount, direction, status, source, payment_method, entity_type, entity_id, occurred_at)
       VALUES ('pos-order:ORD-20261130-0001', 12.00, 'credit', 'posted', 'pos-order-completion', 'cash', 'restaurant_order', $1, '2026-11-30T11:03:41Z')`,
      [ordId],
    );

    // 3. Room-service FO-* present in both transactions & cfl, plus a real Hotel pre-checkin & internal guest-folio transfer
    await db.query(
      `INSERT INTO transactions (transaction_reference, amount, method, status, created_at)
       VALUES ('FO-c432bad2-d19b-49f4-b3d8-0f1d26bfa049', 6.00, 'paid-at-order', 'completed', '2026-12-24T14:41:01Z'),
              ('FOLIO-transfer-1', 20.00, 'guest-folio', 'completed', '2026-12-24T15:00:00Z')`,
    );
    await db.query(
      `INSERT INTO canonical_financial_ledger (event_key, amount, direction, status, source, payment_method, entity_type, entity_id, metadata, occurred_at)
       VALUES ('FO-c432bad2-d19b-49f4-b3d8-0f1d26bfa049', 6.00, 'credit', 'posted', 'hotel-restaurant-paid-at-order', 'paid-at-order', 'restaurant_order', 'ace126db-da8c-4243-b0d1-1abdaf621fad', $1::jsonb, '2026-12-24T14:41:01Z'),
              ('HOTEL-PRECHECKIN-50206bf3', 150.00, 'credit', 'posted', 'hotel-pre-checkin', 'mobile', 'reservation', '50206bf3-fe18-4c9d-8177-c93e890bf4a0', '{"customerName":"Sammed"}'::jsonb, '2026-12-24T14:37:51Z')`,
      [JSON.stringify({ orderType: "room-service", customerName: "Sammed", items: [{ name: "Adonko Bitters", price: 6, category: "beverages", quantity: 1 }] })],
    );

    const exec = {
      query: async <R = Record<string, unknown>>(text: string, params?: unknown[]) => {
        const res = await db.query<R>(text, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
    };

    const all = await fetchCanonicalSalesRows(exec);
    const hotel = await fetchCanonicalSalesRows(exec, { source: "hotel" });
    const restaurant = await fetchCanonicalSalesRows(exec, { source: "restaurant" });
    const gym = await fetchCanonicalSalesRows(exec, { source: "gym" });

    expect(all).toHaveLength(4);
    expect(all.reduce((s, r) => s + r.total, 0)).toBeCloseTo(838.45, 2);
    expect(hotel.reduce((s, r) => s + r.total, 0)).toBeCloseTo(150.0, 2);
    expect(restaurant.reduce((s, r) => s + r.total, 0)).toBeCloseTo(18.0, 2);
    expect(gym.reduce((s, r) => s + r.total, 0)).toBeCloseTo(670.45, 2);

    // Enriched items preserved on both Gym & POS metadata.items
    expect((gym[0].items[0] as Record<string, unknown>)?.name).toBe("Monthly Unlimited Membership (30 Days)");
    const posRow = restaurant.find((r) => r.orderNumber === "ORD-20261130-0001");
    expect((posRow?.items[0] as Record<string, unknown>)?.category).toBe("beverages");

    await db.close();
  });

  it("correctly attributes categories, payment shares, Accra dates/hours, completed refunds only, and GRA Form 125 tax extraction", () => {
    const now = new Date("2026-12-27T18:30:00.000Z");
    const sales: SalesData[] = [
      {
        id: "1",
        orderNumber: "GYM-BK-20261227-0001",
        date: "2026-12-27T11:23:05.694Z",
        source: "gym",
        orderType: "gym",
        paymentMethod: "cash",
        customerName: "Andy Cole",
        total: 670.45,
        items: [
          {
            id: "plan-1",
            name: "Monthly Unlimited Membership (30 Days)",
            description: "30 days",
            price: 550,
            category: "sides",
            reportCategory: "gym",
            quantity: 1,
            inStock: true,
          },
        ],
      },
      {
        id: "2",
        orderNumber: "HOTEL-PRECHECKIN-1",
        date: "2026-12-27T14:10:00.000Z",
        source: "hotel",
        orderType: "hotel",
        paymentMethod: "mobile",
        customerName: "Sammed",
        total: 150,
        items: [],
      },
    ];

    const refunds: RefundRequest[] = [
      {
        id: "r-approved-unpaid",
        orderId: "2",
        orderNumber: "HOTEL-PRECHECKIN-1",
        customerName: "Sammed",
        originalAmount: 150,
        refundAmount: 50,
        paymentMethod: "mobile",
        reason: "Pending payout",
        authorizedBy: "Admin",
        status: "approved",
        requestedBy: "Desk",
        requestedAt: new Date("2026-12-27T15:00:00.000Z"),
      },
      {
        id: "r-completed",
        orderId: "2",
        orderNumber: "HOTEL-PRECHECKIN-1",
        customerName: "Sammed",
        originalAmount: 150,
        refundAmount: 20,
        paymentMethod: "mobile",
        reason: "Completed adjustment",
        authorizedBy: "Admin",
        status: "completed",
        requestedBy: "Desk",
        requestedAt: new Date("2026-12-27T15:10:00.000Z"),
        completedAt: new Date("2026-12-27T15:20:00.000Z"),
      },
    ];

    const summary = summarizeSalesWorkspace({
      sales,
      refunds,
      dateFilter: "today",
      sourceFilter: "all",
      searchQuery: "",
      taxConfig: defaultTaxConfiguration,
      now,
    });

    // Only completed refund (20) reduces Net Revenue; approved-unpaid (50) is tracked separately
    expect(summary.totalRevenue).toBe(820.45);
    expect(summary.totalRefunded).toBe(20);
    expect(summary.pendingRefundAmount).toBe(50);
    expect(summary.netRevenue).toBe(800.45);

    // Category attribution keeps 'gym' and 'hotel' (NEVER forced to 'sides') and sums strictly to totalRevenue
    expect(summary.categoryRows.map((c) => c.categoryKey)).toEqual(["gym", "hotel"]);
    expect(summary.categoryRows[0].revenue).toBe(670.45);
    expect(summary.categoryRows[1].revenue).toBe(150);

    // Normalized payment method labels and shares
    expect(summary.paymentRows.map((p) => p.label)).toEqual(["Cash", "Mobile Money"]);
    expect(formatPaymentMethodLabel("mobile")).toBe("Mobile Money");

    // Hourly Accra trend for today
    expect(summary.trendSeries.find((p) => p.label === "11:00")?.revenue).toBe(670.45);
    expect(summary.trendSeries.find((p) => p.label === "14:00")?.revenue).toBe(150);

    // Daily Accra week trend preserves 'Dec 27' (never UTC-shifted back to 'Dec 26')
    const weekSeries = buildRevenueTrendSeries(sales, "week", now);
    expect(weekSeries.some((p) => p.label === "Dec 27" && p.revenue === 820.45)).toBe(true);

    // GRA Form 125 extracts embedded statutory taxes cleanly (no double tax-on-tax)
    const gymOnly = summarizeSalesWorkspace({
      sales: [sales[0]],
      refunds: [],
      dateFilter: "today",
      sourceFilter: "all",
      searchQuery: "",
      taxConfig: defaultTaxConfiguration,
      now,
    });
    expect(gymOnly.taxSummary.breakdown.taxableBase).toBe(550);
    expect(gymOnly.taxSummary.breakdown.totalTax).toBe(120.45);
  });
});
