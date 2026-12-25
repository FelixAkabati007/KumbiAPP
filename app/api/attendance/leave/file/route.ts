import { getBlob } from "@/lib/blob-storage";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { query } from "@/lib/db";
import { managementRoles, type UserRole } from "@/lib/roles";
import {
  canReviewOperationalAttendance,
  isAttendanceSubjectVisibleToManager,
} from "@/lib/attendance-scope";

function isManager(role?: string): boolean {
  return Boolean(role && managementRoles.includes(role as UserRole));
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const pathname = request.nextUrl.searchParams.get("pathname");
  if (!pathname) return NextResponse.json({ error: "Missing file" }, { status: 400 });
  const ownerRes = await query<{
    staff_id: string;
    staff_role: string | null;
    department: string | null;
    job_classification: string | null;
  }>(
    `SELECT lr.staff_id::text AS staff_id, u.role::text AS staff_role, sp.department, sp.job_classification
     FROM leave_requests lr
     LEFT JOIN staff_profiles sp ON sp.user_id::text = lr.staff_id::text
     LEFT JOIN users u ON u.id::text = lr.staff_id::text
     WHERE lr.medical_report_path = $1
     LIMIT 1`,
    [pathname],
  );
  const owner = ownerRes.rows[0];
  if (!owner) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const isOwner = owner.staff_id === session.id;
  const isAllowedManager =
    isManager(session.role) &&
    canReviewOperationalAttendance(session.role) &&
    isAttendanceSubjectVisibleToManager(session.role, owner);
  if (!isOwner && !isAllowedManager) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const result = await getBlob(pathname, { access: "private" });
  if (!result) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (result.statusCode === 304) return new NextResponse(null, { status: 304, headers: { ETag: result.etag } });
  const body: BodyInit = result.stream
    ? (result.stream as ReadableStream<Uint8Array>)
    : result.data
    ? new Uint8Array(result.data)
    : "";
  return new NextResponse(body, {
    headers: {
      "Content-Type": result.contentType || "application/octet-stream",
      "Cache-Control": "private, no-cache",
      ETag: result.etag,
    },
  });
}
