import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { comparePassword, signToken } from "@/lib/auth";
import { recordAndCheckLoginAttempt } from "@/lib/rate-limit";
import { createSession } from "@/lib/session-manager";
import { createAuditLog } from "@/lib/audit-logger";

// POST - Staff login with device fingerprint
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const email = String(body.email ?? "");
    const password = String(body.password ?? "");
    const deviceFingerprint = String(body.deviceFingerprint ?? "");
    const userAgent = body.userAgent ? String(body.userAgent) : "unknown";

    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required" },
        { status: 400 }
      );
    }

    if (!deviceFingerprint) {
      return NextResponse.json(
        { error: "Device fingerprint is required" },
        { status: 400 }
      );
    }

    const ipAddress =
      (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
      request.headers.get("x-real-ip") ||
      "unknown";

    const limited = await recordAndCheckLoginAttempt(
      email.trim().toLowerCase(),
      ipAddress === "unknown" ? null : ipAddress,
      10,
      15,
    );
    if (limited) {
      return NextResponse.json(
        { error: "Too many login attempts. Please wait and try again." },
        { status: 429 },
      );
    }

    // Deleted staff accounts are permanently blocked, even if someone recreates
    // the same email address or staff profile later.
    const deletedAccountResult = await query(
      `SELECT email FROM deleted_staff_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [email]
    );

    if (deletedAccountResult.rows.length > 0) {
      await createAuditLog({
        actionType: "login",
        actorId: "deleted-account",
        actorName: email,
        actorRole: "unknown",
        status: "failed",
        errorMessage: "Deleted staff account is permanently blocked",
        ipAddress,
        deviceFingerprint,
      }).catch(console.error);

      return NextResponse.json(
        { error: "Invalid credentials" },
        { status: 401 }
      );
    }

    // Find staff by business email
    const staffResult = await query(
      `SELECT sp.id, sp.user_id, sp.password_hash, sp.employment_status,
              sp.first_name, sp.last_name, u.role
       FROM staff_profiles sp
       JOIN users u ON sp.user_id = u.id
       WHERE sp.business_email = $1 AND sp.is_active = true`,
      [email]
    );

    if (staffResult.rows.length === 0) {
      // Log failed login attempt
      await createAuditLog({
        actionType: "login",
        actorId: "unknown",
        actorName: email,
        actorRole: "unknown",
        status: "failed",
        errorMessage: "Staff member not found",
        ipAddress,
        deviceFingerprint,
      }).catch(console.error);

      return NextResponse.json(
        { error: "Invalid credentials" },
        { status: 401 }
      );
    }

    const staff = staffResult.rows[0];

    // Check employment status
    if (staff.employment_status !== "active") {
      await createAuditLog({
        actionType: "login",
        actorId: staff.id,
        actorName: email,
        actorRole: staff.role,
        status: "failed",
        errorMessage: `Account is ${staff.employment_status}`,
        ipAddress,
        deviceFingerprint,
      }).catch(console.error);

      return NextResponse.json(
        { error: "Your account is not active" },
        { status: 403 }
      );
    }

    // Verify password
    const passwordMatch = await comparePassword(
      password,
      staff.password_hash
    );

    if (!passwordMatch) {
      await createAuditLog({
        actionType: "login",
        actorId: staff.id,
        actorName: email,
        actorRole: staff.role,
        status: "failed",
        errorMessage: "Invalid password",
        ipAddress,
        deviceFingerprint,
      }).catch(console.error);

      return NextResponse.json(
        { error: "Invalid credentials" },
        { status: 401 }
      );
    }

    // Check for concurrent logins on this device
    try {
      const { sessionToken } = await createSession(
        staff.id,
        deviceFingerprint,
        ipAddress,
        userAgent || "unknown"
      );

      // Create JWT token
      const jwtToken = signToken({
        id: staff.user_id,
        email: email,
        role: staff.role,
      });

      // Log successful login
      await createAuditLog({
        actionType: "login",
        actorId: staff.id,
        actorName: email,
        actorRole: staff.role,
        status: "completed",
        changeDetails: {
          sessionToken: sessionToken.substring(0, 16) + "...",
        },
        ipAddress,
        deviceFingerprint,
      }).catch(console.error);

      const response = NextResponse.json(
        {
          message: "Login successful",
          user: {
            id: staff.user_id,
            email,
            name: `${staff.first_name} ${staff.last_name}`,
            role: staff.role,
          },
          token: jwtToken,
          sessionToken,
        },
        { status: 200 }
      );

      // Set HTTP-only cookie for the JWT token
      response.cookies.set("auth_token", jwtToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 24 * 60 * 60, // 1 day
      });

      // Set session token cookie
      response.cookies.set("session_token", sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 24 * 60 * 60, // 1 day
      });

      return response;
    } catch (sessionError: unknown) {
      if (
        sessionError instanceof Error &&
        sessionError.message.includes("already logged in")
      ) {
        return NextResponse.json(
          {
            error: "Another user is logged in on this device",
            code: "CONCURRENT_LOGIN_BLOCKED",
          },
          { status: 409 }
        );
      }
      throw sessionError;
    }
  } catch (error) {
    console.error("Error during staff login:", error);
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error ?? "").toLowerCase();
    if (msg.includes("exceeded the quota") || msg.includes("compute time limit")) {
      return NextResponse.json(
        {
          error:
            "Neon PostgreSQL project quota has been exceeded. Please upgrade or reset your Neon database plan in Vercel/Neon.",
          code: "database_quota_exceeded",
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Login failed. Please try again." },
      { status: 500 }
    );
  }
}
