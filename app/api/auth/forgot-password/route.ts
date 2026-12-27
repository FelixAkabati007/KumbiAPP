import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getDatabaseUnavailablePayload } from "@/lib/db/errors";
import { buildPasswordResetEmail, isEmailDeliveryConfigured, sendEmail } from "@/lib/email";
import { recordAndCheckLoginAttempt } from "@/lib/rate-limit";
import crypto from "crypto";
import env from "@/lib/env";

export async function POST(req: Request) {
  try {
    const { email } = await req.json();

    if (!email) {
      return NextResponse.json(
        { success: false, error: "Email is required" },
        { status: 400 }
      );
    }

    if (!isEmailDeliveryConfigured()) {
      return NextResponse.json(
        { success: false, error: "Password reset email delivery is not configured" },
        { status: 503 },
      );
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const ip =
      (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      null;
    const limited = await recordAndCheckLoginAttempt(cleanEmail, ip, 60, 8, {
      rethrowUnavailable: true,
    });
    if (limited) {
      return NextResponse.json(
        {
          success: false,
          error: "Too many password reset requests. Please try again later.",
          code: "rate_limited",
        },
        { status: 429 },
      );
    }

    // Check if user exists
    const userRes = await query(
      `SELECT u.id, sp.id AS staff_id
       FROM users u
       LEFT JOIN staff_profiles sp ON sp.user_id = u.id
       WHERE LOWER(u.email) = LOWER($1)
       LIMIT 1`,
      [email.trim()]
    );
    if (userRes.rows.length === 0) {
      // Don't reveal user existence
      return NextResponse.json({
        success: true,
        message: "If an account exists, a password reset link has been sent.",
      });
    }

    // Generate token
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");
    const expiresMinutes = 60;

    // Store token
    await query(
      `INSERT INTO password_reset_tokens (email, staff_id, token_hash, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '${expiresMinutes} minutes')`,
      [email.trim().toLowerCase(), userRes.rows[0].staff_id ?? null, tokenHash]
    );

    // Send email
    const appUrl = env.APP_URL || "http://localhost:3000";
    const link = `${appUrl}/reset-password?token=${encodeURIComponent(
      rawToken
    )}&email=${encodeURIComponent(email)}`;
    
    const { subject, text, html } = buildPasswordResetEmail(link);
    const delivery = await sendEmail({ to: email, subject, text, html });
    if (!delivery.success) {
      await query("DELETE FROM password_reset_tokens WHERE token_hash = $1", [
        tokenHash,
      ]);
      return NextResponse.json(
        { success: false, error: "Password reset email delivery is not configured" },
        { status: 503 },
      );
    }

    return NextResponse.json({
      success: true,
      message: "If an account exists, a password reset link has been sent.",
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    const dbUnavailable = getDatabaseUnavailablePayload(error);
    if (dbUnavailable) {
      return NextResponse.json(
        { success: false, error: dbUnavailable.error, code: dbUnavailable.code },
        { status: dbUnavailable.status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Something went wrong", code: "server_error" },
      { status: 500 }
    );
  }
}
