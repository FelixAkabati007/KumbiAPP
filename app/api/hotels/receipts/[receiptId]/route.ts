import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { calculateTaxes, getTaxConfiguration } from "@/lib/tax";
import {
  levyRowsHtml,
  graFiscalHeaderHtml,
  graFiscalFooterHtml,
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

export async function GET(_request: Request, context: { params: Promise<{ receiptId: string }> }) {
  let auth = await requirePermission("checkIn");
  if (auth.error) auth = await requirePermission("events");
  if (auth.error) auth = await requirePermission("finance");
  if (auth.error) auth = await requirePermission("receipt");
  if (auth.error) return auth.error;

  const { receiptId } = await context.params;

  try {
    const result = await query(
      `SELECT id, order_id, order_number, receipt_type, version, snapshot, created_at
       FROM hotel_receipts WHERE id = $1`,
      [receiptId],
    );
    if (!result.rows[0]) return NextResponse.json({ error: "Receipt not found" }, { status: 404 });

    interface ReceiptActor {
      id?: string;
      name?: string | null;
      email?: string;
      role?: string;
    }
    interface ReceiptSnapshot {
      guestName?: string;
      roomNumber?: string;
      departmentLabel?: string;
      bookingAccount?: ReceiptActor;
      bookedBy?: ReceiptActor;
      checkedInBy?: ReceiptActor;
      checkedOutBy?: ReceiptActor;
      items?: Array<{ description: string; quantity: number; total_amount: number }>;
      subtotal?: number;
      tax?: number;
      taxInclusive?: boolean;
      total?: number;
      event?: {
        name?: string;
        client_name?: string;
        venue?: string;
        guest_count?: number;
        starts_at?: string;
      };
      quote?: {
        items?: Array<{ description: string; quantity: number; total_amount: number }>;
      };
    }

    const receipt = result.rows[0] as {
      id: string;
      order_id: string;
      order_number: string;
      receipt_type: string;
      version: number;
      snapshot: ReceiptSnapshot;
      created_at: string;
    };

    const profileResult = await query(`SELECT restaurant_name, email, phone, address, logo FROM restaurant_profile WHERE id = 1`);
    const profile = profileResult.rows[0] || {};
    const hotel = {
      name: profile.restaurant_name || "Hotel",
      email: profile.email || "",
      phone: profile.phone || "",
      address: profile.address || "",
      logo: profile.logo || "",
    };

    const snapshot = receipt.snapshot || {};
    const isEventBooking = receipt.receipt_type === "event_booking";
    const taxConfiguration = await getTaxConfiguration();
    const hasExplicitZeroTaxOnEvent = isEventBooking && snapshot.tax != null && Number(snapshot.tax) <= 0;
    const isTaxEnabled =
      Boolean(taxConfiguration.enabled) &&
      !hasExplicitZeroTaxOnEvent &&
      (isEventBooking
        ? taxConfiguration.appliesToEvents !== false
        : taxConfiguration.appliesToRooms !== false);

    const isLegacyUntaxedReceipt =
      !isEventBooking &&
      snapshot.subtotal == null &&
      snapshot.tax == null &&
      !snapshot.taxInclusive;
    const isAlreadyTaxedHotelReceipt =
      !isEventBooking &&
      Boolean(snapshot.taxInclusive || (snapshot.tax != null && Number(snapshot.tax) > 0));

    let subtotal = Number(snapshot.subtotal != null ? snapshot.subtotal : snapshot.total || 0);
    let levyResult = isTaxEnabled && !isLegacyUntaxedReceipt
      ? calculateTaxes(subtotal, taxConfiguration, isEventBooking ? "events" : "rooms")
      : { breakdown: {}, subtotal, tax: 0, total: Number(snapshot.total || 0) };
    const grandTotal =
      isEventBooking && snapshot.total != null
        ? Number(snapshot.total)
        : isAlreadyTaxedHotelReceipt && snapshot.total != null
          ? Number(snapshot.total)
          : isLegacyUntaxedReceipt
            ? Number(snapshot.total || 0)
            : isTaxEnabled
              ? levyResult.total
              : Number(snapshot.total || 0);

    if (isAlreadyTaxedHotelReceipt && isTaxEnabled && snapshot.tax != null && Number(snapshot.tax) === 0 && grandTotal > 0) {
      const extracted = calculateTaxes(grandTotal, { ...taxConfiguration, pricingMode: "inclusive" }, "rooms");
      levyResult = extracted;
      subtotal = extracted.subtotal;
    }
    const levyRows =
      isTaxEnabled && levyResult.tax > 0
        ? levyRowsHtml(levyResult.breakdown, taxConfiguration, subtotal, "GHS ")
        : "";
    const isFiscal = isTaxEnabled && taxConfiguration.graEVatEnabled !== false;
    const fiscalHeader = isFiscal
      ? graFiscalHeaderHtml({
          tin: taxConfiguration.tin,
          orderNumber: receipt.order_number,
          total: grandTotal,
          date: receipt.created_at ? receipt.created_at.slice(0, 10) : undefined,
        })
      : "";
    const fiscalFooter = isFiscal
      ? graFiscalFooterHtml({
          tin: taxConfiguration.tin,
          orderNumber: receipt.order_number,
          total: grandTotal,
          date: receipt.created_at ? receipt.created_at.slice(0, 10) : undefined,
        })
      : "";

    let items: Array<{ description: string; quantity: number; total_amount: number }> = Array.isArray(snapshot.items)
      ? snapshot.items
      : [];
    let eventPaidTotal = 0;
    let eventBalanceDue = 0;
    let eventCancelled = false;

    if (isEventBooking) {
      if (items.length === 0 && Array.isArray(snapshot.quote?.items)) {
        items = snapshot.quote.items;
      }
      const eventRow = (
        await query<{
          name: string;
          client_name: string;
          venue: string;
          starts_at: string;
          guest_count: number;
          status?: string;
          total_invoiced: string | number | null;
          total_paid: string | number | null;
          balance_due: string | number | null;
        }>(
          `SELECT name, client_name, venue, starts_at, guest_count, status, total_invoiced, total_paid, balance_due
           FROM events WHERE id::text = $1 OR receipt_id = $2 LIMIT 1`,
          [receipt.order_id, receipt.id],
        )
      ).rows[0];
      if (eventRow) {
        eventCancelled = eventRow.status === "cancelled";
        eventPaidTotal = Number(eventRow.total_paid ?? 0);
        const effInv = Number(eventRow.total_invoiced ?? grandTotal);
        eventBalanceDue = eventCancelled ? 0 : Math.max(0, effInv - eventPaidTotal);
      }
    }

    const itemRows = items
      .map(
        (item) =>
          `<tr><td>${escapeHtml(item.description)}</td><td>${escapeHtml(item.quantity)}</td><td>GHS ${Number(item.total_amount || 0).toFixed(2)}</td></tr>`,
      )
      .join("");

    const metaHtml = isEventBooking
      ? `${escapeHtml(hotel.address)}<br>${escapeHtml(hotel.phone)}<br>${escapeHtml(hotel.email)}<br><strong>${eventCancelled ? "CANCELLED EVENT BOOKING SUMMARY" : eventPaidTotal > 0 ? "Event Payment Receipt" : "Event Booking Invoice Summary"}</strong><br>Organization: ${escapeHtml(snapshot.departmentLabel || "Event Organization")}<br>Reference: ${escapeHtml(receipt.order_number)}<br>Event: ${escapeHtml(snapshot.event?.name || "—")}<br>Client: ${escapeHtml(snapshot.event?.client_name || "—")}<br>Venue: ${escapeHtml(snapshot.event?.venue || "—")} (${escapeHtml(snapshot.event?.guest_count ?? 0)} guests)<br>Event Date: ${snapshot.event?.starts_at ? escapeHtml(new Date(snapshot.event.starts_at).toLocaleString()) : "—"}<br>Secured by: ${escapeHtml(snapshot.bookingAccount?.name || snapshot.bookedBy?.name || snapshot.bookingAccount?.email || "—")}<br>Date: ${escapeHtml(new Date(receipt.created_at).toLocaleString())}`
      : `${escapeHtml(hotel.address)}<br>${escapeHtml(hotel.phone)}<br>${escapeHtml(hotel.email)}<br><strong>Hotel Receipt</strong><br>Organization: ${escapeHtml(snapshot.departmentLabel || hotel.name)}<br>Order number: ${escapeHtml(receipt.order_number)}<br>Order ID: ${escapeHtml(receipt.order_id)}<br>Guest: ${escapeHtml(snapshot.guestName)}<br>Room: ${escapeHtml(snapshot.roomNumber)}<br>Booking account: ${escapeHtml(snapshot.bookingAccount?.name || snapshot.bookingAccount?.email || snapshot.bookedBy?.name || snapshot.bookedBy?.email || "—")}${(snapshot.bookingAccount?.role || snapshot.bookedBy?.role) ? ` (${escapeHtml(snapshot.bookingAccount?.role || snapshot.bookedBy?.role)})` : ""}<br>Booked by: ${escapeHtml(snapshot.bookedBy?.name || snapshot.bookedBy?.email || "—")}${snapshot.bookedBy?.role ? ` (${escapeHtml(snapshot.bookedBy.role)})` : ""}<br>Checked in by: ${escapeHtml(snapshot.checkedInBy?.name || snapshot.checkedInBy?.email || "—")}<br>Checked out by: ${escapeHtml(snapshot.checkedOutBy?.name || snapshot.checkedOutBy?.email || "—")}<br>Receipt version: ${escapeHtml(receipt.version)}<br>Date: ${escapeHtml(new Date(receipt.created_at).toLocaleString())}`;

    const paymentLines =
      isEventBooking
        ? `<div style="margin-top:6px">Paid to Date: <strong>GHS ${eventPaidTotal.toFixed(2)}</strong></div><div>Balance Due: <strong>${eventBalanceDue <= 0.01 && eventPaidTotal > 0 ? "PAID IN FULL (GHS 0.00)" : `GHS ${eventBalanceDue.toFixed(2)}`}</strong></div>`
        : "";

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${isEventBooking ? "Event Receipt" : "Hotel Receipt"} ${escapeHtml(receipt.order_number)}</title><style>body{font-family:Arial,sans-serif;width:min(100% - 24px,760px);margin:clamp(8px,4vw,32px) auto;color:#202020;font-size:clamp(11px,1.8vw,14px)}h1{font-size:clamp(18px,3vw,22px)}@media print{body{width:var(--receipt-width,72mm);max-width:none;margin:4mm auto;font-size:11px}table{font-size:10px}}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{text-align:left;border-bottom:1px solid #ddd;padding:10px 4px}td:last-child,th:last-child{text-align:right}.meta{line-height:1.7}.total{text-align:right;font-size:18px;font-weight:700;margin-top:14px;border-top:1px solid #111;padding-top:4px}</style></head><body>${hotel.logo ? `<img src="${escapeHtml(hotel.logo)}" alt="${escapeHtml(hotel.name)} logo" style="max-width:220px;max-height:90px;object-fit:contain">` : ""}<h1>${escapeHtml(hotel.name)}</h1><div class="meta">${metaHtml}</div>${fiscalHeader}<table><thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>${itemRows}</tbody></table><div class="totals" style="border-top:1px solid #ddd;margin-top:16px;padding-top:10px">${isTaxEnabled ? `<div>Taxable Subtotal: GHS ${subtotal.toFixed(2)}</div>` : ""}${isTaxEnabled && levyRows ? `<div style="font-weight:600;margin-top:6px;margin-bottom:3px">${STATUTORY_LEVIES_HEADER}</div>${levyRows}` : ""}<div class="total">Total: GHS ${grandTotal.toFixed(2)}</div>${paymentLines}</div>${fiscalFooter}<p style="margin-top:20px;text-align:center;font-size:11px;color:#666">Keep this document for your official records.</p></body></html>`;

    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `inline; filename="hotel-receipt-${receipt.order_number}.html"`,
      },
    });
  } catch (error) {
    console.error("Error downloading hotel receipt:", error);
    return NextResponse.json({ error: "Failed to download receipt" }, { status: 500 });
  }
}
