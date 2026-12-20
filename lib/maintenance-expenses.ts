import type { DatabaseClient } from "@/lib/db";
import type { UserRole } from "@/lib/roles";

export const MAINTENANCE_PETTY_CASH_LIMIT = 200;
export const MAINTENANCE_RECEIPT_REQUIRED_THRESHOLD = 100;
export const ESTIMATE_OVERRUN_TOLERANCE_RATIO = 1.1;

export type MaintenanceExpenseRuleError = {
  status: number;
  error: string;
};

export type MaintenanceExpenseSubmissionInput = {
  maintenanceTicketId?: string | null;
  vendor?: string | null;
  amount: number;
  paymentMethod?: string | null;
  quoteUrl?: string | null;
  receiptUrl?: string | null;
  repairStage?: string | null;
  actorRole: UserRole;
};

/**
 * Validates anti-fraud & financial control rules before creating a maintenance expense.
 */
export async function validateMaintenanceExpenseSubmission(
  client: DatabaseClient,
  input: MaintenanceExpenseSubmissionInput,
): Promise<{ ticketId: string; ticketNumber: string; error: null } | { error: MaintenanceExpenseRuleError }> {
  const ticketId = input.maintenanceTicketId?.trim();
  if (!ticketId) {
    return {
      error: {
        status: 400,
        error: "Maintenance expenses must be linked to an active Maintenance Ticket.",
      },
    };
  }

  const vendor = input.vendor?.trim() ?? "";
  if (vendor.length < 2) {
    return {
      error: {
        status: 400,
        error: "Vendor or technician payee name is required for maintenance expenses.",
      },
    };
  }

  const paymentMethod = input.paymentMethod || "cash";
  if (paymentMethod === "cash" && input.amount > MAINTENANCE_PETTY_CASH_LIMIT) {
    return {
      error: {
        status: 400,
        error: `Cash maintenance payouts are capped at GHS ${MAINTENANCE_PETTY_CASH_LIMIT}. Use Mobile Money, Bank Transfer, or Card for higher amounts.`,
      },
    };
  }

  const hasAttachment = Boolean(input.quoteUrl?.trim() || input.receiptUrl?.trim());
  if (input.amount > MAINTENANCE_RECEIPT_REQUIRED_THRESHOLD && !hasAttachment) {
    return {
      error: {
        status: 400,
        error: `Upload a vendor quote or receipt for maintenance claims above GHS ${MAINTENANCE_RECEIPT_REQUIRED_THRESHOLD}.`,
      },
    };
  }

  const ticketRes = await client.query<{
    id: string;
    ticket_number: string;
    status: string;
    estimated_cost: string | number | null;
    approved_budget: string | number | null;
  }>(
    `SELECT id, ticket_number, status, estimated_cost, approved_budget
     FROM public.maintenance_tickets
     WHERE id = $1::uuid
     FOR UPDATE`,
    [ticketId],
  );

  const ticket = ticketRes.rows[0];
  if (!ticket) {
    return {
      error: { status: 404, error: "Linked maintenance ticket was not found." },
    };
  }

  if (["resolved", "closed", "completed"].includes(ticket.status)) {
    return {
      error: {
        status: 409,
        error: `Ticket ${ticket.ticket_number} is already ${ticket.status}. Reopen it before claiming additional repair expenses.`,
      },
    };
  }

  const existingRes = await client.query<{
    committed_total: string | number;
    duplicate_count: string | number;
  }>(
    `SELECT
       COALESCE(SUM(amount) FILTER (WHERE status NOT IN ('rejected', 'cancelled')), 0) AS committed_total,
       COUNT(*) FILTER (
         WHERE status NOT IN ('rejected', 'cancelled')
           AND amount = $2::numeric
           AND LOWER(COALESCE(vendor, '')) = LOWER($3::text)
           AND COALESCE(repair_stage, '') = COALESCE($4::text, '')
           AND created_at > NOW() - INTERVAL '24 hours'
       ) AS duplicate_count
     FROM public.expenses
     WHERE maintenance_ticket_id = $1::uuid`,
    [ticketId, input.amount, vendor, input.repairStage || ""],
  );

  const committedTotal = Number(existingRes.rows[0]?.committed_total ?? 0);
  const duplicateCount = Number(existingRes.rows[0]?.duplicate_count ?? 0);

  if (duplicateCount > 0) {
    return {
      error: {
        status: 409,
        error: `Duplicate repair claim detected for ticket ${ticket.ticket_number} (${vendor}, GHS ${input.amount.toFixed(2)}).`,
      },
    };
  }

  const ceiling = Number(ticket.approved_budget ?? ticket.estimated_cost ?? 0);
  if (
    ceiling > 0 &&
    committedTotal + input.amount > ceiling * ESTIMATE_OVERRUN_TOLERANCE_RATIO &&
    input.actorRole === "operationsManager"
  ) {
    return {
      error: {
        status: 403,
        error: `Committed claims (GHS ${(committedTotal + input.amount).toFixed(2)}) exceed the approved estimate (GHS ${ceiling.toFixed(2)}) by over 10%. General Manager or Admin must raise the ticket budget first.`,
      },
    };
  }

  return { ticketId: ticket.id, ticketNumber: ticket.ticket_number, error: null };
}

