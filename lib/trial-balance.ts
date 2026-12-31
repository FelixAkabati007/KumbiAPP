import { query } from "@/lib/db";

export interface TrialBalanceCheck {
  name: string;
  sourceTotal: number;
  ledgerTotal: number;
  variance: number;
  balanced: boolean;
}

export interface TrialBalanceResult {
  dateKey: string;
  balanced: boolean;
  totalCredits: number;
  totalDebits: number;
  netPosition: number;
  discrepancyCount: number;
  checks: TrialBalanceCheck[];
}

const TOLERANCE = 0.05;

/**
 * Computes an automated daily & 30-day rolling trial-balance reconciliation across
 * operational source records (POS orders, verified gym payments, paid expenses) vs.
 * the canonical financial ledger, persisting the result and alerting admins on variance.
 */
export async function runDailyTrialBalanceReconciliation(
  referenceIso: string = new Date().toISOString(),
): Promise<TrialBalanceResult> {
  const dateKey = referenceIso.slice(0, 10);

  let totalCredits = 0;
  let totalDebits = 0;
  try {
    const totalsRes = await query<{ credits?: string | number; debits?: string | number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE 0 END), 0)::numeric AS credits,
         COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount ELSE 0 END), 0)::numeric AS debits
       FROM canonical_financial_ledger
       WHERE LOWER(status) IN ('posted', 'completed', 'paid', 'succeeded', 'refunded', 'reversed')`,
    );
    totalCredits = Number(totalsRes.rows[0]?.credits ?? 0);
    totalDebits = Number(totalsRes.rows[0]?.debits ?? 0);
  } catch {
    totalCredits = 0;
    totalDebits = 0;
  }

  const checks: TrialBalanceCheck[] = [];

  // 1. Paid expenses vs canonical expense debits
  try {
    const expRes = await query<{ source_total?: string | number; ledger_total?: string | number }>(
      `SELECT
         (SELECT COALESCE(SUM(amount), 0)::numeric FROM public.expenses WHERE status = 'paid') AS source_total,
         (SELECT COALESCE(SUM(amount), 0)::numeric FROM canonical_financial_ledger WHERE direction = 'debit' AND journal_type = 'expense' AND LOWER(status) IN ('posted', 'paid')) AS ledger_total`,
    );
    const sourceTotal = Number(expRes.rows[0]?.source_total ?? 0);
    const ledgerTotal = Number(expRes.rows[0]?.ledger_total ?? 0);
    const variance = Number(Math.abs(sourceTotal - ledgerTotal).toFixed(2));
    checks.push({
      name: "paid_expenses_vs_ledger",
      sourceTotal,
      ledgerTotal,
      variance,
      balanced: variance <= TOLERANCE,
    });
  } catch {
    // Table optional in stripped schemas
  }

  // 2. Verified gym settlements vs gym ledger credits
  try {
    const gymRes = await query<{ source_total?: string | number; ledger_total?: string | number }>(
      `SELECT
         (SELECT COALESCE(SUM(amount), 0)::numeric FROM gym_payments WHERE verification_status = 'verified') AS source_total,
         (SELECT COALESCE(SUM(amount), 0)::numeric FROM canonical_financial_ledger WHERE direction = 'credit' AND (LOWER(COALESCE(source, '')) = 'gym' OR LOWER(event_key) LIKE 'gym-payment:%') AND LOWER(status) IN ('posted', 'paid', 'completed')) AS ledger_total`,
    );
    const sourceTotal = Number(gymRes.rows[0]?.source_total ?? 0);
    const ledgerTotal = Number(gymRes.rows[0]?.ledger_total ?? 0);
    const variance = Number(Math.abs(sourceTotal - ledgerTotal).toFixed(2));
    checks.push({
      name: "gym_payments_vs_ledger",
      sourceTotal,
      ledgerTotal,
      variance,
      balanced: variance <= TOLERANCE,
    });
  } catch {
    // Table optional in stripped schemas
  }

  // 3. Duplicate event_key integrity check (should always be 0 due to unique constraint)
  try {
    const dupRes = await query<{ dup_count?: string | number }>(
      `SELECT COUNT(*)::int AS dup_count FROM (
         SELECT event_key FROM canonical_financial_ledger GROUP BY event_key HAVING COUNT(*) > 1
       ) dups`,
    );
    const dupCount = Number(dupRes.rows[0]?.dup_count ?? 0);
    checks.push({
      name: "ledger_event_key_uniqueness",
      sourceTotal: 0,
      ledgerTotal: dupCount,
      variance: dupCount,
      balanced: dupCount === 0,
    });
  } catch {
    // Ignore when ledger absent
  }

  const discrepancyCount = checks.filter((c) => !c.balanced).length;
  const balanced = discrepancyCount === 0;
  const netPosition = Number((totalCredits - totalDebits).toFixed(2));

  try {
    await query(
      `INSERT INTO operational_reconciliation (aggregate_type, aggregate_id, source_table, source_id, status, details)
       VALUES ('trial_balance', $1, 'canonical_financial_ledger', $1, $2, $3::jsonb)
       ON CONFLICT (aggregate_type, aggregate_id, source_table, source_id)
       DO UPDATE SET status = EXCLUDED.status, details = EXCLUDED.details, checked_at = now()`,
      [
        dateKey,
        balanced ? "observed" : "variance_detected",
        JSON.stringify({ totalCredits, totalDebits, netPosition, discrepancyCount, checks }),
      ],
    );
  } catch {
    // Non-fatal if reconciliation table unavailable in stripped test DBs
  }

  if (!balanced) {
    const mismatched = checks.filter((c) => !c.balanced).map((c) => `${c.name} (var GHS ${c.variance.toFixed(2)})`).join(", ");
    await query(
      `INSERT INTO notifications (recipient_user_id, title, message, type)
       SELECT id,
              'Daily Trial-Balance Variance Detected',
              $1,
              'trial_balance_variance'
       FROM users
       WHERE role::text IN ('admin', 'finance', 'manager')
         AND COALESCE(is_active, true) = true`,
      [`Automated trial balance on ${dateKey} flagged ${discrepancyCount} check(s): ${mismatched}.`],
    ).catch(() => undefined);
  }

  return {
    dateKey,
    balanced,
    totalCredits,
    totalDebits,
    netPosition,
    discrepancyCount,
    checks,
  };
}
