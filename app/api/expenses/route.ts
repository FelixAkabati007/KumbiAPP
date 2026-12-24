import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requireFinanceAccess } from "@/lib/api-auth";
import { z } from "zod";
import { recordFinancialLedgerEntry } from "@/lib/financial-ledger";
import {
  computeMaintenanceAuditFlags,
  MAINTENANCE_RECEIPT_REQUIRED_THRESHOLD,
  validateMaintenanceExpenseSubmission,
  type AuditableExpenseRow,
  type AuditableTicketRow,
} from "@/lib/maintenance-expenses";

const expenseSchema = z.object({
  title: z.string().trim().min(1).max(160),
  category: z.enum([
    "utilities",
    "maintenance",
    "transport",
    "supplies",
    "communications",
    "guest_amenities",
    "laundry_linen",
    "security",
    "food_beverage",
    "cooking_fuel",
    "packaging",
    "pest_control",
    "marketing",
    "professional_services",
    "rent_property",
    "bank_charges",
    "taxes_licenses",
    "staff_welfare",
    "miscellaneous",
  ]),
  department: z.enum(["hotel", "restaurant", "event", "gym", "operations", "administration", "finance"]),
  vendor: z.string().trim().max(160).optional(),
  description: z.string().trim().max(10000).optional(),
  amount: z.coerce.number().positive().finite().max(100000000),
  currency: z.string().trim().toUpperCase().length(3).default("GHS"),
  expenseDate: z.string().date(),
  paymentMethod: z.enum(["cash", "bank_transfer", "mobile_money", "card", "other"]).optional(),
  maintenanceTicketId: z.string().uuid().optional().nullable(),
  quoteUrl: z.string().trim().max(500).optional().nullable(),
  receiptUrl: z.string().trim().max(500).optional().nullable(),
  repairStage: z.enum(["estimate", "parts", "labour", "final_completion"]).optional().nullable(),
});

const statuses = ["submitted", "approved", "rejected", "paid", "cancelled"];

export async function GET() {
  const auth = await requireFinanceAccess({
    allowManagerReadOnly: true,
    allowDepartmentReadOnly: ["restaurantManager"],
  });
  if (auth.error) return auth.error;

  const isRestaurantScoped = auth.departmentScope === "restaurant";
  const [expResult, ticketResult] = await Promise.all([
    query(
      `SELECT e.*,
              requester.name AS requester_name,
              approver.name AS approver_name,
              payer.name AS payer_name,
              mt.ticket_number,
              mt.status AS ticket_status,
              mt.estimated_cost AS ticket_estimated_cost,
              mt.verified_by AS ticket_verified_by,
              verifier.name AS ticket_verifier_name
       FROM public.expenses e
       LEFT JOIN public.users requester ON requester.id = e.requested_by
       LEFT JOIN public.users approver ON approver.id = e.approved_by
       LEFT JOIN public.users payer ON payer.id = e.paid_by
       LEFT JOIN public.maintenance_tickets mt ON mt.id = e.maintenance_ticket_id
       LEFT JOIN public.users verifier ON verifier.id = mt.verified_by
       ${isRestaurantScoped ? "WHERE e.department = 'restaurant'" : ""}
       ORDER BY e.created_at DESC
       LIMIT 200`,
    ),
    query(
      `SELECT id, ticket_number, status, estimated_cost, approved_budget, verified_by
       FROM public.maintenance_tickets
       ORDER BY created_at DESC
       LIMIT 500`,
    ),
  ]);

  const auditFlags = computeMaintenanceAuditFlags(
    ticketResult.rows as AuditableTicketRow[],
    expResult.rows as AuditableExpenseRow[],
  );

  return NextResponse.json({
    expenses: expResult.rows,
    tickets: ticketResult.rows,
    auditFlags,
    actingAuthority: Boolean(auth.actingAuthority),
    readOnlyOversight: Boolean(auth.readOnlyOversight),
    departmentScope: auth.departmentScope ?? null,
  });
}

export async function POST(request: Request) {
  const auth = await requireFinanceAccess();
  if (auth.error) return auth.error;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = expenseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Enter valid expense details" },
      { status: 400 },
    );
  }

  const {
    title,
    category,
    department,
    vendor,
    description,
    amount,
    currency,
    expenseDate,
    paymentMethod,
    maintenanceTicketId,
    quoteUrl,
    receiptUrl,
    repairStage,
  } = parsed.data;

  const result = await transaction(async (client) => {
    let validatedTicketId: string | null = maintenanceTicketId || null;

    if (category === "maintenance") {
      const check = await validateMaintenanceExpenseSubmission(client, {
        maintenanceTicketId,
        vendor,
        amount,
        paymentMethod,
        quoteUrl,
        receiptUrl,
        repairStage,
        actorRole: auth.session.role,
      });
      if (check.error) {
        return { kind: "rule_error" as const, status: check.error.status, error: check.error.error };
      }
      validatedTicketId = check.ticketId;
    }

    const inserted = await client.query(
      `INSERT INTO public.expenses (
         title, category, department, vendor, description, amount, currency,
         expense_date, payment_method, status, requested_by,
         maintenance_ticket_id, quote_url, receipt_url, repair_stage
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'submitted',$10,$11::uuid,$12,$13,$14)
       RETURNING *`,
      [
        title,
        category,
        department,
        vendor || null,
        description || null,
        amount,
        currency,
        expenseDate,
        paymentMethod || null,
        auth.session.id,
        validatedTicketId,
        quoteUrl || null,
        receiptUrl || null,
        repairStage || null,
      ],
    );

    await client.query(
      `INSERT INTO public.expense_approvals (expense_id, action, actor_id, note)
       VALUES ($1,'submitted',$2,$3)`,
      [inserted.rows[0].id, auth.session.id, "Expense submitted"],
    );

    return { kind: "ok" as const, expense: inserted.rows[0] };
  });

  if (result.kind === "rule_error") {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ expense: result.expense }, { status: 201 });
}