export type AuditFlagSeverity = "high" | "medium";

export type MaintenanceAuditFlag = {
  code:
    | "OVER_ESTIMATE"
    | "MULTIPLE_CLAIMS"
    | "CASH_PAYOUT"
    | "MISSING_RECEIPT"
    | "UNVERIFIED_COMPLETION"
    | "SAME_APPROVER_AND_PAYER";
  severity: AuditFlagSeverity;
  ticketId: string;
  ticketNumber?: string;
  expenseId?: string;
  message: string;
};

export type AuditableTicketRow = {
  id: string;
  ticket_number: string;
  status: string;
  estimated_cost?: string | number | null;
  approved_budget?: string | number | null;
  verified_by?: string | null;
};

export type AuditableExpenseRow = {
  id: string;
  maintenance_ticket_id?: string | null;
  title: string;
  amount: string | number;
  status: string;
  payment_method?: string | null;
  receipt_url?: string | null;
  approved_by?: string | null;
  paid_by?: string | null;
};

/**
 * Computes anti-fraud & internal control flags across maintenance tickets and linked expenses.
 */
export function computeMaintenanceAuditFlags(
  tickets: AuditableTicketRow[],
  expenses: AuditableExpenseRow[],
): MaintenanceAuditFlag[] {
  const flags: MaintenanceAuditFlag[] = [];
  const expensesByTicket = new Map<string, AuditableExpenseRow[]>();

  for (const exp of expenses) {
    if (!exp.maintenance_ticket_id) continue;
    const list = expensesByTicket.get(exp.maintenance_ticket_id) ?? [];
    list.push(exp);
    expensesByTicket.set(exp.maintenance_ticket_id, list);
  }

  for (const ticket of tickets) {
    const linked = (expensesByTicket.get(ticket.id) ?? []).filter(
      (e) => !["rejected", "cancelled"].includes(e.status),
    );
    if (linked.length === 0) continue;

    const committed = linked.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const ceiling = Number(ticket.approved_budget ?? ticket.estimated_cost ?? 0);

    if (ceiling > 0 && committed > ceiling) {
      flags.push({
        code: "OVER_ESTIMATE",
        severity: "high",
        ticketId: ticket.id,
        ticketNumber: ticket.ticket_number,
        message: `${ticket.ticket_number}: Claimed GHS ${committed.toFixed(2)} exceeds estimate GHS ${ceiling.toFixed(2)}.`,
      });
    }

    if (linked.length > 1) {
      flags.push({
        code: "MULTIPLE_CLAIMS",
        severity: "medium",
        ticketId: ticket.id,
        ticketNumber: ticket.ticket_number,
        message: `${ticket.ticket_number}: ${linked.length} separate expense claims submitted on one ticket.`,
      });
    }

    const paidOrApprovedTotal = linked
      .filter((e) => ["approved", "paid"].includes(e.status))
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);

    if (
      paidOrApprovedTotal > 0 &&
      ["resolved", "closed", "completed"].includes(ticket.status) &&
      !ticket.verified_by
    ) {
      flags.push({
        code: "UNVERIFIED_COMPLETION",
        severity: "high",
        ticketId: ticket.id,
        ticketNumber: ticket.ticket_number,
        message: `${ticket.ticket_number}: Marked ${ticket.status} with GHS ${paidOrApprovedTotal.toFixed(2)} spent, awaiting independent verification sign-off.`,
      });
    }

    for (const exp of linked) {
      const amount = Number(exp.amount || 0);
      if (exp.payment_method === "cash" && amount > 100) {
        flags.push({
          code: "CASH_PAYOUT",
          severity: "medium",
          ticketId: ticket.id,
          ticketNumber: ticket.ticket_number,
          expenseId: exp.id,
          message: `${ticket.ticket_number}: "${exp.title}" (GHS ${amount.toFixed(2)}) uses cash instead of Mobile Money / Bank Transfer.`,
        });
      }
      if (exp.status === "paid" && !exp.receipt_url) {
        flags.push({
          code: "MISSING_RECEIPT",
          severity: "high",
          ticketId: ticket.id,
          ticketNumber: ticket.ticket_number,
          expenseId: exp.id,
          message: `${ticket.ticket_number}: Paid expense "${exp.title}" has no receipt uploaded.`,
        });
      }
      if (exp.status === "paid" && exp.approved_by && exp.paid_by && exp.approved_by === exp.paid_by) {
        flags.push({
          code: "SAME_APPROVER_AND_PAYER",
          severity: "medium",
          ticketId: ticket.id,
          ticketNumber: ticket.ticket_number,
          expenseId: exp.id,
          message: `${ticket.ticket_number}: "${exp.title}" was approved and marked paid by the same account.`,
        });
      }
    }
  }

  return flags;
}
