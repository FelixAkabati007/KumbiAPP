import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireRole, requireSession } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { publishRealtime } from "@/lib/realtime";
import { managementRoles } from "@/lib/roles";
import {
  buildNormalizedDepartmentSql,
  ensurePerformanceSchema,
  resolveStaffAndUserIds,
  syncOperationalPerformanceEventsIfStale,
} from "@/lib/performance-service";
import {
  getAccraLookbackStartKey,
  getAccraTodayKey,
  getManagerTargetDepartment,
} from "@/lib/performance-utils";

export const dynamic = "force-dynamic";

const manualPointsSchema = z.object({
  staffId: z.string().uuid("Select a valid active staff member"),
  points: z.coerce
    .number()
    .finite()
    .min(-50, "Adjustment cannot be less than -50 points")
    .max(50, "Adjustment cannot exceed +50 points")
    .refine((n) => n !== 0, "Points must be non-zero"),
  reason: z.string().trim().min(3, "Enter a clear reason (at least 3 characters)").max(300),
  category: z.string().trim().max(80).optional(),
});

const RESOLVED_DEPARTMENT_EXPR = buildNormalizedDepartmentSql("sp", "u");

const RESOLVED_EVENTS_CTE = `
  WITH resolved_events AS (
    SELECT
      pe.id,
      COALESCE(sp.id::text, u.id::text, pe.staff_id::text) AS staff_id,
      COALESCE(sp.user_id::text, u.id::text, pe.user_id::text) AS user_id,
      COALESCE(
        NULLIF(TRIM(CONCAT_WS(' ', sp.first_name, sp.last_name)), ''),
        NULLIF(TRIM(u.name), ''),
        u.email,
        'Staff Member'
      ) AS staff_name,
      ${RESOLVED_DEPARTMENT_EXPR} AS department,
      pe.points,
      pe.source_type,
      COALESCE(pe.completed_at, pe.created_at, CURRENT_TIMESTAMP) AS completed_at,
      pe.metadata
    FROM performance_events pe
    LEFT JOIN LATERAL (
      SELECT s.id, s.user_id, s.first_name, s.last_name,
             NULLIF(to_jsonb(s)->>'department', '') AS department,
             NULLIF(to_jsonb(s)->>'manager_scope', '') AS manager_scope
      FROM staff_profiles s
      WHERE s.id::text = pe.staff_id::text
         OR s.user_id::text = pe.staff_id::text
         OR (pe.user_id IS NOT NULL AND s.user_id::text = pe.user_id::text)
      LIMIT 1
    ) sp ON true
    LEFT JOIN users u
      ON u.id::text = COALESCE(sp.user_id::text, pe.user_id::text, pe.staff_id::text)
    WHERE COALESCE(pe.verification_status, 'verified') = 'verified'
      AND COALESCE(u.role::text, 'staff') <> 'admin'
  )
`;

const PERIOD_NET_EXPR = `COALESCE(SUM(CASE WHEN source_type NOT IN ('reward_redemption', 'reward_redemption_reversal') AND (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN points ELSE 0 END), 0)::numeric`;
const AVAILABLE_BALANCE_EXPR = `COALESCE(SUM(points), 0)::numeric`;

