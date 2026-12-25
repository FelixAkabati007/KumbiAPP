import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { activeFlagExpr } from "@/lib/db/user-sql";
import { validateMaintenanceExpenseSubmission } from "@/lib/maintenance-expenses";
import { publishRealtime } from "@/lib/realtime";

const repairExpenseSchema = z.object({
  title: z.string().trim().min(2).max(160),
  vendor: z.string().trim().min(2).max(160),
  amount: z.coerce.number().positive().finite().max(10000000),
  expenseDate: z.string().date().optional(),
  paymentMethod: z.enum(["mobile_money", "bank_transfer", "card", "cash", "other"]).default("mobile_money"),
  repairStage: z.enum(["estimate", "parts", "labour", "final_completion"]).default("parts"),
  description: z.string().trim().max(4000).optional(),
  quoteUrl: z.string().trim().max(500).optional().nullable(),
  receiptUrl: z.string().trim().max(500).optional().nullable(),
});

/**
 * Scoped repair expense requisition endpoint tied directly to a single maintenance ticket.
 * Operations Manager (and GM acting as Operations Manager) can request funds here without
 * unlocking full Finance ledger access, while Finance / GM / Admin enforce approval & payment controls.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  let auth = await requirePermission("maintenance");
  if (auth.error) {
    auth = await requirePermission("operations");
    if (auth.error) return auth.error;
  }

  if (!["admin", "manager", "operationsManager", "hotelManager"].includes(auth.session.role)) {
    return NextResponse.json(
      { error: "Only Operations, Hotel, General Manager, or Admin can request repair expenses" },
      { status: 403 },
    );
  }

  const { id: ticketId } = await context.params;
  const rawBody = await request.json().catch(() => null);
  const parsed = repairExpenseSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Enter valid repair expense details" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const expenseDate = data.expenseDate || new Date().toISOString().slice(0, 10);

  const txResult = await transaction(async (client) => {
    const check = await validateMaintenanceExpenseSubmission(client, {
      maintenanceTicketId: ticketId,
      vendor: data.vendor,
      amount: data.amount,
      paymentMethod: data.paymentMethod,
      quoteUrl: data.quoteUrl,
      receiptUrl: data.receiptUrl,
      repairStage: data.repairStage,
      actorRole: auth.session.role,
    });

    if (check.error) {
      return { kind: "rule_error" as const, status: check.error.status, error: check.error.error };
    }

    const inserted = await client.query(
      `INSERT INTO public.expenses (
         title, category, department, vendor, description, amount, currency,
         expense_date, payment_method, status, requested_by,
         maintenance_ticket_id, quote_url, receipt_url, repair_stage
       )
       VALUES ($1, 'maintenance', 'operations', $2, $3, $4, 'GHS', $5, $6, 'submitted', $7, $8::uuid, $9, $10, $11)
       RETURNING *`,
      [
        data.title,
        data.vendor,
        data.description || null,
        data.amount,
        expenseDate,
        data.paymentMethod,
        auth.session.id,
        check.ticketId,
        data.quoteUrl || null,
        data.receiptUrl || null,
        data.repairStage,
      ],
    );

    const createdExpense = inserted.rows[0];

    await client.query(
      `INSERT INTO public.expense_approvals (expense_id, action, actor_id, note)
       VALUES ($1, 'submitted', $2, $3)`,
      [
        createdExpense.id,
        auth.session.id,
        `Repair expense submitted for ${check.ticketNumber} (${data.repairStage})`,
      ],
    );

    await client.query(
      `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        auth.session.id,
        "maintenance_expense_requested",
        "expense",
        createdExpense.id,
        JSON.stringify({
          ticketId: check.ticketId,
          ticketNumber: check.ticketNumber,
          amount: data.amount,
          vendor: data.vendor,
          paymentMethod: data.paymentMethod,
          repairStage: data.repairStage,
          hasAttachment: Boolean(data.quoteUrl || data.receiptUrl),
        }),
      ],
    );

    const dedupeKey = `maintenance_expense_req:${createdExpense.id}`;
    await client.query(
      `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
       SELECT u.id, $1::varchar, $2::text, $3::varchar, $5::jsonb
       FROM users u
       WHERE u.role::text IN ('finance', 'manager', 'admin')
         AND ${activeFlagExpr("u")}
         AND u.id <> $4::uuid
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.recipient_user_id::text = u.id::text
             AND n.type = $3::varchar
             AND n.metadata->>'dedupeKey' = $6::text
         )`,
      [
        `Repair expense pending (${check.ticketNumber})`,
        `${auth.session.name || auth.session.email} requested GHS ${data.amount.toFixed(2)} for ${data.title} (${data.vendor}).`,
        "finance",
        auth.session.id,
        JSON.stringify({ dedupeKey, ticketId: check.ticketId, expenseId: createdExpense.id }),
        dedupeKey,
      ],
    );

    return { kind: "ok" as const, expense: createdExpense };
  });

  if (txResult.kind === "rule_error") {
    return NextResponse.json({ error: txResult.error }, { status: txResult.status });
  }

  publishRealtime("maintenance.updated", ticketId);
  publishRealtime("expenses.updated", String(txResult.expense.id));
  publishRealtime("notifications.updated", String(txResult.expense.id));
  return NextResponse.json({ expense: txResult.expense }, { status: 201 });
}

const withdrawRepairExpenseSchema = z.object({
  expenseId: z.string().uuid(),
  reason: z.string().trim().max(500).optional(),
});

/**
 * Allows the requester (or Admin) to withdraw a still-submitted repair expense
 * on a maintenance ticket so accidental/duplicate claims do not block ticket completion.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  let auth = await requirePermission("maintenance");
  if (auth.error) {
    auth = await requirePermission("operations");
    if (auth.error) return auth.error;
  }

  if (!["admin", "manager", "operationsManager", "hotelManager"].includes(auth.session.role)) {
    return NextResponse.json(
      { error: "Only Operations, Hotel, General Manager, or Admin can withdraw repair expenses" },
      { status: 403 },
    );
  }

  const { id: ticketId } = await context.params;
  const rawBody = await request.json().catch(() => null);
  const parsed = withdrawRepairExpenseSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid expense withdrawal payload" },
      { status: 400 },
    );
  }

  const note = parsed.data.reason?.trim() || "Withdrawn by requester";
  const txResult = await transaction(async (client) => {
    const existingRes = await client.query<{
      id: string;
      status: string;
      requested_by: string;
      title: string;
      amount: string;
    }>(
      `SELECT id, status, requested_by, title, amount
       FROM public.expenses
       WHERE id = $1::uuid AND maintenance_ticket_id = $2::uuid
       FOR UPDATE`,
      [parsed.data.expenseId, ticketId],
    );
    const expense = existingRes.rows[0];
    if (!expense) return { kind: "missing" as const };
    if (expense.status !== "submitted") return { kind: "not_submitted" as const };
    if (expense.requested_by !== auth.session.id && auth.session.role !== "admin") {
      return { kind: "forbidden" as const };
    }

    const updated = await client.query(
      `UPDATE public.expenses
       SET status = 'cancelled',
           rejection_reason = $2,
           updated_at = NOW()
       WHERE id = $1::uuid AND status = 'submitted'
       RETURNING *`,
      [expense.id, note],
    );
    await client.query(
      `INSERT INTO public.expense_approvals (expense_id, action, actor_id, note)
       VALUES ($1, 'cancelled', $2, $3)`,
      [expense.id, auth.session.id, note],
    );
    await client.query(
      `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES ($1, 'maintenance_expense_withdrawn', 'expense', $2, $3::jsonb)`,
      [auth.session.id, expense.id, JSON.stringify({ ticketId, note, amount: Number(expense.amount) })],
    );

    return { kind: "ok" as const, expense: updated.rows[0] };
  });

  if (txResult.kind === "missing") {
    return NextResponse.json({ error: "Linked repair expense was not found" }, { status: 404 });
  }
  if (txResult.kind === "not_submitted") {
    return NextResponse.json({ error: "Only awaiting-approval expenses can be withdrawn" }, { status: 409 });
  }
  if (txResult.kind === "forbidden") {
    return NextResponse.json({ error: "Only the requester or Admin can withdraw this expense" }, { status: 403 });
  }

  publishRealtime("maintenance.updated", ticketId);
  publishRealtime("expenses.updated", String(txResult.expense.id));
  return NextResponse.json({ expense: txResult.expense });
}
