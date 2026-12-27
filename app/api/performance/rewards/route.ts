import { NextResponse } from "next/server";
import { z } from "zod";
import { query, transaction } from "@/lib/db";
import { requireSession } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { publishRealtime } from "@/lib/realtime";
import { managementRoles } from "@/lib/roles";
import {
  buildNormalizedDepartmentSql,
  claimStaffReward,
  decideStaffRewardClaim,
  ensurePerformanceSchema,
  getStaffPointsBalance,
  resolveStaffAndUserIds,
  RewardClaimError,
  type PerformanceQueryExecutor,
} from "@/lib/performance-service";
import { getManagerTargetDepartment } from "@/lib/performance-utils";

export const dynamic = "force-dynamic";

const REVIEW_ROLES = new Set([
  "admin",
  "manager",
  "finance",
  "restaurantManager",
  "hotelManager",
  "operationsManager",
]);

const claimSchema = z.object({
  mode: z.literal("claim"),
  rewardId: z.string().uuid("Select a valid reward from the catalog"),
  staffId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(400).optional().nullable(),
});

const decideSchema = z.object({
  mode: z.literal("decide"),
  claimId: z.string().uuid("Invalid reward claim ID"),
  action: z.enum(["approve", "fulfill", "reject", "cancel"]),
  reason: z.string().trim().max(400).optional().nullable(),
});

const catalogSaveSchema = z.object({
  mode: z.literal("catalog_save"),
  id: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(2).max(150),
  description: z.string().trim().max(500).optional().default(""),
  rewardType: z.enum(["cash_bonus", "meal_voucher", "day_off", "recognition_perk"]),
  pointsCost: z.coerce.number().positive().max(10000),
  monetaryValueGhs: z.coerce.number().min(0).max(100000).default(0),
});

const catalogToggleSchema = z.object({
  mode: z.literal("catalog_toggle"),
  id: z.string().uuid(),
  isActive: z.boolean(),
});

