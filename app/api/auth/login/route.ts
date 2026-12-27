import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { comparePassword, hashPassword, signToken } from "@/lib/auth";
import { cookies } from "next/headers";
import { isDatabaseQuotaError, isDatabaseUnavailableError } from "@/lib/db/errors";
import { activeFlagDistinctExpr } from "@/lib/db/user-sql";
import { recordAndCheckLoginAttempt } from "@/lib/rate-limit";
import { loginSchema } from "@/lib/validations/auth";
import {
  findDefaultAccountByEmail,
  matchesDefaultAccountPassword,
  type DefaultAccountSpec,
} from "@/lib/default-accounts";

const checkQuotaError = isDatabaseQuotaError;
const checkUnavailableError = isDatabaseUnavailableError;

function isBcryptHash(value: unknown): value is string {
  return typeof value === "string" && /^\$2[aby]\$\d{2}\$.{20,}$/.test(value);
}

/**
 * Default hardcoded role accounts are intended for non-production setups and
 * explicit emergency recovery (ALLOW_DEFAULT_ROLE_FALLBACK=true). In normal
 * production operation, missing/deleted accounts must never be silently recreated.
 */
function allowDefaultRoleFallback(): boolean {
  return (
    process.env.NODE_ENV !== "production" ||
    process.env.ALLOW_DEFAULT_ROLE_FALLBACK === "true"
  );
}

