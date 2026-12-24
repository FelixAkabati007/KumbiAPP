import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";
import { propertyDayExpression } from "@/lib/operational-day";
import { financeDepartmentSql } from "@/lib/finance-classification";

export const dynamic = "force-dynamic";

async function safeNumber(sql: string): Promise<number> {
  try {
    const res = await query<{ count?: string | number; total?: string | number }>(sql);
    return Number(res.rows[0]?.count ?? res.rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}

export async function GET() {
  const { session, error } = await requireRole("admin", "manager", "finance");
  if (error) return error;

  const dayExpr = propertyDayExpression("occurred_at");
  const todayExpr = propertyDayExpression();

  const [
    submittedExpensesCount,
    submittedExpensesAmount,
    approvedUnpaidExpensesCount,
    approvedUnpaidExpensesAmount,
    pendingGymVerifications,
    pendingPayrollRecords,
    unresolvedExceptionsCount,
    todayNetRevenue,
    todayRefundTotal,
  ] = await Promise.all([
    safeNumber(`SELECT COUNT(*)::int AS count FROM public.expenses WHERE status = 'submitted'`),
    safeNumber(`SELECT COALESCE(SUM(amount), 0)::numeric AS total FROM public.expenses WHERE status = 'submitted'`),
    safeNumber(`SELECT COUNT(*)::int AS count FROM public.expenses WHERE status = 'approved'`),
    safeNumber(`SELECT COALESCE(SUM(amount), 0)::numeric AS total FROM public.expenses WHERE status = 'approved'`),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM gym_payments WHERE verification_status IN ('pending_verification', 'pending_reconciliation')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM payroll_records WHERE status IN ('draft', 'submitted', 'approved', 'processed')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM canonical_financial_ledger WHERE LOWER(status) IN ('posted','completed','paid','succeeded') AND COALESCE(metadata->>'classificationResolvedAt', '') = '' AND COALESCE(journal_type, '') NOT IN ('expense', 'payroll') AND LOWER(COALESCE(source, '')) NOT IN ('expense', 'payroll', 'event_booking') AND (${financeDepartmentSql}) = 'shared' AND NOT ((LOWER(COALESCE(event_key, '')) LIKE 'f0-%' OR LOWER(COALESCE(event_key, '')) LIKE 'fo-%') OR LOWER(COALESCE(event_key, '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(event_key, '')) LIKE 'event-payment:%' OR LOWER(COALESCE(source, '')) LIKE 'f0-%' OR LOWER(COALESCE(source, '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(source, '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'event-payment:%')`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(CASE WHEN direction = 'credit' AND COALESCE(journal_type, '') NOT IN ('refund','reversal','adjustment','expense','payroll') AND LOWER(COALESCE(source, '')) NOT IN ('expense','payroll') THEN amount WHEN direction = 'debit' AND journal_type IN ('refund','reversal','adjustment') THEN -amount ELSE 0 END), 0)::numeric AS total FROM canonical_financial_ledger WHERE LOWER(status) IN ('posted','completed','paid','succeeded','refunded','reversed') AND COALESCE(source, '') NOT IN ('event_booking', 'event_booking_void', 'hotel_folio') AND COALESCE(payment_method, '') <> 'guest-folio' AND ${dayExpr} = ${todayExpr}`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(amount), 0)::numeric AS total FROM canonical_financial_ledger WHERE LOWER(status) IN ('posted','completed','paid','succeeded','refunded','reversed') AND direction = 'debit' AND journal_type IN ('refund','reversal','adjustment') AND ${dayExpr} = ${todayExpr}`,
    ),
  ]);

  return NextResponse.json({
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
  });
}