export async function GET(request: Request) {
  const { session, error } = await requireSession();
  if (error) return error;

  try {
    await ensurePerformanceSchema();
    const url = new URL(request.url);
    const requestedScope = url.searchParams.get("scope");
    const isManagerial = managementRoles.includes(session.role);
    const canManageCatalog = session.role === "admin" || session.role === "manager";
    const personalOnly = !isManagerial || requestedScope === "me";

    const [catalogRes, balance, selfIds] = await Promise.all([
      query(
        `SELECT id::text, title, description, reward_type, points_cost, monetary_value_ghs, is_active, created_at
         FROM reward_catalog
         ${canManageCatalog ? "" : "WHERE is_active = true"}
         ORDER BY is_active DESC, points_cost ASC, title ASC`,
      ),
      getStaffPointsBalance(session.id),
      resolveStaffAndUserIds(session.id),
    ]);

    const deptExpr = buildNormalizedDepartmentSql("sp", "u");

    let claimsRes: { rows: Array<Record<string, unknown>> };
    if (personalOnly) {
      const candidateIds = Array.from(
        new Set(
          [session.id, selfIds?.staffId, selfIds?.userId].filter((v): v is string => Boolean(v)),
        ),
      );
      claimsRes = await query(
        `SELECT src.id::text, src.staff_id::text, src.user_id::text, src.reward_id::text,
                src.reward_title, src.reward_type, src.points_cost, src.monetary_value_ghs,
                src.status, src.payroll_record_id::text, src.notes, src.rejection_reason,
                src.requested_by::text, src.created_at, src.approved_at, src.fulfilled_at,
                COALESCE(
                  NULLIF(TRIM(CONCAT_WS(' ', sp.first_name, sp.last_name)), ''),
                  NULLIF(TRIM(u.name), ''),
                  u.email,
                  'Staff Member'
                ) AS staff_name,
                ${deptExpr} AS department
         FROM staff_reward_claims src
         LEFT JOIN staff_profiles sp ON sp.id = src.staff_id OR sp.user_id = src.staff_id
         LEFT JOIN users u ON u.id = COALESCE(sp.user_id, src.user_id, src.staff_id)
         WHERE src.staff_id::text = ANY($1::text[]) OR src.user_id::text = ANY($1::text[])
         ORDER BY src.created_at DESC
         LIMIT 50`,
        [candidateIds],
      );
    } else {
      const scope = getManagerTargetDepartment(session.role);
      const scopeClause = scope ? "WHERE resolved_department = $1" : "";
      const params = scope ? [scope] : [];
      claimsRes = await query(
        `WITH scoped_claims AS (
           SELECT src.id::text, src.staff_id::text, src.user_id::text, src.reward_id::text,
                  src.reward_title, src.reward_type, src.points_cost, src.monetary_value_ghs,
                  src.status, src.payroll_record_id::text, src.notes, src.rejection_reason,
                  src.requested_by::text, src.created_at, src.approved_at, src.fulfilled_at,
                  COALESCE(
                    NULLIF(TRIM(CONCAT_WS(' ', sp.first_name, sp.last_name)), ''),
                    NULLIF(TRIM(u.name), ''),
                    u.email,
                    'Staff Member'
                  ) AS staff_name,
                  ${deptExpr} AS resolved_department
           FROM staff_reward_claims src
           LEFT JOIN staff_profiles sp ON sp.id = src.staff_id OR sp.user_id = src.staff_id
           LEFT JOIN users u ON u.id = COALESCE(sp.user_id, src.user_id, src.staff_id)
         )
         SELECT id, staff_id, user_id, reward_id, reward_title, reward_type, points_cost,
                monetary_value_ghs, status, payroll_record_id, notes, rejection_reason,
                requested_by, created_at, approved_at, fulfilled_at, staff_name,
                resolved_department AS department
         FROM scoped_claims
         ${scopeClause}
         ORDER BY
           CASE status
             WHEN 'pending_manager' THEN 0
             WHEN 'approved_for_payroll' THEN 1
             ELSE 2
           END,
           created_at DESC
         LIMIT 100`,
        params,
      );
    }

    const pendingCount = claimsRes.rows.filter((r) => r.status === "pending_manager").length;
    const approvedPayrollCount = claimsRes.rows.filter((r) => r.status === "approved_for_payroll").length;

    return NextResponse.json(
      {
        catalog: catalogRes.rows,
        balance: balance ?? {
          staffId: session.id,
          userId: session.id,
          department: "Operations",
          staffName: session.name ?? session.email,
          availablePoints: 0,
          netOperationalPoints: 0,
          redeemedPoints: 0,
        },
        claims: claimsRes.rows,
        summary: {
          pendingCount,
          approvedPayrollCount,
        },
        canManageCatalog,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (cause) {
    console.error("[performance/rewards GET] Failed:", cause);
    return NextResponse.json({ error: "Unable to load staff rewards" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { session, error } = await requireSession();
  if (error) return error;

  try {
    await ensurePerformanceSchema();
    const body = await request.json().catch(() => null);
    const mode = body?.mode;

    if (mode === "claim") {
      const parsed = claimSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid reward claim details" },
          { status: 400 },
        );
      }
      const data = parsed.data;
      const targetId = data.staffId || session.id;

      // Only managers/admin may submit a claim on behalf of another staff member
      if (data.staffId && data.staffId !== session.id) {
        const target = await resolveStaffAndUserIds(data.staffId);
        const isSelfByProfile = target?.userId === session.id;
        if (!isSelfByProfile) {
          if (!managementRoles.includes(session.role)) {
            return NextResponse.json(
              { error: "You can only claim rewards from your own points balance." },
              { status: 403 },
            );
          }
          const managerScope = getManagerTargetDepartment(session.role);
          if (managerScope && target && target.department !== managerScope) {
            return NextResponse.json(
              { error: `You can only claim rewards for staff in the ${managerScope} department.` },
              { status: 403 },
            );
          }
        }
      }

      const claim = await transaction(async (client) => {
        const exec: PerformanceQueryExecutor = async <R = Record<string, unknown>>(
          text: string,
          params?: unknown[],
        ) => {
          const res = await client.query(text, params as unknown[]);
          return { rows: res.rows as unknown as R[], rowCount: res.rowCount };
        };
        return claimStaffReward(
          {
            staffOrUserId: targetId,
            rewardId: data.rewardId,
            requestedBy: session.id,
            notes: data.notes,
          },
          exec,
        );
      });

      await logAudit({
        performedBy: session.id,
        action: "CLAIM_STAFF_REWARD",
        entityType: "staff_reward_claim",
        entityId: String(claim.id ?? ""),
        details: {
          staffId: claim.staff_id,
          rewardTitle: claim.reward_title,
          pointsCost: Number(claim.points_cost ?? 0),
          monetaryValueGhs: Number(claim.monetary_value_ghs ?? 0),
        },
      });
      await publishRealtime("performance.updated", String(claim.id ?? "reward")).catch(() => undefined);
      return NextResponse.json({ claim }, { status: 201 });
    }

    if (mode === "decide") {
      const parsed = decideSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid reward review action" },
          { status: 400 },
        );
      }
      const data = parsed.data;

      if (data.action !== "cancel" && !REVIEW_ROLES.has(session.role)) {
        return NextResponse.json(
          { error: "Only management or finance may approve, fulfill, or reject reward claims." },
          { status: 403 },
        );
      }
      if (data.action === "fulfill" && session.role === "finance") {
        return NextResponse.json(
          { error: "Finance approves monetary payroll bonuses; operational managers fulfill non-cash perks." },
          { status: 403 },
        );
      }

      const actorDeptScope = getManagerTargetDepartment(session.role);
      const updated = await transaction(async (client) => {
        const exec: PerformanceQueryExecutor = async <R = Record<string, unknown>>(
          text: string,
          params?: unknown[],
        ) => {
          const res = await client.query(text, params as unknown[]);
          return { rows: res.rows as unknown as R[], rowCount: res.rowCount };
        };
        return decideStaffRewardClaim(
          {
            claimId: data.claimId,
            action: data.action,
            actorId: session.id,
            actorRole: session.role,
            actorDepartmentScope: actorDeptScope,
            reason: data.reason,
          },
          exec,
        );
      });

      await logAudit({
        performedBy: session.id,
        action: `REWARD_CLAIM_${data.action.toUpperCase()}`,
        entityType: "staff_reward_claim",
        entityId: String(updated.id ?? data.claimId),
        details: {
          status: updated.status,
          reason: data.reason ?? null,
        },
      });
      await publishRealtime("performance.updated", String(updated.id ?? data.claimId)).catch(() => undefined);
      return NextResponse.json({ claim: updated });
    }

    if (mode === "catalog_save") {
      if (session.role !== "admin" && session.role !== "manager") {
        return NextResponse.json(
          { error: "Only Administrators or General Managers may modify the reward catalog." },
          { status: 403 },
        );
      }
      const parsed = catalogSaveSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid reward catalog entry" },
          { status: 400 },
        );
      }
      const data = parsed.data;
      const monetary = data.rewardType === "day_off" ? 0 : data.monetaryValueGhs;

      const row = data.id
        ? await query(
            `UPDATE reward_catalog
             SET title = $2, description = $3, reward_type = $4, points_cost = $5::numeric,
                 monetary_value_ghs = $6::numeric, updated_at = CURRENT_TIMESTAMP
             WHERE id = $1::uuid
             RETURNING *`,
            [data.id, data.title, data.description, data.rewardType, data.pointsCost, monetary],
          )
        : await query(
            `INSERT INTO reward_catalog (title, description, reward_type, points_cost, monetary_value_ghs, is_active, created_by)
             VALUES ($1, $2, $3, $4::numeric, $5::numeric, true, $6::uuid)
             RETURNING *`,
            [data.title, data.description, data.rewardType, data.pointsCost, monetary, session.id],
          );

      if (!row.rows[0]) {
        return NextResponse.json({ error: "Reward catalog item not found" }, { status: 404 });
      }
      await logAudit({
        performedBy: session.id,
        action: data.id ? "UPDATE_REWARD_CATALOG" : "CREATE_REWARD_CATALOG",
        entityType: "reward_catalog",
        entityId: String(row.rows[0].id ?? ""),
        details: { title: data.title, pointsCost: data.pointsCost, monetaryValueGhs: monetary },
      });
      await publishRealtime("performance.updated", "catalog").catch(() => undefined);
      return NextResponse.json({ item: row.rows[0] }, { status: data.id ? 200 : 201 });
    }

    if (mode === "catalog_toggle") {
      if (session.role !== "admin" && session.role !== "manager") {
        return NextResponse.json(
          { error: "Only Administrators or General Managers may toggle rewards." },
          { status: 403 },
        );
      }
      const parsed = catalogToggleSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid toggle request" }, { status: 400 });
      }
      const upd = await query(
        `UPDATE reward_catalog SET is_active = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1::uuid RETURNING *`,
        [parsed.data.id, parsed.data.isActive],
      );
      if (!upd.rows[0]) {
        return NextResponse.json({ error: "Reward item not found" }, { status: 404 });
      }
      await publishRealtime("performance.updated", "catalog").catch(() => undefined);
      return NextResponse.json({ item: upd.rows[0] });
    }

    return NextResponse.json({ error: "Unsupported rewards action" }, { status: 400 });
  } catch (cause) {
    if (cause instanceof RewardClaimError) {
      return NextResponse.json({ error: cause.message }, { status: cause.status });
    }
    console.error("[performance/rewards POST] Failed:", cause);
    return NextResponse.json({ error: "Unable to process reward request" }, { status: 500 });
  }
}
