import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { comparePassword, getSession, hashPassword } from "@/lib/auth";
import { validateSession } from "@/lib/session-manager";
import { cookies } from "next/headers";
import { z } from "zod";

const schema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).regex(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/),
});

export async function POST(request: NextRequest) {
  try {
    const jwtSession = await getSession();
    const sessionToken = !jwtSession ? request.cookies.get("session_token")?.value : undefined;
    const legacySession = sessionToken ? await validateSession(sessionToken) : null;

    if (!jwtSession && !legacySession) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Use a password with at least 8 characters, including uppercase, lowercase, and a number" },
        { status: 400 },
      );
    }

    const result = jwtSession
      ? await query<{ id: string; password_hash: string }>(
          `SELECT id, password_hash FROM users WHERE id = $1 AND COALESCE(is_active, true) = true LIMIT 1`,
          [jwtSession.id],
        )
      : await query<{ id: string; password_hash: string }>(
          `SELECT u.id, u.password_hash FROM users u JOIN staff_profiles sp ON sp.user_id = u.id WHERE sp.id = $1 AND sp.employment_status = 'active' LIMIT 1`,
          [legacySession!.staffId],
        );

    if (!result.rows[0] || !(await comparePassword(parsed.data.currentPassword, result.rows[0].password_hash))) {
      return NextResponse.json({ error: "Current password is incorrect" }, { status: 400 });
    }

    const passwordHash = await hashPassword(parsed.data.newPassword);
    await query("UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2", [
      passwordHash,
      result.rows[0].id,
    ]);
    await query("UPDATE staff_profiles SET password_hash = $1, updated_at = NOW() WHERE user_id = $2", [
      passwordHash,
      result.rows[0].id,
    ]).catch(() => undefined);

    return NextResponse.json({ success: true, message: "Password updated successfully" });
  } catch (error) {
    console.error("[v0] Password change failed:", error);
    return NextResponse.json({ error: "Unable to update password right now" }, { status: 500 });
  }
}
