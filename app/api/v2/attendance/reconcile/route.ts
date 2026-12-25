import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { canReviewOperationalAttendance } from "@/lib/attendance-scope";
import { reconcileMissedAttendance } from "@/lib/attendance-reconcile";
import { managementRoles } from "@/lib/roles";

export const dynamic = "force-dynamic";

/**
 * Versioned attendance reconciliation endpoint backed by the canonical
 * workforce-schedule & attendance_records reconciler.
 */
export async function POST() {
  const { session, error } = await requireRole(...managementRoles);
  if (error) return error;
  if (!canReviewOperationalAttendance(session.role)) {
    return NextResponse.json(
      { error: "Only operational managers and administrators may reconcile attendance", apiVersion: "2" },
      { status: 403 },
    );
  }

  try {
    const { created, reconciledDate } = await reconcileMissedAttendance(session.role);
    return NextResponse.json({
      apiVersion: "2",
      created,
      reconciledDate,
      lifecycle: "absence_review",
    });
  } catch (cause) {
    console.error("[attendance-v2] reconciliation failed", cause);
    return NextResponse.json(
      { error: "Unable to reconcile missed attendance", apiVersion: "2" },
      { status: 500 },
    );
  }
}

export function OPTIONS() {
  return NextResponse.json({ apiVersion: "2", status: "ok" });
}