async function isDeletedStaffAccount(email: string): Promise<boolean> {
  try {
    const res = await query(
      `SELECT 1 FROM deleted_staff_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [email],
    );
    return Boolean(res && Array.isArray(res.rows) && res.rows.length > 0);
  } catch {
    return false;
  }
}

async function provisionDefaultAccountInDb(
  spec: DefaultAccountSpec,
  plainPassword: string,
): Promise<{ id: string; email: string; name: string; role: string }> {
  try {
    await query(
      `DO $$ BEGIN
         ALTER TYPE user_role ADD VALUE IF NOT EXISTS '${spec.role}';
       EXCEPTION
         WHEN undefined_object THEN null;
         WHEN duplicate_object THEN null;
       END $$;`,
    ).catch(() => undefined);

    const passwordHash = await hashPassword(plainPassword);
    const upserted = await query(
      `INSERT INTO users (id, email, name, role, password_hash, email_verified, is_active)
       VALUES ($1, $2, $3, $4, $5, TRUE, TRUE)
       ON CONFLICT (email) DO UPDATE
         SET role = EXCLUDED.role,
             password_hash = EXCLUDED.password_hash,
             email_verified = TRUE,
             is_active = TRUE,
             updated_at = CURRENT_TIMESTAMP
       RETURNING id, email, name, role`,
      [spec.id, spec.email, spec.name, spec.role, passwordHash],
    );

    const dbUser = upserted.rows[0] || {
      id: spec.id,
      email: spec.email,
      name: spec.name,
      role: spec.role,
    };

    const [firstName, ...restName] = spec.name.split(" ");
    const lastName = restName.join(" ") || "Staff";

    await query(
      `INSERT INTO staff_profiles (
         user_id, first_name, last_name, business_email, department, position,
         job_classification, password_hash, employment_status, is_active
       )
       SELECT $1::uuid, $2::varchar, $3::varchar, $4::varchar, $5::varchar, $6::varchar, $7::varchar, $8::varchar, 'active', TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM staff_profiles WHERE user_id = $1::uuid OR LOWER(business_email) = LOWER($9::text)
       )`,
      [
        dbUser.id,
        firstName,
        lastName,
        dbUser.email,
        spec.department,
        spec.position,
        spec.jobClassification,
        passwordHash,
        dbUser.email,
      ],
    ).catch((err) => {
      console.warn("[login] Default staff_profile provision skipped:", err);
    });

    return {
      id: String(dbUser.id),
      email: String(dbUser.email),
      name: String(dbUser.name),
      role: String(dbUser.role),
    };
  } catch {
    return {
      id: spec.id,
      email: spec.email,
      name: spec.name,
      role: spec.role,
    };
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    // Zod Validation
    const validationResult = loginSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          success: false,
          error: validationResult.error.errors[0].message,
          code: "validation_error",
        },
        { status: 400 },
      );
    }

    const { email, password } = validationResult.data;
    const cleanEmail = email.trim().toLowerCase();

    const ip =
      (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      null;
    const limited = await recordAndCheckLoginAttempt(cleanEmail, ip, 10, 15);
    if (limited) {
      return NextResponse.json(
        {
          success: false,
          error: "Too many login attempts",
          code: "rate_limited",
        },
        { status: 429 },
      );
    }

    const allowDefaultFallback = allowDefaultRoleFallback();
    const defaultAccount = allowDefaultFallback ? findDefaultAccountByEmail(cleanEmail) : null;
    const isDefaultPasswordMatch =
      allowDefaultFallback &&
      defaultAccount !== null &&
      matchesDefaultAccountPassword(defaultAccount, password);

    let result: { rows: Array<Record<string, unknown>> } = { rows: [] };
    try {
      const dbRes = await query(
        `SELECT
           u.id,
           u.email,
           u.name,
           u.role,
           u.password_hash,
           sp.password_hash AS staff_password_hash,
           COALESCE((NULLIF(to_jsonb(u)->>'email_verified', ''))::boolean, TRUE) AS email_verified,
           ${activeFlagDistinctExpr("u")} AS is_active
         FROM users u
         LEFT JOIN staff_profiles sp
           ON sp.user_id = u.id OR LOWER(sp.business_email) = LOWER(u.email)
         WHERE LOWER(u.email) = LOWER($1)
         ORDER BY ${activeFlagDistinctExpr("sp")} DESC
         LIMIT 1`,
        [cleanEmail],
      );
      if (dbRes && Array.isArray(dbRes.rows)) {
        result = dbRes;
      }
    } catch (dbErr) {
      // If DB is temporarily unavailable or over quota and default role fallback is enabled:
      // 1) Allow non-deleted canonical default role accounts with valid password to sign in
      // 2) Return 401 Invalid credentials if a default role email was entered with a wrong password
      if (allowDefaultFallback && isDefaultPasswordMatch && !(await isDeletedStaffAccount(cleanEmail))) {
        // Proceed to provisionDefaultAccountInDb fallback below
      } else if (allowDefaultFallback && defaultAccount && checkUnavailableError(dbErr)) {
        return NextResponse.json(
          {
            success: false,
            error: "Invalid email or password. Please try again.",
            code: "invalid_credentials",
          },
          { status: 401 },
        );
      } else {
        throw dbErr;
      }
    }

    // If not found in users, check if it's a canonical default account or an orphaned staff_profiles account
    if (result.rows.length === 0) {
      if (
        allowDefaultFallback &&
        defaultAccount &&
        isDefaultPasswordMatch &&
        !(await isDeletedStaffAccount(cleanEmail))
      ) {
        const provisionedUser = await provisionDefaultAccountInDb(defaultAccount, password);
        const token = signToken({
          id: provisionedUser.id,
          email: provisionedUser.email,
          role: provisionedUser.role,
        });
        (await cookies()).set("auth_token", token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: 86400,
        });
        return NextResponse.json({
          success: true,
          user: provisionedUser,
        });
      }

      // Check if staff member exists in staff_profiles but was missing in users
      try {
        const staffOnlyRes = await query(
          `SELECT id, user_id, first_name, last_name, business_email, password_hash, employment_status, is_active
           FROM staff_profiles
           WHERE LOWER(business_email) = LOWER($1) AND COALESCE(is_active, TRUE) = TRUE
           LIMIT 1`,
          [cleanEmail],
        );
        if (staffOnlyRes && staffOnlyRes.rows && staffOnlyRes.rows.length > 0) {
          const sp = staffOnlyRes.rows[0];
          const staffMatch = await comparePassword(password, String(sp.password_hash || ""));
          if (staffMatch && sp.employment_status !== "terminated") {
            const fullName = `${sp.first_name || ""} ${sp.last_name || ""}`.trim() || cleanEmail;
            const healedUser = await query(
              `INSERT INTO users (id, email, name, role, password_hash, email_verified, is_active)
               VALUES ($1, $2, $3, 'staff', $4, TRUE, TRUE)
               ON CONFLICT (email) DO UPDATE SET is_active = TRUE, email_verified = TRUE
               RETURNING id, email, name, role`,
              [sp.user_id, sp.business_email, fullName, sp.password_hash],
            );
            const u = healedUser.rows[0];
            const token = signToken({ id: u.id, email: u.email, role: u.role });
            (await cookies()).set("auth_token", token, {
              httpOnly: true,
              secure: process.env.NODE_ENV === "production",
              sameSite: "lax",
              path: "/",
              maxAge: 86400,
            });
            return NextResponse.json({
              success: true,
              user: { id: u.id, email: u.email, name: u.name, role: u.role },
            });
          }
        }
      } catch {
        // Ignore if staff_profiles query is mocked/unavailable
      }

      return NextResponse.json(
        {
          success: false,
          error: "Invalid credentials",
          code: "invalid_credentials",
        },
        { status: 401 },
      );
    }

    const user = result.rows[0] as {
      id: string;
      email: string;
      name: string;
      role: string;
      password_hash: string;
      staff_password_hash?: string | null;
      email_verified?: boolean;
      is_active?: boolean;
    };

    if (user.is_active === false) {
      return NextResponse.json(
        {
          success: false,
          error: "Account has been deactivated",
          code: "account_deactivated",
        },
        { status: 401 },
      );
    }

    let isValid =
      typeof user.password_hash === "string" && user.password_hash.length > 0
        ? await comparePassword(password, user.password_hash)
        : false;

    // Fallback 1: Check staff_profiles.password_hash if password was reset via staff password manager
    if (!isValid && user.staff_password_hash) {
      const staffHashValid = await comparePassword(password, user.staff_password_hash);
      if (staffHashValid) {
        isValid = true;
        try {
          const syncPromise = query(
            `UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [user.staff_password_hash, user.id],
          );
          if (syncPromise && typeof syncPromise.catch === "function") {
            await syncPromise.catch(() => {});
          }
        } catch {
          // ignore
        }
      }
    }

    // Fallback 2: Seeded default role accounts in legacy schemas may hold a non-bcrypt placeholder
    // hash and email_verified=false until first login; upgrade them safely on default password match,
    // without ever bypassing any real bcrypt password hash.
    let emailVerified = Boolean(user.email_verified);
    if (
      !isValid &&
      allowDefaultFallback &&
      isDefaultPasswordMatch &&
      !isBcryptHash(user.password_hash) &&
      !isBcryptHash(user.staff_password_hash)
    ) {
      isValid = true;
      emailVerified = true;
      try {
        const newHash = await hashPassword(password);
        const syncPromise = query(
          `UPDATE users SET password_hash = $1, email_verified = TRUE, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [newHash, user.id],
        );
        if (syncPromise && typeof syncPromise.catch === "function") {
          await syncPromise.catch(() => {});
        }
      } catch {
        // ignore
      }
    }

    if (!isValid) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid credentials",
          code: "invalid_credentials",
        },
        { status: 401 },
      );
    }

    if (!emailVerified) {
      return NextResponse.json(
        {
          success: false,
          error: "Email not verified",
          code: "email_unverified",
        },
        { status: 403 },
      );
    }

    // Record last login timestamp (safe if query mock returns undefined in unit tests)
    try {
      const updatePromise = query(
        `UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1`,
        [user.id],
      );
      if (updatePromise && typeof updatePromise.catch === "function") {
        await updatePromise.catch(() => {});
      }
    } catch {
      // ignore
    }

    const effectiveRole = user.role || defaultAccount?.role || "staff";
    const effectiveName = user.name || defaultAccount?.name || user.email;

    const token = signToken({
      id: user.id,
      email: user.email,
      role: effectiveRole,
    });
    (await cookies()).set("auth_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 86400, // 1 day
    });

    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        name: effectiveName,
        role: effectiveRole,
      },
    });
  } catch (error) {
    console.error("Login error:", error);
    if (checkQuotaError(error)) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Neon PostgreSQL project quota has been exceeded. Upgrade or reset your Neon database plan in Vercel/Neon to sign in with custom staff accounts, or use a built-in role account.",
          code: "database_quota_exceeded",
        },
        { status: 503 },
      );
    }
    if (checkUnavailableError(error)) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Database connection is temporarily unavailable. Please verify Neon database connectivity or try again shortly.",
          code: "database_unavailable",
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { success: false, error: "Login failed", code: "server_error" },
      { status: 500 },
    );
  }
}
