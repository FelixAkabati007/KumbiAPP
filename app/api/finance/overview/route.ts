import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";
import { propertyDayExpression } from "@/lib/operational-day";
import { financeDepartmentSql } from "@/lib/finance-classification";

export const dynamic = "force-dynamic";

async function safeQueryRow(sql: string): Promise<Record<string, unknown>> {
  try {
    const res = await query<Record<string, unknown>>(sql);
    return res.rows[0] ?? {};
  } catch {
    return {};
  }
}

export async function GET() {
  const { session, error } = await requireRole("admin", "manager", "finance");
  if (error) return error;

  const dayExpr = propertyDayExpression("occurred_at");
  const todayExpr = propertyDayExpression();

  const [
    expenseCountRow,
    expenseAmountRow,
    gymCountRow,
    payrollCountRow,
    exceptionsCountRow,
    ledgerTodayRow,
  ] = await Promise.all([
    safeQueryRow(
      `SELECT COUNT(*) FILTER (WHERE status = 'submitted')::int AS submitted_count,
              COUNT(*) FILTER (WHERE status = 'approved')::int AS approved_count
       FROM public.expenses
       WHERE status IN ('submitted', 'approved')`,
    ),
    safeQueryRow(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'submitted'), 0)::numeric AS total,
              COALESCE(SUM(amount) FILTER (WHERE status = 'approved'), 0)::numeric AS approved_total
       FROM public.expenses
       WHERE status IN ('submitted', 'approved')`,
    ),
    safeQueryRow(
      `SELECT COUNT(*)::int AS count FROM gym_payments WHERE verification_status IN ('pending_verification', 'pending_reconciliation')`,
    ),
    safeQueryRow(
      `SELECT COUNT(*)::int AS count FROM payroll_records WHERE status IN ('draft', 'submitted', 'approved', 'processed')`,
    ),
    safeQueryRow(
      `SELECT COUNT(*)::int AS count FROM canonical_financial_ledger WHERE LOWER(status) IN ('posted','completed','paid','succeeded') AND COALESCE(metadata->>'classificationResolvedAt', '') = '' AND COALESCE(journal_type, '') NOT IN ('expense', 'payroll') AND LOWER(COALESCE(source, '')) NOT IN ('expense', 'payroll', 'event_booking') AND (${financeDepartmentSql}) = 'shared' AND NOT ((LOWER(COALESCE(event_key, '')) LIKE 'f0-%' OR LOWER(COALESCE(event_key, '')) LIKE 'fo-%') OR LOWER(COALESCE(event_key, '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(event_key, '')) LIKE 'event-payment:%' OR LOWER(COALESCE(source, '')) LIKE 'f0-%' OR LOWER(COALESCE(source, '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(source, '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'event-payment:%')`,
    ),
    safeQueryRow(
      `SELECT COALESCE(SUM(CASE WHEN direction = 'credit' AND COALESCE(journal_type, '') NOT IN ('refund','reversal','adjustment','expense','payroll') AND LOWER(COALESCE(source, '')) NOT IN ('expense','payroll') AND COALESCE(source, '') NOT IN ('event_booking', 'event_booking_void', 'hotel_folio') AND COALESCE(payment_method, '') <> 'guest-folio' THEN amount WHEN direction = 'debit' AND journal_type IN ('refund','reversal','adjustment') AND COALESCE(source, '') NOT IN ('event_booking', 'event_booking_void', 'hotel_folio') AND COALESCE(payment_method, '') <> 'guest-folio' THEN -amount ELSE 0 END), 0)::numeric AS total,
              COALESCE(SUM(CASE WHEN direction = 'debit' AND journal_type IN ('refund','reversal','adjustment') THEN amount ELSE 0 END), 0)::numeric AS refund_total
       FROM canonical_financial_ledger
       WHERE LOWER(status) IN ('posted','completed','paid','succeeded','refunded','reversed')
         AND ${dayExpr} = ${todayExpr}`,
    ),
  ]);

  const submittedExpensesCount = Number(expenseCountRow.submitted_count ?? expenseCountRow.count ?? 0);
  const submittedExpensesAmount = Number(expenseAmountRow.total ?? 0);
  const approvedUnpaidExpensesCount = Number(expenseCountRow.approved_count ?? expenseCountRow.count ?? 0);
  const approvedUnpaidExpensesAmount = Number(expenseAmountRow.approved_total ?? expenseAmountRow.total ?? 0);
  const pendingGymVerifications = Number(gymCountRow.count ?? 0);
  const pendingPayrollRecords = Number(payrollCountRow.count ?? 0);
  const unresolvedExceptionsCount = Number(exceptionsCountRow.count ?? 0);
  const todayNetRevenue = Number(ledgerTodayRow.total ?? 0);
  const todayRefundTotal = Number(ledgerTodayRow.refund_total ?? ledgerTodayRow.total ?? 0);

  return NextResponse.json(
    {
      role: session.role,
      generatedAt: new Date().toISOString(),
      metrics: {
        submittedExpensesCount,
        submittedExpensesAmount: Number(submittedExpensesAmount.toFixed(2)),
        approvedUnpaidExpensesCount,
        approvedUnpaidExpensesAmount: Number(approvedUnpaidExpensesAmount.toFixed(2)),
        pendingGymVerifications,
        pendingPayrollRecords,
        unresolvedExceptionsCount,
        todayNetRevenue: Number(todayNetRevenue.toFixed(2)),
        todayRefundTotal: Number(todayRefundTotal.toFixed(2)),
      },
    },
    { headers: { "Cache-Control": "private, max-age=5, stale-while-revalidate=15" } },
  );
}
