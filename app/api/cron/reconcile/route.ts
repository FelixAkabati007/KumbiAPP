import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/api-auth";
import { query, transaction } from "@/lib/db";
import { propertyDayExpression } from "@/lib/operational-day";
import { backfillCanonicalFinancialLedger } from "@/lib/finance-backfill";
import { runOperationalOutboxDrain } from "@/lib/outbox-processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await transaction(async (client) => {
    const stale = await client.query(
      `UPDATE attendance_records
       SET check_out_at = COALESCE(check_out_at, now()),
           status = 'auto_closed',
           updated_at = now(),
           notes = CONCAT_WS(' ', notes, 'Auto-closed at operational day boundary.')
       WHERE check_in_at IS NOT NULL
         AND check_out_at IS NULL
         AND COALESCE(status, '') NOT IN ('auto_checked_out', 'checked_out', 'auto_closed')
         AND created_at::date < ${propertyDayExpression()}
       RETURNING id, staff_id`,
    );
    for (const record of stale.rows) {
      await client.query(
        `INSERT INTO operational_outbox (event_type, aggregate_type, aggregate_id, idempotency_key, payload)
         SELECT 'attendance.auto_closed', 'attendance', $1::text, $2::text, $3::jsonb
         WHERE NOT EXISTS (
           SELECT 1 FROM operational_outbox WHERE idempotency_key = $2::text
         )`,
        [record.id, `attendance-auto-closed:${record.id}`, JSON.stringify({ staffId: record.staff_id })],
      );
    }
    return stale.rows.length;
  });

  await backfillCanonicalFinancialLedger(true);
  const drained = await runOperationalOutboxDrain().catch(() => null);
  await query("DELETE FROM signup_attempts WHERE created_at < NOW() - INTERVAL '24 hours'").catch(() => undefined);

  const pending = await query(`SELECT count(*)::int AS count FROM operational_outbox WHERE status = 'pending'`);
  return NextResponse.json({
    staleAttendanceClosed: result,
    outboxProcessed: drained?.outbox?.length ?? 0,
    pendingOutbox: pending.rows[0]?.count ?? 0,
  });
}
