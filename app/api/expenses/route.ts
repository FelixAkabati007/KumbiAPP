import { NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requireFinanceAccess } from "@/lib/api-auth";
import { activeFlagExpr } from "@/lib/db/user-sql";
import { publishRealtime } from "@/lib/realtime";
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
  const [expResult, ticketResult, financePresence] = await Promise.all([
    query(
      `SELECT e.*,
              requester.name AS requester_name,
              approver.name AS approver_name,
              payer.name AS payer_name,
              mt.ticket_number,
              mt.status AS ticket_status,
              mt.estimated_cost AS ticket_estimated_cost,
              mt.verified_by AS ticket_verified_by,
              verifier.name AS ticket_verifier_name,
              COALESCE((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', ea.id,
                    'action', ea.action,
                    'note', ea.note,
                    'actorName', COALESCE(NULLIF(TRIM(au.name), ''), au.email),
                    'actorRole', au.role::text,
                    'createdAt', ea.created_at
                  ) ORDER BY ea.created_at ASC
                )
                FROM public.expense_approvals ea
                LEFT JOIN public.users au ON au.id = ea.actor_id
                WHERE ea.expense_id = e.id
              ), '[]'::jsonb) AS approval_history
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
    Promise.resolve(
      query<{ has_finance: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.role::text = 'finance' AND ${activeFlagExpr("u")}) AS has_finance`,
      ),
    ).catch(() => ({ rows: [{ has_finance: false }] })),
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
    hasActiveFinanceUser: Boolean(financePresence?.rows?.[0]?.has_finance),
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

  const dedupeKey = `expense_submitted:${result.expense.id}`;
  await Promise.resolve(
    query(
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
        `Expense awaiting review (${department})`,
        `${auth.session.name || auth.session.email} submitted "${title}" for GHS ${amount.toFixed(2)}.`,
        "finance",
        auth.session.id,
        JSON.stringify({ dedupeKey, expenseId: result.expense.id, department }),
        dedupeKey,
      ],
    ),
  ).catch(() => undefined);

  await Promise.resolve(publishRealtime("expenses.updated", String(result.expense.id))).catch(() => undefined);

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

  if (!id || !statuses.includes(status) || status === "submitted") {
    return NextResponse.json({ error: "Invalid expense status change" }, { status: 400 });
  }

  const rawNote = typeof body?.note === "string" ? body.note.trim().slice(0, 1000) : "";
  const adminOverride = body?.adminOverride === true;
  const note =
    rawNote ||
    (status === "rejected"
      ? "Rejected by finance"
      : status === "cancelled"
        ? "Withdrawn by requester"
        : null);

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
      vendor?: string | null;
      description?: string | null;
      payment_method: string | null;
      maintenance_ticket_id: string | null;
      receipt_url: string | null;
      requester_name?: string | null;
      requester_email?: string | null;
      requester_role?: string | null;
      approver_name?: string | null;
      approver_email?: string | null;
      approver_role?: string | null;
    }>(
      `SELECT e.id, e.status, e.requested_by, e.approved_by, e.amount, e.currency, e.title, e.category, e.department,
              e.vendor, e.description, e.payment_method, e.maintenance_ticket_id, e.receipt_url,
              req.name AS requester_name, req.email AS requester_email, req.role::text AS requester_role,
              app.name AS approver_name, app.email AS approver_email, app.role::text AS approver_role
       FROM public.expenses e
       LEFT JOIN public.users req ON req.id = e.requested_by
       LEFT JOIN public.users app ON app.id = e.approved_by
       WHERE e.id = $1
       FOR UPDATE OF e`,
      [id],
    );
    const expense = current.rows[0];
    if (!expense) return { kind: "missing" as const };

    let adminSelfOverride = false;
    let hasActiveFinance = false;

    if (status === "cancelled") {
      if (expense.status !== "submitted") {
        return { kind: "conflict" as const };
      }
      if (expense.requested_by !== auth.session.id && auth.session.role !== "admin") {
        return { kind: "cancel_forbidden" as const };
      }
    } else if ((status === "approved" || status === "paid") && expense.requested_by === auth.session.id) {
      if (auth.session.role !== "admin") {
        return { kind: "self_approval" as const };
      }
      const financeCheck = await client
        .query<{ has_finance: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.role::text = 'finance' AND ${activeFlagExpr("u")}) AS has_finance`,
        )
        .catch(() => ({ rows: [{ has_finance: false }] }));
      hasActiveFinance = Boolean(financeCheck.rows[0]?.has_finance);
      if (hasActiveFinance && !adminOverride) {
        return { kind: "admin_override_required" as const };
      }
      adminSelfOverride = true;
    }

    const auditNote = adminSelfOverride
      ? `${note ? `${note} · ` : ""}[Admin Self-Review · ${hasActiveFinance ? "Explicit Override" : "No Active Finance User"}]`
      : note;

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
           rejection_reason = CASE WHEN $2 IN ('rejected','cancelled') THEN $4 ELSE rejection_reason END,
           updated_at = now()
       WHERE id = $1
         AND ((status = 'submitted' AND $2 IN ('approved','rejected','cancelled')) OR (status = 'approved' AND $2 = 'paid'))
       RETURNING *`,
      [id, status, auth.session.id, note, uploadedReceiptUrl],
    );
    if (!updated.rowCount) return null;

    await client.query(
      `INSERT INTO public.expense_approvals (expense_id, action, actor_id, note)
       VALUES ($1,$2,$3,$4)`,
      [id, status, auth.session.id, auditNote],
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
      const performedBy = {
        id: expense.requested_by,
        name: expense.requester_name ?? null,
        accountName: expense.requester_name ?? expense.requester_email ?? expense.requested_by,
        email: expense.requester_email ?? null,
        role: expense.requester_role ?? null,
      };
      const approvedBy = expense.approved_by
        ? {
            id: expense.approved_by,
            name: expense.approver_name ?? null,
            accountName: expense.approver_name ?? expense.approver_email ?? expense.approved_by,
            email: expense.approver_email ?? null,
            role: expense.approver_role ?? null,
          }
        : {
            id: auth.session.id,
            name: auth.session.name ?? null,
            accountName: auth.session.name ?? auth.session.email,
            email: auth.session.email,
            role: auth.session.role,
          };
      const items = [
        {
          name: expense.title,
          description: expense.vendor ? `${expense.category} · ${expense.vendor}` : expense.category,
          quantity: 1,
          price: Number(expense.amount),
        },
      ];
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
          vendor: expense.vendor ?? null,
          description: expense.description ?? null,
          category: expense.category,
          department: expense.department,
          maintenanceTicketId: expense.maintenance_ticket_id,
          paidBy: auth.session.id,
          performedBy,
          approvedBy,
          items,
        },
      });
      await client.query(
        `INSERT INTO public.transaction_logs (transaction_id, amount, currency, status, payment_method, customer_id, items, metadata)
         SELECT $1, amount, currency, 'paid', payment_method, requested_by::text,
                jsonb_build_array(jsonb_build_object('name', title, 'title', title, 'category', category, 'vendor', vendor, 'quantity', 1, 'price', amount, 'ticketId', maintenance_ticket_id)),
                jsonb_build_object(
                  'source', 'expense',
                  'expenseId', id,
                  'department', department,
                  'maintenanceTicketId', maintenance_ticket_id,
                  'paidBy', $2,
                  'performedBy', $3::jsonb,
                  'approvedBy', $4::jsonb
                )
         FROM public.expenses
         WHERE id = $1
           AND NOT EXISTS (SELECT 1 FROM public.transaction_logs WHERE transaction_id = $1 AND metadata->>'source' = 'expense')`,
        [id, auth.session.id, JSON.stringify(performedBy), JSON.stringify(approvedBy)],
      );
    }
    return {
      expense: updated.rows[0],
      previousRequestedBy: expense.requested_by,
      title: expense.title,
      amount: Number(expense.amount),
      department: expense.department,
      maintenanceTicketId: expense.maintenance_ticket_id,
      adminSelfOverride,
      hasActiveFinance,
    };
  });

  if (!result || ("kind" in result && (result.kind === "missing" || result.kind === "conflict"))) {
    return NextResponse.json({ error: "Expense is no longer actionable" }, { status: 409 });
  }
  if ("kind" in result && result.kind === "cancel_forbidden") {
    return NextResponse.json(
      { error: "Only the requester or an Administrator can withdraw a submitted expense" },
      { status: 403 },
    );
  }
  if ("kind" in result && result.kind === "self_approval") {
    return NextResponse.json(
      { error: "The requester cannot approve or mark their own expense as paid" },
      { status: 403 },
    );
  }
  if ("kind" in result && result.kind === "admin_override_required") {
    return NextResponse.json(
      { error: "An active Finance Manager exists. Confirm explicit Admin override or ask Finance to review." },
      { status: 409 },
    );
  }
  if ("kind" in result && result.kind === "missing_receipt") {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  if (result.previousRequestedBy && result.previousRequestedBy !== auth.session.id) {
    const decisionDedupe = `expense_decision:${id}:${status}`;
    const label =
      status === "approved"
        ? "Approved"
        : status === "rejected"
          ? "Rejected"
          : status === "paid"
            ? "Paid"
            : "Cancelled";
    await Promise.resolve(
      query(
        `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
         SELECT $1::uuid, $2::varchar, $3::text, $4::varchar, $5::jsonb
         WHERE NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.recipient_user_id::text = $1::text
             AND n.type = $4::varchar
             AND n.metadata->>'dedupeKey' = $6::text
         )`,
        [
          result.previousRequestedBy,
          `Expense ${label}: ${result.title}`,
          `Your expense "${result.title}" (GHS ${result.amount.toFixed(2)}) was ${label.toLowerCase()} by ${auth.session.name || auth.session.email}.${note ? ` Note: ${note}` : ""}`,
          result.maintenanceTicketId ? "operations" : "finance",
          JSON.stringify({ dedupeKey: decisionDedupe, expenseId: id, status, ticketId: result.maintenanceTicketId }),
          decisionDedupe,
        ],
      ),
    ).catch(() => undefined);
  }

  await Promise.resolve(
    query(
      `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'expense', $3, $4::jsonb)`,
      [
        auth.session.id,
        result.adminSelfOverride ? "expense_admin_override" : `expense_${status}`,
        id,
        JSON.stringify({
          status,
          note,
          adminSelfOverride: result.adminSelfOverride,
          noActiveFinanceUser: result.adminSelfOverride ? !result.hasActiveFinance : undefined,
          amount: result.amount,
          department: result.department,
          maintenanceTicketId: result.maintenanceTicketId,
        }),
      ],
    ),
  ).catch(() => undefined);

  await Promise.all([
    Promise.resolve(publishRealtime("expenses.updated", id)),
    Promise.resolve(publishRealtime("finance.updated", id)),
    ...(result.maintenanceTicketId
      ? [Promise.resolve(publishRealtime("maintenance.updated", result.maintenanceTicketId))]
      : []),
  ]).catch(() => undefined);

  return NextResponse.json({ expense: result.expense });
}
