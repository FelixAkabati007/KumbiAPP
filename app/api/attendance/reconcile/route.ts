import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { canReviewOperationalAttendance } from "@/lib/attendance-scope";
import { reconcileMissedAttendance } from "@/lib/attendance-reconcile";
import { managementRoles } from "@/lib/roles";

export const dynamic = "force-dynamic";

export async function POST() {
  const { session, error } = await requireRole(...managementRoles);
  if (error) return error;
  if (!canReviewOperationalAttendance(session.role)) {
    return NextResponse.json(
      { error: "Only operational managers and administrators may reconcile attendance" },
      { status: 403 },
    );
  }

  try {
    const result = await reconcileMissedAttendance(session.role);
    return NextResponse.json(result);
  } catch (cause) {
    console.error("[attendance] absence reconciliation failed", cause);
    return NextResponse.json(
      { error: "Unable to reconcile missed attendance" },
      { status: 500 },
    );
  }
}
