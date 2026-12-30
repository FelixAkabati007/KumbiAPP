import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { error } = await requireRole("admin", "manager");
  if (error) return error;

  try {
    const url = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
    const eventType = url.searchParams.get("eventType")?.trim() || "";

    const res = eventType
      ? await query<{ id: string; event_type: string; payload: unknown; created_at: string }>(
          `SELECT id, event_type, payload, created_at
           FROM system_events
           WHERE event_type = $1
           ORDER BY created_at DESC
           LIMIT $2`,
          [eventType, limit],
        )
      : await query<{ id: string; event_type: string; payload: unknown; created_at: string }>(
          `SELECT id, event_type, payload, created_at
           FROM system_events
           ORDER BY created_at DESC
           LIMIT $1`,
          [limit],
        );

    return NextResponse.json(
      { events: res.rows },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } },
    );
  } catch (cause) {
    console.error("[system/events] failed to load system events", cause);
    return NextResponse.json({ error: "Unable to load system events" }, { status: 500 });
  }
}
