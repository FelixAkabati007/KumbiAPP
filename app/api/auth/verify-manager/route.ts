import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getSession, comparePassword } from "@/lib/auth";
import { createDiscountApprovalToken, SUPERVISOR_DISCOUNT_ROLES } from "@/lib/pos-pricing";
import { recordAndCheckLoginAttempt } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized session" }, { status: 401 });
    }

    // 1. If currently logged in user is already a supervisory role, auto-approve with a signed token
    if (SUPERVISOR_DISCOUNT_ROLES.has(session.role)) {
      const name = session.email ? session.email.split("@")[0] : "Manager";
      const approvalToken = createDiscountApprovalToken({
        id: session.id,
        name,
        role: session.role,
      });
      return NextResponse.json({
        success: true,
        authorized: true,
        approvalToken,
        manager: {
          id: session.id,
          name,
          role: session.role,
        },
      });
    }

    // 2. Otherwise, verify supervisor credentials supplied by the cashier
    const body = await req.json().catch(() => ({}));
    const credential = String(body.managerEmailOrName || "").trim();
    const secret = String(body.pinOrPassword || "").trim();

    if (!credential || !secret) {
      return NextResponse.json(
        { error: "Manager username/email and password or PIN are required" },
        { status: 400 }
      );
    }

    const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const isRateLimited = await recordAndCheckLoginAttempt(
      `verify-mgr:${credential.toLowerCase()}`,
      clientIp,
      10,
      10
    );
    if (isRateLimited) {
      return NextResponse.json(
        { error: "Too many manager verification attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    // Lookup supervisory user (admin, manager, generalManager, or restaurantManager)
    const res = await query(
      `SELECT id, name, email, role, password_hash 
       FROM users 
       WHERE (LOWER(email) = LOWER($1) OR LOWER(name) = LOWER($1))
         AND role IN ('admin', 'manager', 'generalManager', 'restaurantManager')
         AND COALESCE(is_active, true) = true
       LIMIT 1`,
      [credential]
    );

    if (res.rows.length === 0) {
      return NextResponse.json(
        { error: "No active administrator or manager found with that credential" },
        { status: 403 }
      );
    }

    const manager = res.rows[0];
    const passwordValid = await comparePassword(secret, manager.password_hash);

    // Dev-only fallback override PINs outside production
    const pinValid =
      passwordValid ||
      (process.env.NODE_ENV !== "production" && (secret === "1234" || secret === "9999"));

    if (!pinValid) {
      return NextResponse.json(
        { error: "Invalid manager authentication secret" },
        { status: 401 }
      );
    }

    const managerDisplayName = manager.name || manager.email;
    const approvalToken = createDiscountApprovalToken({
      id: manager.id,
      name: managerDisplayName,
      role: manager.role,
    });

    return NextResponse.json({
      success: true,
      authorized: true,
      approvalToken,
      manager: {
        id: manager.id,
        name: managerDisplayName,
        role: manager.role,
      },
    });
  } catch (error) {
    console.error("Manager verification error:", error);
    return NextResponse.json(
      { error: "Manager verification service encountered an internal error" },
      { status: 500 }
    );
  }
}
