import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { canManageEvents } from "@/lib/roles";
import { calculateTaxes, getTaxConfiguration } from "@/lib/tax";
import { transaction } from "@/lib/db";

export async function POST(request: Request) {
  const { session, error } = await requirePermission("events");
  if (error) return error;
  if (!canManageEvents(session.role)) {
    return NextResponse.json(
      { error: "Your role cannot secure events." },
      { status: 403 },
    );
  }
  const body = await request.json().catch(() => ({}));
  const eventId = String(body.eventId ?? "").trim();
  const quoteId = String(body.quoteId ?? "").trim();
  if (!eventId || !quoteId) return NextResponse.json({ error: "Event and accepted quote are required" }, { status: 400 });

  try {
    const result = await transaction(async (client) => {
      const eventResult = await client.query(`SELECT id, name, client_name, venue, starts_at, ends_at, guest_count, status, secured_at FROM events WHERE id = $1 FOR UPDATE`, [eventId]);
      const quoteResult = await client.query(`SELECT q.id, q.status, q.subtotal, q.discount_amount, q.tax_amount, q.total, q.currency, COALESCE(json_agg(json_build_object('description', i.label, 'quantity', i.quantity, 'total_amount', i.amount) ORDER BY i.created_at) FILTER (WHERE i.id IS NOT NULL), '[]') AS items FROM event_quotes q LEFT JOIN event_quote_items i ON i.quote_id = q.id WHERE q.id = $1 AND q.event_id = $2 GROUP BY q.id`, [quoteId, eventId]);
      const event = eventResult.rows[0];
      const quote = quoteResult.rows[0];
      if (!event || !quote) throw new Error("EVENT_OR_QUOTE_NOT_FOUND");
      if (quote.status !== "approved") throw new Error("QUOTE_NOT_ACCEPTED");
      if (event.secured_at) throw new Error("EVENT_ALREADY_SECURED");
      const netSubtotal = Math.max(0, (Number(quote.subtotal) || 0) - (Number(quote.discount_amount) || 0));
      const quoteTax = Number(quote.tax_amount) || 0;
      const configuredLevies = quoteTax > 0 ? calculateTaxes(netSubtotal, await getTaxConfiguration(), "events") : { breakdown: {}, tax: 0, total: Number(quote.total) || 0 };
  const orderNumber = `EVENT-${event.id.slice(0, 8).toUpperCase()}`;
      const bookingAccount = { id: session.id, name: session.name, email: session.email, role: session.role };
      const snapshot = { event, quote, department: 'event', departmentLabel: 'Event Organization', businessUnit: 'event', bookedBy: bookingAccount, bookingAccount, subtotal: Number(quote.subtotal) || 0, discount: Number(quote.discount_amount) || 0, tax: quoteTax, total: Number(quote.total) || 0, levyLabel: 'GRA E-VAT / statutory levies', levyBreakdown: configuredLevies.breakdown, securedBy: bookingAccount, securedAt: new Date().toISOString() };
      // Event bookings do not have a hotel reservation, so the event UUID is the stable reservation reference for the receipt record.
      const receipt = await client.query(`INSERT INTO hotel_receipts (reservation_id, order_id, order_number, receipt_type, snapshot, created_by) VALUES ($1, $2, $3, 'event_booking', $4::jsonb, $5) RETURNING id`, [event.id, event.id, orderNumber, JSON.stringify(snapshot), session.id]);
      await client.query(`UPDATE events SET status = 'confirmed', secured_at = now(), secured_by = $1, receipt_id = $2, finance_status = 'posted', total_invoiced = $3, balance_due = $3, updated_at = now() WHERE id = $4`, [session.id, receipt.rows[0].id, Number(quote.total) || 0, eventId]);
      await client.query(`UPDATE event_quotes SET status = 'accepted', updated_at = now() WHERE id = $1`, [quoteId]);
      await client.query(`INSERT INTO canonical_financial_ledger (event_key, entity_type, entity_id, source, direction, amount, currency, status, journal_type, source_event_id, occurred_at, metadata) VALUES ($1, 'event', $2, 'event_booking', 'credit', $3, $4, 'posted', 'operational', $1, now(), $5) ON CONFLICT (event_key) DO NOTHING`, [`event-booking:${event.id}:${quote.id}`, event.id, Number(quote.total) || 0, quote.currency || 'GHS', JSON.stringify({ source: 'event', orderNumber: `EVENT-${event.id.slice(0, 8).toUpperCase()}`, eventId: event.id, event_id: event.id, quoteId: quote.id, quote_id: quote.id, receiptId: receipt.rows[0].id, clientName: event.client_name })]);
      return { event, quote, receiptId: receipt.rows[0].id };
    });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Unable to secure event";
    const status = ["EVENT_OR_QUOTE_NOT_FOUND", "QUOTE_NOT_ACCEPTED", "EVENT_ALREADY_SECURED"].includes(message) ? 409 : 500;
    return NextResponse.json({ error: message === "QUOTE_NOT_ACCEPTED" ? "Only an approved quote can secure the event" : message }, { status });
  }
}
