import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { calculateTaxes, getTaxConfiguration } from "@/lib/tax";
import {
  graFiscalFooterHtml,
  graFiscalHeaderHtml,
  levyRowsHtml,
  STATUTORY_LEVIES_HEADER,
} from "@/lib/levy-presentation";

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character] || character);
}

const PAID_STATUSES = new Set(["completed", "succeeded", "paid", "posted", "success"]);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; type: string }> },
) {
  const { error } = await requirePermission("events");
  if (error) return error;

  const { id, type } = await params;
  if (!["confirmation", "invoice", "receipt"].includes(type)) {
    return NextResponse.json({ error: "Invalid event document type" }, { status: 400 });
  }

  const [eventRes, profileRes, paymentsRes] = await Promise.all([
    query(
      `SELECT e.id, e.name, e.client_name, e.venue, e.starts_at, e.ends_at, e.guest_count, e.status,
              e.notes, e.receipt_id, e.total_invoiced, e.total_paid, e.balance_due, e.secured_at,
              r.order_number, r.snapshot,
              q.id AS quote_id, q.status AS quote_status, q.discount_amount AS quote_discount,
              q.deposit_percent AS quote_deposit_percent, q.subtotal AS quote_subtotal,
              q.tax_amount AS quote_tax, q.total AS quote_total, q.currency AS quote_currency
       FROM events e
       LEFT JOIN hotel_receipts r ON r.id = e.receipt_id
       LEFT JOIN LATERAL (
         SELECT id, status, discount_amount, deposit_percent, subtotal, tax_amount, total, currency, updated_at
         FROM event_quotes
         WHERE event_id = e.id AND status <> 'rejected' AND status <> 'superseded'
         ORDER BY CASE status WHEN 'accepted' THEN 0 WHEN 'approved' THEN 1 WHEN 'sent' THEN 2 ELSE 3 END,
                  updated_at DESC NULLS LAST
         LIMIT 1
       ) q ON true
       WHERE e.id = $1`,
      [id],
    ),
    query(`SELECT restaurant_name, email, phone, address, logo FROM restaurant_profile WHERE id = 1`),
    query(
      `SELECT id, amount, currency, method, provider_reference, status, recorded_at
       FROM event_payments
       WHERE event_id = $1
       ORDER BY recorded_at ASC`,
      [id],
    ),
  ]);

  if (!eventRes.rows[0]) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  interface EventDocRow {
    id: string;
    name: string;
    client_name: string;
    venue: string;
    starts_at: string;
    ends_at?: string | null;
    guest_count: number;
    status: string;
    notes?: string | null;
    receipt_id?: string | null;
    total_invoiced?: string | number | null;
    total_paid?: string | number | null;
    balance_due?: string | number | null;
    secured_at?: string | null;
    order_number?: string | null;
    snapshot?: { subtotal?: number; tax?: number; total?: number } | null;
    quote_id?: string | null;
    quote_status?: string | null;
    quote_discount?: string | number | null;
    quote_deposit_percent?: string | number | null;
    quote_subtotal?: string | number | null;
    quote_tax?: string | number | null;
    quote_total?: string | number | null;
    quote_currency?: string | null;
  }
  interface ProfileRow {
    restaurant_name?: string;
    email?: string;
    phone?: string;
    address?: string;
    logo?: string;
  }
  interface EventPaymentRow {
    id: string;
    amount: string | number;
    currency: string;
    method?: string | null;
    provider_reference?: string | null;
    status?: string | null;
    recorded_at: string;
  }

  const event = eventRes.rows[0] as EventDocRow;
  const profile = (profileRes.rows[0] || {}) as ProfileRow;
  const org = {
    name: profile.restaurant_name || "Kumbisaly Heritage Hotel & Restaurant",
    email: profile.email || "",
    phone: profile.phone || "",
    address: profile.address || "",
    logo: profile.logo || "",
  };

  const quoteItems = event.quote_id
    ? (
        await query<{
          label: string;
          description: string | null;
          pricing_unit: string | null;
          quantity: string | number;
          unit_price: string | number;
          amount: string | number;
        }>(
          `SELECT label, description, pricing_unit, quantity, unit_price, amount
           FROM event_quote_items
           WHERE quote_id = $1
           ORDER BY created_at ASC`,
          [event.quote_id],
        )
      ).rows
    : [];

  const paidPayments = (paymentsRes.rows as EventPaymentRow[]).filter((p) =>
    PAID_STATUSES.has(String(p.status ?? "").toLowerCase()),
  );
  const isCancelled = String(event.status ?? "").toLowerCase() === "cancelled";

  let refundedTotal = 0;
  let pendingRefundTotal = 0;
  if (isCancelled) {
    try {
      const [refundLedRes, pendingRefundRes] = await Promise.all([
        query<{ refunded: string }>(
          `SELECT COALESCE(SUM(amount), 0)::numeric AS refunded
           FROM canonical_financial_ledger
           WHERE entity_type = 'event'
             AND entity_id = $1
             AND direction = 'debit'
             AND status = 'posted'
             AND source = 'event_refund'`,
          [id],
        ),
        query<{ pending: string }>(
          `SELECT COALESCE(SUM(amount), 0)::numeric AS pending
           FROM event_refund_requests
           WHERE event_id = $1
             AND status IN ('pending_finance_approval', 'approved')`,
          [id],
        ),
      ]);
      refundedTotal = Number(refundLedRes?.rows?.[0]?.refunded ?? 0);
      pendingRefundTotal = Number(pendingRefundRes?.rows?.[0]?.pending ?? 0);
    } catch {
      refundedTotal = 0;
      pendingRefundTotal = 0;
    }
  }

  const paidFromRows = paidPayments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
  const grossPaid = Math.max(Number(event.total_paid ?? 0), paidFromRows);
  const paidTotal =
    refundedTotal > 0
      ? Math.max(0, paidFromRows - refundedTotal)
      : event.total_paid != null && Number(event.total_paid) < paidFromRows - 0.01
        ? Number(event.total_paid)
        : grossPaid;

  const isSecured = Boolean(event.secured_at || event.receipt_id);
  const hasApprovedQuote = ["approved", "accepted"].includes(String(event.quote_status ?? ""));

  if (type === "invoice" && !hasApprovedQuote && !isSecured) {
    return new NextResponse(
      `<!doctype html><html><body style="font-family:Arial,sans-serif;max-width:640px;margin:48px auto;padding:16px"><h2>Invoice Not Yet Ready</h2><p>Step 1 (Quote Approval) and Step 2 (Venue Confirmation) must be completed before generating an Official Invoice.</p></body></html>`,
      { status: 409, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }

  if (type === "receipt" && paidTotal <= 0 && refundedTotal <= 0) {
    return new NextResponse(
      `<!doctype html><html><body style="font-family:Arial,sans-serif;max-width:640px;margin:48px auto;padding:16px"><h2>Payment Required Before Issuing Receipt</h2><p>Record at least a deposit or full payment in <strong>Step 3 · Payments</strong> before generating an Official Payment Receipt.</p></body></html>`,
      { status: 409, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }

  const snapshot = event.snapshot ?? {};
  const subtotal = Number(event.quote_subtotal ?? snapshot.subtotal ?? 0);
  const discount = Number(event.quote_discount ?? 0);
  const netSubtotal = Math.max(0, subtotal - discount);
  const quoteTax = Number(event.quote_tax ?? snapshot.tax ?? 0);
  const quoteExplicitlyZeroTax = event.quote_tax != null && Number(event.quote_tax) <= 0;
  const storedInvoiceTotal = Number(event.total_invoiced ?? 0);
  const rawTotal =
    isSecured && storedInvoiceTotal > 0
      ? storedInvoiceTotal
      : Number(event.quote_total ?? snapshot.total ?? 0);

  const taxConfig = await getTaxConfiguration();
  const isTaxEnabled = Boolean(taxConfig.enabled) && taxConfig.appliesToEvents !== false && !quoteExplicitlyZeroTax;
  const taxResult =
    isTaxEnabled && netSubtotal > 0
      ? calculateTaxes(netSubtotal, taxConfig, "events")
      : {
          breakdown: {},
          tax: quoteTax,
          total:
            quoteTax > 0 && Math.abs(rawTotal - netSubtotal) < 0.05
              ? netSubtotal + quoteTax
              : rawTotal,
        };
  const effectiveTax = isTaxEnabled && taxResult.tax > 0 ? taxResult.tax : quoteTax;
  const grandTotal =
    isSecured && storedInvoiceTotal > 0
      ? storedInvoiceTotal
      : isTaxEnabled && taxResult.total > netSubtotal
        ? taxResult.total
        : rawTotal > netSubtotal
          ? rawTotal
          : netSubtotal + effectiveTax;
  const balanceDue = isCancelled ? 0 : Math.max(0, grandTotal - paidTotal);
  const depositPercent = Number(event.quote_deposit_percent ?? 50);
  const depositRequired = Math.round(((grandTotal * depositPercent) / 100) * 100) / 100;
  const currency = String(event.quote_currency || "GHS");
  const docRef = String(event.order_number || `EVENT-${String(event.id).slice(0, 8).toUpperCase()}`);

  const levyRows =
    isTaxEnabled && taxResult.tax > 0
      ? levyRowsHtml(taxResult.breakdown, taxConfig, netSubtotal, `${currency} `)
      : "";

  const stageConfig: Record<
    "confirmation" | "invoice" | "receipt",
    { stepBadge: string; title: string; subtitle: string; badgeColor: string }
  > = {
    confirmation: {
      stepBadge: "DOCUMENT 1 OF 3 · BOOKING CONFIRMATION",
      title: "Event Booking Confirmation",
      subtitle: isSecured
        ? "Venue reserved & package confirmed. Refer to Document 2 (Invoice) for settlement."
        : "Provisional reservation schedule & package summary. Confirm quote to generate official invoice.",
      badgeColor: "#b45309",
    },
    invoice: {
      stepBadge: "DOCUMENT 2 OF 3 · OFFICIAL EVENT INVOICE",
      title: "Event Tax Invoice",
      subtitle:
        balanceDue <= 0.01
          ? "Invoice settled in full — refer to Document 3 for Official Payment Receipt."
          : `Deposit requested: ${depositPercent}% (${currency} ${depositRequired.toFixed(2)}). Please quote ${docRef} on payment.`,
      badgeColor: "#1d4ed8",
    },
    receipt: {
      stepBadge: isCancelled
        ? refundedTotal > 0 && paidTotal <= 0.01
          ? "DOCUMENT 3 OF 3 · CANCELLED & REFUNDED RECEIPT"
          : "DOCUMENT 3 OF 3 · CANCELLED EVENT RECEIPT"
        : "DOCUMENT 3 OF 3 · OFFICIAL PAYMENT RECEIPT",
      title: isCancelled
        ? "Event Payment & Refund Statement"
        : balanceDue <= 0.01
          ? "Official Payment Receipt (Paid in Full)"
          : "Official Deposit Receipt",
      subtitle: isCancelled
        ? `This booking has been cancelled.${refundedTotal > 0 ? ` Refunds issued: ${currency} ${refundedTotal.toFixed(2)}.` : pendingRefundTotal > 0 ? ` Refund pending Finance approval: ${currency} ${pendingRefundTotal.toFixed(2)}.` : ""}`
        : "Verified payment acknowledgement recorded in hotel & event finance ledger.",
      badgeColor: isCancelled ? "#b91c1c" : "#047857",
    },
  };

  const docMeta = stageConfig[type as "confirmation" | "invoice" | "receipt"];

  const lineItemsHtml =
    quoteItems.length > 0
      ? quoteItems
          .map(
            (item) => `<tr>
              <td><strong>${escapeHtml(item.label)}</strong>${item.description ? `<br><span style="color:#666;font-size:12px">${escapeHtml(item.description)}</span>` : ""}</td>
              <td style="text-transform:capitalize">${escapeHtml((item.pricing_unit || "fixed").replace("_", " "))}</td>
              <td style="text-align:right">${escapeHtml(Number(item.quantity))}</td>
              <td style="text-align:right">${currency} ${Number(item.unit_price).toFixed(2)}</td>
              <td style="text-align:right">${currency} ${Number(item.amount).toFixed(2)}</td>
            </tr>`,
          )
          .join("")
      : `<tr><td colspan="5" style="color:#666;text-align:center;padding:16px">No package line items quoted yet.</td></tr>`;

  const paymentsHtml =
    type === "receipt" || (type === "invoice" && paidPayments.length > 0)
      ? `<h3 style="margin-top:24px;font-size:14px;text-transform:uppercase;letter-spacing:0.06em;color:#444">Recorded Payments</h3>
         <table>
           <thead><tr><th>Date</th><th>Method</th><th>Reference</th><th style="text-align:right">Amount</th></tr></thead>
           <tbody>
             ${paidPayments
               .map(
                 (p) => `<tr>
                   <td>${escapeHtml(new Date(p.recorded_at).toLocaleString())}</td>
                   <td style="text-transform:capitalize">${escapeHtml(String(p.method || "cash").replace(/_/g, " "))}</td>
                   <td>${escapeHtml(p.provider_reference || p.id.slice(0, 8))}</td>
                   <td style="text-align:right">${currency} ${Number(p.amount).toFixed(2)}</td>
                 </tr>`,
               )
               .join("")}
           </tbody>
         </table>`
      : "";

  const isFiscal = type === "receipt" && isTaxEnabled && taxConfig.graEVatEnabled !== false;
  const fiscalHeader = isFiscal
    ? graFiscalHeaderHtml({
        tin: taxConfig.tin,
        orderNumber: docRef,
        total: grandTotal,
        date: new Date().toISOString().slice(0, 10),
      })
    : "";
  const fiscalFooter = isFiscal
    ? graFiscalFooterHtml({
        tin: taxConfig.tin,
        orderNumber: docRef,
        total: grandTotal,
        date: new Date().toISOString().slice(0, 10),
      })
    : "";

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(docMeta.title)} - ${escapeHtml(event.name)}</title>
  <style>
    body{font-family:Arial,sans-serif;max-width:820px;margin:28px auto;color:#1f2937;padding:0 16px;font-size:13px;line-height:1.5}
    .no-print{display:flex;gap:8px;justify-content:flex-end;margin-bottom:16px}
    .btn{padding:8px 14px;border-radius:8px;border:1px solid #d1d5db;background:#fff;cursor:pointer;font-size:12px;font-weight:600;text-decoration:none;color:#111}
    .btn-primary{background:#ea580c;border-color:#ea580c;color:#fff}
    @media print{.no-print{display:none}}
    .header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #f3f4f6;padding-bottom:16px;margin-bottom:18px;gap:16px}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;color:#fff;background:${docMeta.badgeColor}}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:14px;margin-bottom:18px}
    table{width:100%;border-collapse:collapse;margin-top:10px}
    th,td{padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:left}
    th{background:#f9fafb;font-size:11px;text-transform:uppercase;color:#6b7280}
    .totals{margin-top:16px;margin-left:auto;max-width:340px;border:1px solid #e5e7eb;border-radius:12px;padding:12px 14px;background:#fff}
    .totals-row{display:flex;justify-content:space-between;padding:4px 0}
    .totals-grand{border-top:2px solid #111827;margin-top:6px;padding-top:8px;font-size:15px;font-weight:700}
  </style>
</head>
<body>
  <div class="no-print">
    <a class="btn" href="/events/${escapeHtml(event.id)}/documents/confirmation">1. Confirmation</a>
    ${hasApprovedQuote || isSecured ? `<a class="btn" href="/events/${escapeHtml(event.id)}/documents/invoice">2. Invoice</a>` : ""}
    ${(paidTotal > 0 || refundedTotal > 0) ? `<a class="btn" href="/events/${escapeHtml(event.id)}/documents/receipt">3. Receipt</a>` : ""}
    <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
  </div>

  ${
    isCancelled
      ? `<div style="border:2px solid #dc2626;background:#fef2f2;color:#991b1b;padding:12px 16px;border-radius:10px;margin-bottom:16px;font-weight:600">BOOKING CANCELLED · Unpaid invoice balances are voided.${
          refundedTotal > 0
            ? ` Refund Issued: ${currency} ${refundedTotal.toFixed(2)} (Net Retained: ${currency} ${paidTotal.toFixed(2)}).`
            : pendingRefundTotal > 0
              ? ` Refund Pending Approval: ${currency} ${pendingRefundTotal.toFixed(2)}.`
              : paidTotal > 0
                ? ` Paid amount of ${currency} ${paidTotal.toFixed(2)} requires Refund Request via Event Payments / Refund Management.`
                : ""
        }</div>`
      : ""
  }

  <div class="header">
    <div>
      ${org.logo ? `<img src="${escapeHtml(org.logo)}" alt="${escapeHtml(org.name)}" style="max-height:56px;margin-bottom:6px;object-fit:contain"><br>` : ""}
      <strong style="font-size:16px">${escapeHtml(org.name)}</strong><br>
      <span style="color:#6b7280;font-size:12px">${escapeHtml(org.address)} ${org.phone ? `· ${escapeHtml(org.phone)}` : ""} ${org.email ? `· ${escapeHtml(org.email)}` : ""}</span>
    </div>
    <div style="text-align:right">
      <span class="badge">${docMeta.stepBadge}</span>
      <h1 style="margin:8px 0 4px;font-size:20px">${escapeHtml(docMeta.title)}</h1>
      <span style="color:#6b7280;font-size:12px">Ref: <strong>${escapeHtml(docRef)}</strong></span>
    </div>
  </div>

  <p style="margin:0 0 14px;color:#4b5563">${escapeHtml(docMeta.subtitle)}</p>

  <div class="grid">
    <div>
      <div style="font-size:11px;text-transform:uppercase;color:#6b7280;font-weight:700">Event &amp; Schedule</div>
      <strong>${escapeHtml(event.name)}</strong><br>
      Venue: ${escapeHtml(event.venue)}<br>
      Start: ${escapeHtml(new Date(event.starts_at).toLocaleString())}<br>
      ${event.ends_at ? `End: ${escapeHtml(new Date(event.ends_at).toLocaleString())}<br>` : ""}
      Guests: ${escapeHtml(event.guest_count)}
    </div>
    <div>
      <div style="font-size:11px;text-transform:uppercase;color:#6b7280;font-weight:700">Client &amp; Booking Status</div>
      <strong>${escapeHtml(event.client_name)}</strong><br>
      Event Status: <span style="text-transform:capitalize">${escapeHtml(event.status)}</span><br>
      Quote Status: <span style="text-transform:capitalize">${escapeHtml(event.quote_status || "Pending")}</span><br>
      ${event.notes ? `Notes: ${escapeHtml(event.notes)}` : ""}
    </div>
  </div>

  ${fiscalHeader}

  <h3 style="margin-bottom:4px;font-size:14px;text-transform:uppercase;letter-spacing:0.06em;color:#444">Package &amp; Services</h3>
  <table>
    <thead>
      <tr><th>Service</th><th>Unit</th><th style="text-align:right">Qty</th><th style="text-align:right">Rate</th><th style="text-align:right">Amount</th></tr>
    </thead>
    <tbody>${lineItemsHtml}</tbody>
  </table>

  ${paymentsHtml}

  <div class="totals">
    <div class="totals-row"><span>Subtotal</span><span>${currency} ${subtotal.toFixed(2)}</span></div>
    ${discount > 0 ? `<div class="totals-row"><span>Discount</span><span>- ${currency} ${discount.toFixed(2)}</span></div>` : ""}
    ${levyRows ? `<div style="margin:6px 0;font-size:11px;color:#4b5563"><strong>${STATUTORY_LEVIES_HEADER}</strong>${levyRows}</div>` : `<div class="totals-row"><span>VAT / Levies</span><span>${currency} ${effectiveTax.toFixed(2)}</span></div>`}
    <div class="totals-row totals-grand"><span>${type === "confirmation" ? "Estimated Total" : "Invoice Total"}</span><span>${currency} ${grandTotal.toFixed(2)}</span></div>
    ${type !== "confirmation" ? `<div class="totals-row" style="color:#047857;font-weight:600"><span>Gross Paid Collected</span><span>${currency} ${(refundedTotal > 0 ? paidFromRows : paidTotal).toFixed(2)}</span></div>` : ""}
    ${type !== "confirmation" && refundedTotal > 0 ? `<div class="totals-row" style="color:#dc2626;font-weight:600"><span>Refunds Issued</span><span>- ${currency} ${refundedTotal.toFixed(2)}</span></div>` : ""}
    ${type !== "confirmation" && refundedTotal > 0 ? `<div class="totals-row" style="font-weight:700"><span>Net Paid Held</span><span>${currency} ${paidTotal.toFixed(2)}</span></div>` : ""}
    ${type !== "confirmation" && pendingRefundTotal > 0 ? `<div class="totals-row" style="color:#b45309;font-weight:600"><span>Refund Pending Approval</span><span>${currency} ${pendingRefundTotal.toFixed(2)}</span></div>` : ""}
    ${type !== "confirmation" ? `<div class="totals-row" style="font-weight:700;color:${balanceDue <= 0.01 ? "#047857" : "#b45309"}"><span>Balance Due</span><span>${isCancelled ? "VOID / CANCELLED (GHS 0.00)" : balanceDue <= 0.01 ? "PAID IN FULL (GHS 0.00)" : `${currency} ${balanceDue.toFixed(2)}`}</span></div>` : ""}
  </div>

  ${fiscalFooter}
</body>
</html>`;

  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
