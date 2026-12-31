import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/api-auth";
import { runScheduledAutoCheckout } from "@/lib/attendance-service";
import { query } from "@/lib/db";
import { backfillCanonicalFinancialLedger } from "@/lib/finance-backfill";
import { runOperationalOutboxDrain } from "@/lib/outbox-processor";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { runDailyTrialBalanceReconciliation } from "@/lib/trial-balance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const canonicalNow = await getCanonicalTransactionTimestamp();
  // Schedule-aware auto-checkout honors overnight shifts (e.g. 22:00-06:00)
  // rather than closing open records prematurely at midnight.
  const autoCheckout = await runScheduledAutoCheckout(canonicalNow);

  await backfillCanonicalFinancialLedger(true);
  const drained = await runOperationalOutboxDrain().catch(() => null);
  const trialBalance = await runDailyTrialBalanceReconciliation(canonicalNow).catch(() => null);
  await query("DELETE FROM signup_attempts WHERE created_at < NOW() - INTERVAL '24 hours'").catch(() => undefined);

  const pending = await query(`SELECT count(*)::int AS count FROM operational_outbox WHERE status = 'pending'`);
  return NextResponse.json({
    staleAttendanceClosed: autoCheckout.updated,
    outboxProcessed: drained?.outbox?.length ?? 0,
    pendingOutbox: pending.rows[0]?.count ?? 0,
    trialBalance,
  });
}
