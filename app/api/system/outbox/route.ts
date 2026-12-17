import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { runOperationalOutboxDrain } from "@/lib/outbox-processor";

export async function POST() {
  const auth = await requirePermission("reports");
  if (auth.error) return auth.error;

  const processed = await runOperationalOutboxDrain();
  return NextResponse.json({ ...processed, count: processed.outbox.length });
}

export async function GET() {
  const auth = await requirePermission("reports");
  if (auth.error) return auth.error;
  const result = await query(
    `SELECT status, count(*)::int AS count FROM operational_outbox GROUP BY status ORDER BY status`,
  );
  return NextResponse.json({ statuses: result.rows });
}