export async function PATCH(request: Request) {
  const auth = await requireFinanceAccess();
  if (auth.error) return auth.error;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const status = typeof body?.status === "string" ? body.status : "";
  const uploadedReceiptUrl =
    typeof body?.receiptUrl === "string" && body.receiptUrl.trim()
      ? body.receiptUrl.trim()
      : null;

  if (!id || !statuses.includes(status) || status === "submitted" || status === "cancelled") {
    return NextResponse.json({ error: "Invalid expense status change" }, { status: 400 });
  }

  const result = await transaction(async (client) => {
    const current = await client.query<{
      id: string;
      status: string;
      requested_by: string;
      approved_by: string | null;
      amount: string;
      currency: string;
      title: string;
      category: string;
      department: string;
      payment_method: string | null;
      maintenance_ticket_id: string | null;
      receipt_url: string | null;
    }>(
      `SELECT id, status, requested_by, approved_by, amount, currency, title, category, department,
              payment_method, maintenance_ticket_id, receipt_url
       FROM public.expenses
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );
    const expense = current.rows[0];
    if (!expense) return { kind: "missing" as const };

    if ((status === "approved" || status === "rejected" || status === "paid") && expense.requested_by === auth.session.id) {
      return { kind: "self_approval" as const };
    }

    const effectiveReceiptUrl = uploadedReceiptUrl || expense.receipt_url;
    if (
      status === "paid" &&
      expense.category === "maintenance" &&
      Number(expense.amount) > MAINTENANCE_RECEIPT_REQUIRED_THRESHOLD &&
      !effectiveReceiptUrl
    ) {
      return {
        kind: "missing_receipt" as const,
        error: `Upload a vendor receipt before marking maintenance expenses above GHS ${MAINTENANCE_RECEIPT_REQUIRED_THRESHOLD} as paid.`,
      };
    }

    const updated = await client.query(
      `UPDATE public.expenses
       SET status = $2,
           approved_by = CASE WHEN $2 IN ('approved','rejected') THEN $3 ELSE approved_by END,
           approved_at = CASE WHEN $2 IN ('approved','rejected') THEN now() ELSE approved_at END,
           paid_by = CASE WHEN $2='paid' THEN $3 ELSE paid_by END,
           paid_at = CASE WHEN $2='paid' THEN now() ELSE paid_at END,
           receipt_url = COALESCE($5, receipt_url),
           rejection_reason = CASE WHEN $2='rejected' THEN $4 ELSE rejection_reason END,
           updated_at = now()
       WHERE id = $1
         AND ((status = 'submitted' AND $2 IN ('approved','rejected')) OR (status = 'approved' AND $2 = 'paid'))
       RETURNING *`,
      [id, status, auth.session.id, String(body?.note || "").slice(0, 1000) || null, uploadedReceiptUrl],
    );
    if (!updated.rowCount) return null;

    await client.query(
      `INSERT INTO public.expense_approvals (expense_id, action, actor_id, note)
       VALUES ($1,$2,$3,$4)`,
      [id, status, auth.session.id, String(body?.note || "").slice(0, 1000) || null],
    );

    if (expense.maintenance_ticket_id && status === "paid") {
      await client.query(
        `UPDATE public.maintenance_tickets
         SET actual_cost = COALESCE((
               SELECT SUM(amount)
               FROM public.expenses
               WHERE maintenance_ticket_id = $1::uuid AND status = 'paid'
             ), 0),
             updated_at = NOW()
         WHERE id = $1::uuid`,
        [expense.maintenance_ticket_id],
      );
    }

    if (status === "paid") {
      await recordFinancialLedgerEntry(client, {
        eventKey: `expense-paid-${id}`,
        amount: Number(expense.amount),
        currency: expense.currency,
        direction: "debit",
        status: "paid",
        source: "expense",
        journalType: "expense",
        paymentMethod: expense.payment_method,
        entityType: "expense",
        entityId: id,
        metadata: {
          title: expense.title,
          category: expense.category,
          department: expense.department,
          maintenanceTicketId: expense.maintenance_ticket_id,
          paidBy: auth.session.id,
        },
      });
      await client.query(
        `INSERT INTO public.transaction_logs (transaction_id, amount, currency, status, payment_method, customer_id, items, metadata)
         SELECT $1, amount, currency, 'paid', payment_method, requested_by::text,
                jsonb_build_array(jsonb_build_object('title', title, 'category', category, 'ticketId', maintenance_ticket_id)),
                jsonb_build_object('source', 'expense', 'expenseId', id, 'department', department, 'maintenanceTicketId', maintenance_ticket_id, 'paidBy', $2)
         FROM public.expenses
         WHERE id = $1
           AND NOT EXISTS (SELECT 1 FROM public.transaction_logs WHERE transaction_id = $1 AND metadata->>'source' = 'expense')`,
        [id, auth.session.id],
      );
    }
    return updated.rows[0];
  });

  if (!result || ("kind" in result && result.kind === "missing")) {
    return NextResponse.json({ error: "Expense is no longer actionable" }, { status: 409 });
  }
  if ("kind" in result && result.kind === "self_approval") {
    return NextResponse.json(
      { error: "The requester cannot approve, reject, or mark their own expense as paid" },
      { status: 403 },
    );
  }
  if ("kind" in result && result.kind === "missing_receipt") {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ expense: result });
}