export async function GET(request: Request) {
  const { session, error } = await requireSession();
  if (error) return error;

  try {
    const url = new URL(request.url);
    const hasExplicitFrom = url.searchParams.has("from");
    const hasExplicitTo = url.searchParams.has("to");
    const from = url.searchParams.get("from") || "1970-01-01";
    const to = url.searchParams.get("to") || "2999-12-31";
    const requestedScope = url.searchParams.get("scope");

    // Ensure schema and run throttled operational sync (90-day window when unbounded so /staff stays fast)
    await ensurePerformanceSchema();
    const syncFrom = hasExplicitFrom ? from : getAccraLookbackStartKey(90);
    const syncTo = hasExplicitTo ? to : getAccraTodayKey();
    await syncOperationalPerformanceEventsIfStale({
      from: syncFrom,
      to: syncTo,
      actorId: session.id,
      force: url.searchParams.get("sync") === "1",
    });

    const isManagerial = managementRoles.includes(session.role);

    // Working / Workforce roles (or explicit ?scope=me) receive their personal points ledger
    if (!isManagerial || requestedScope === "me") {
      const resolvedSelf = await resolveStaffAndUserIds(session.id);
      const candidateIds = Array.from(
        new Set(
          [session.id, resolvedSelf?.staffId, resolvedSelf?.userId].filter(
            (v): v is string => Boolean(v),
          ),
        ),
      );

      const [summary, staff, events] = await Promise.all([
        query(
          `${RESOLVED_EVENTS_CTE}
           SELECT COUNT(DISTINCT CASE WHEN (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN staff_id END)::int AS staff_count,
                  ${PERIOD_NET_EXPR} AS total_points,
                  ${AVAILABLE_BALANCE_EXPR} AS available_points,
                  COUNT(CASE WHEN (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN id END)::int AS event_count
           FROM resolved_events
           WHERE staff_id = ANY($3::text[]) OR user_id = ANY($3::text[])`,
          [from, to, candidateIds],
        ),
        query(
          `${RESOLVED_EVENTS_CTE}
           SELECT staff_id, staff_name, department,
                  ${PERIOD_NET_EXPR} AS points,
                  ${AVAILABLE_BALANCE_EXPR} AS available_points,
                  COUNT(CASE WHEN (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN id END)::int AS events,
                  MAX(completed_at) AS last_activity
           FROM resolved_events
           WHERE staff_id = ANY($3::text[]) OR user_id = ANY($3::text[])
           GROUP BY staff_id, staff_name, department
           ORDER BY points DESC`,
          [from, to, candidateIds],
        ),
        query(
          `${RESOLVED_EVENTS_CTE}
           SELECT id, points, source_type, completed_at, metadata, staff_name, department
           FROM resolved_events
           WHERE (staff_id = ANY($3::text[]) OR user_id = ANY($3::text[]))
             AND (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date
           ORDER BY completed_at DESC
           LIMIT 50`,
          [from, to, candidateIds],
        ),
      ]);

      return NextResponse.json({
        summary: summary.rows[0] ?? {
          staff_count: 0,
          total_points: "0",
          available_points: "0",
          event_count: 0,
        },
        staff: staff.rows,
        eligibleStaff: [],
        events: events.rows,
        scope: "My Performance",
      });
    }

    const scope = getManagerTargetDepartment(session.role);
    const scopeClause = scope ? "WHERE department = $3" : "";
    const params = scope ? [from, to, scope] : [from, to];

    const [summary, staff, events, eligibleStaff] = await Promise.all([
      query(
        `${RESOLVED_EVENTS_CTE}
         SELECT COUNT(DISTINCT CASE WHEN (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN staff_id END)::int AS staff_count,
                ${PERIOD_NET_EXPR} AS total_points,
                ${AVAILABLE_BALANCE_EXPR} AS available_points,
                COUNT(CASE WHEN (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN id END)::int AS event_count
         FROM resolved_events
         ${scopeClause}`,
        params,
      ),
      query(
        `${RESOLVED_EVENTS_CTE}
         SELECT staff_id, staff_name, department,
                ${PERIOD_NET_EXPR} AS points,
                ${AVAILABLE_BALANCE_EXPR} AS available_points,
                COUNT(CASE WHEN (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN id END)::int AS events,
                MAX(completed_at) AS last_activity
         FROM resolved_events
         ${scopeClause}
         GROUP BY staff_id, staff_name, department
         HAVING COUNT(CASE WHEN (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date THEN id END) > 0
             OR COALESCE(SUM(points), 0) <> 0
         ORDER BY points DESC`,
        params,
      ),
      query(
        `${RESOLVED_EVENTS_CTE}
         SELECT id, points, source_type, completed_at, metadata, staff_name, department
         FROM resolved_events
         WHERE (timezone('Africa/Accra', completed_at))::date BETWEEN $1::date AND $2::date
           ${scope ? "AND department = $3" : ""}
         ORDER BY completed_at DESC
         LIMIT 100`,
        params,
      ),
      query(
        `SELECT staff_id, staff_name, department
         FROM (
           SELECT sp.id::text AS staff_id,
                  COALESCE(
                    NULLIF(TRIM(CONCAT_WS(' ', sp.first_name, sp.last_name)), ''),
                    NULLIF(TRIM(u.name), ''),
                    u.email
                  ) AS staff_name,
                  ${RESOLVED_DEPARTMENT_EXPR} AS department
           FROM staff_profiles sp
           LEFT JOIN users u ON u.id = sp.user_id
           WHERE COALESCE((NULLIF(to_jsonb(sp)->>'is_active', ''))::boolean, true) = true
             AND COALESCE(u.role::text, 'staff') <> 'admin'
             AND COALESCE(sp.user_id::text, '') <> $1::text
           UNION ALL
           SELECT u.id::text AS staff_id,
                  COALESCE(NULLIF(TRIM(u.name), ''), u.email) AS staff_name,
                  CASE
                    WHEN u.role::text IN ('frontDesk', 'housekeeping', 'hotelManager') THEN 'Hotel'
                    WHEN u.role::text IN ('restaurantFrontDesk', 'waiterWaitress', 'kitchen', 'restaurantManager', 'staff') THEN 'Restaurant'
                    ELSE 'Operations'
                  END AS department
           FROM users u
           WHERE COALESCE((NULLIF(to_jsonb(u)->>'is_active', ''))::boolean, true) = true
             AND u.role::text <> 'admin'
             AND u.id::text <> $1::text
             AND NOT EXISTS (SELECT 1 FROM staff_profiles sp2 WHERE sp2.user_id::text = u.id::text)
         ) directory
         ${scope ? "WHERE department = $2" : ""}
         ORDER BY staff_name ASC`,
        scope ? [session.id, scope] : [session.id],
      ),
    ]);

    return NextResponse.json({
      summary: summary.rows[0] ?? {
        staff_count: 0,
        total_points: "0",
        available_points: "0",
        event_count: 0,
      },
      staff: staff.rows,
      eligibleStaff: eligibleStaff.rows,
      events: events.rows,
      scope: scope ?? "All departments",
    });
  } catch (cause) {
    console.error("[performance] load failed", cause);
    return NextResponse.json({ error: "Unable to load staff performance" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { session, error } = await requireRole(
    "admin",
    "manager",
    "finance",
    "restaurantManager",
    "hotelManager",
    "operationsManager",
  );
  if (error) return error;

  try {
    await ensurePerformanceSchema();
    const body = await request.json();

    if (body.mode === "sync") {
      const from = typeof body.from === "string" ? body.from : "1970-01-01";
      const to = typeof body.to === "string" ? body.to : "2999-12-31";
      // Idempotent attendance check invariant: pe.source_id = ar.id AND pe.source_type = 'attendance_verified'
      const syncedResult = await syncOperationalPerformanceEventsIfStale({
        from,
        to,
        actorId: session.id,
        force: true,
      });
      return NextResponse.json(
        syncedResult ?? { synced: 0, attendance: 0, shiftsCompleted: 0, tasks: 0, maintenance: 0, orders: 0 },
      );
    }

    if (session.role === "finance") {
      return NextResponse.json(
        { error: "Only operational managers and administrators may record manual point adjustments" },
        { status: 403 },
      );
    }

    const parsed = manualPointsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Staff member, non-zero points, and a reason are required" },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const resolved = await resolveStaffAndUserIds(data.staffId);
    if (!resolved || !resolved.hasStaffRecord) {
      return NextResponse.json({ error: "Active staff member not found" }, { status: 404 });
    }
    if (resolved.role === "admin") {
      return NextResponse.json(
        { error: "Administrator accounts are excluded from operational performance scoring." },
        { status: 403 },
      );
    }

    const callerResolved = await resolveStaffAndUserIds(session.id);
    if (
      resolved.userId === session.id ||
      (callerResolved?.staffId && resolved.staffId === callerResolved.staffId)
    ) {
      return NextResponse.json(
        { error: "Self-awarding is prohibited: you cannot adjust your own performance points." },
        { status: 403 },
      );
    }

    const callerDeptScope = getManagerTargetDepartment(session.role);
    if (callerDeptScope && resolved.department !== callerDeptScope) {
      return NextResponse.json(
        { error: `Forbidden: you may only adjust points for staff in the ${callerDeptScope} department.` },
        { status: 403 },
      );
    }

    const verifiedByUuid = /^[0-9a-f-]{36}$/i.test(session.id) ? session.id : null;
    const event = await query(
      `INSERT INTO performance_events (
         staff_id, user_id, source_type, points, completed_at, verified_by, verification_status, metadata
       )
       VALUES ($1::uuid, $2::uuid, 'manager_adjustment', $3::numeric, now(), $4::uuid, 'verified', $5::jsonb)
       RETURNING *`,
      [
        resolved.staffId,
        resolved.userId,
        data.points,
        verifiedByUuid,
        JSON.stringify({
          reason: data.reason,
          category: data.category || "Manager recognition",
        }),
      ],
    );

    await logAudit({
      performedBy: session.id,
      action: "MANUAL_PERFORMANCE_ADJUSTMENT",
      entityType: "performance_event",
      entityId: String(event.rows[0]?.id ?? ""),
      details: {
        targetStaffId: resolved.staffId,
        targetUserId: resolved.userId,
        targetDepartment: resolved.department,
        points: data.points,
        reason: data.reason,
      },
    });
    await publishRealtime("performance.updated", String(event.rows[0]?.id ?? resolved.staffId)).catch(
      () => undefined,
    );

    return NextResponse.json({ event: event.rows[0] }, { status: 201 });
  } catch (cause) {
    console.error("[performance] award failed", cause);
    return NextResponse.json({ error: "Unable to save performance adjustment" }, { status: 500 });
  }
}
