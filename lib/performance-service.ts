import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { publishRealtime } from "@/lib/realtime";
import {
  normalizeStaffDepartment,
  type CanonicalPerformanceDepartment,
} from "@/lib/performance-utils";

export type PerformanceQueryExecutor = <R = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => Promise<{ rows: R[]; rowCount?: number | null }>;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTO_SYNC_THROTTLE_MS = 60_000;

let performanceSchemaEnsured = false;
let lastAutoSyncAt = 0;

/**
 * Shared canonical SQL expression normalizing free-text staff_profiles.department
 * and role defaults into 'Hotel' | 'Restaurant' | 'Operations' for consistent
 * manager scoping across /api/performance and /api/performance/rewards.
 */
export function buildNormalizedDepartmentSql(spAlias = "sp", uAlias = "u"): string {
  return `
    CASE
      WHEN LOWER(COALESCE(NULLIF(to_jsonb(${spAlias})->>'department', ''), '')) IN (
        'hotel', 'housekeeping', 'front desk', 'frontdesk', 'reception', 'rooms', 'laundry', 'hospitality'
      ) THEN 'Hotel'
      WHEN LOWER(COALESCE(NULLIF(to_jsonb(${spAlias})->>'department', ''), '')) IN (
        'restaurant', 'kitchen', 'bar', 'pos', 'dining', 'waiter', 'waitress', 'events', 'food & beverage', 'f&b'
      ) THEN 'Restaurant'
      WHEN LOWER(COALESCE(NULLIF(to_jsonb(${spAlias})->>'department', ''), '')) IN (
        'operations', 'maintenance', 'technical operations', 'security', 'finance', 'accounts', 'accounts/finance', 'labour', 'administration', 'general'
      ) THEN 'Operations'
      WHEN LOWER(COALESCE(NULLIF(to_jsonb(${spAlias})->>'manager_scope', ''), '')) = 'hotel' THEN 'Hotel'
      WHEN LOWER(COALESCE(NULLIF(to_jsonb(${spAlias})->>'manager_scope', ''), '')) IN ('restaurant', 'events', 'restaurant_events') THEN 'Restaurant'
      WHEN COALESCE(${uAlias}.role::text, '') IN ('frontDesk', 'housekeeping', 'hotelManager') THEN 'Hotel'
      WHEN COALESCE(${uAlias}.role::text, '') IN ('restaurantFrontDesk', 'waiterWaitress', 'kitchen', 'restaurantManager', 'staff') THEN 'Restaurant'
      ELSE 'Operations'
    END
  `;
}

export async function ensurePerformanceSchema(
  executor: PerformanceQueryExecutor = query as unknown as PerformanceQueryExecutor,
): Promise<void> {
  const isDefault = executor === (query as unknown as PerformanceQueryExecutor);
  if (performanceSchemaEnsured && isDefault) return;

  if (isDefault) {
    const existing = await executor<{ ready: boolean }>(
      `SELECT (
         to_regclass('public.performance_events') IS NOT NULL AND
         to_regclass('public.reward_catalog') IS NOT NULL AND
         to_regclass('public.staff_reward_claims') IS NOT NULL
       ) AS ready`,
    ).catch(() => ({ rows: [{ ready: false }] }));
    if (existing.rows[0]?.ready) {
      performanceSchemaEnsured = true;
      return;
    }
  }

  const statements = [
    `CREATE TABLE IF NOT EXISTS performance_events (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       staff_id UUID NOT NULL,
       user_id UUID,
       source_type VARCHAR(100) NOT NULL,
       source_id VARCHAR(255),
       points NUMERIC(10, 2) NOT NULL DEFAULT 1,
       completed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
       verification_status VARCHAR(50) NOT NULL DEFAULT 'verified',
       verified_by UUID,
       metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
       created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`,
    `ALTER TABLE performance_events ADD COLUMN IF NOT EXISTS user_id UUID`,
    `ALTER TABLE performance_events ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP`,
    `ALTER TABLE performance_events ADD COLUMN IF NOT EXISTS verification_status VARCHAR(50) DEFAULT 'verified'`,
    `ALTER TABLE performance_events ADD COLUMN IF NOT EXISTS verified_by UUID`,
    `ALTER TABLE performance_events ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb`,
    `ALTER TABLE performance_events ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP`,
    `ALTER TABLE performance_events ALTER COLUMN points TYPE NUMERIC(10, 2) USING points::numeric`,
    `ALTER TABLE performance_events DROP CONSTRAINT IF EXISTS performance_events_staff_id_fkey`,
    `ALTER TABLE performance_events DROP CONSTRAINT IF EXISTS performance_events_verified_by_fkey`,
    `UPDATE performance_events
     SET completed_at = COALESCE(completed_at, created_at, CURRENT_TIMESTAMP),
         verification_status = COALESCE(verification_status, 'verified')
     WHERE completed_at IS NULL OR verification_status IS NULL`,
    `CREATE INDEX IF NOT EXISTS idx_performance_events_source ON performance_events(source_type, source_id)`,
    `CREATE INDEX IF NOT EXISTS idx_performance_events_staff ON performance_events(staff_id, completed_at DESC)`,
    `CREATE TABLE IF NOT EXISTS reward_catalog (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       title VARCHAR(150) NOT NULL,
       description TEXT NOT NULL DEFAULT '',
       reward_type VARCHAR(50) NOT NULL DEFAULT 'cash_bonus',
       points_cost NUMERIC(10, 2) NOT NULL CHECK (points_cost > 0),
       monetary_value_ghs NUMERIC(12, 2) NOT NULL DEFAULT 0,
       is_active BOOLEAN NOT NULL DEFAULT true,
       created_by UUID,
       created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`,
    `CREATE TABLE IF NOT EXISTS staff_reward_claims (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       staff_id UUID NOT NULL,
       user_id UUID,
       reward_id UUID,
       reward_title VARCHAR(150) NOT NULL,
       reward_type VARCHAR(50) NOT NULL DEFAULT 'cash_bonus',
       points_cost NUMERIC(10, 2) NOT NULL,
       monetary_value_ghs NUMERIC(12, 2) NOT NULL DEFAULT 0,
       status VARCHAR(50) NOT NULL DEFAULT 'pending_manager',
       payroll_record_id UUID,
       performance_event_id UUID,
       notes TEXT,
       requested_by UUID,
       approved_by UUID,
       approved_at TIMESTAMPTZ,
       rejected_by UUID,
       rejection_reason TEXT,
       fulfilled_by UUID,
       fulfilled_at TIMESTAMPTZ,
       created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
     )`,
    `CREATE INDEX IF NOT EXISTS idx_staff_reward_claims_staff ON staff_reward_claims(staff_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_staff_reward_claims_status ON staff_reward_claims(status, created_at DESC)`,
    `INSERT INTO reward_catalog (title, description, reward_type, points_cost, monetary_value_ghs, is_active)
     SELECT v.title, v.description, v.reward_type, v.points_cost, v.monetary_value_ghs, true
     FROM (
       VALUES
         ('Staff Meal Voucher', 'Redeemable for one complimentary staff meal from the kitchen.', 'meal_voucher', 25::numeric, 30::numeric),
         ('Service Excellence Cash Bonus', 'Added to the next approved payroll disbursement cycle.', 'cash_bonus', 50::numeric, 50::numeric),
         ('Top Performer Cash Bonus', 'Recognition cash incentive disbursed through Finance payroll.', 'cash_bonus', 100::numeric, 120::numeric),
         ('Paid Rest Day Pass', 'One scheduled paid recovery day subject to roster coverage.', 'day_off', 150::numeric, 0::numeric)
     ) AS v(title, description, reward_type, points_cost, monetary_value_ghs)
     WHERE NOT EXISTS (SELECT 1 FROM reward_catalog LIMIT 1)`,
  ];

  for (const stmt of statements) {
    await Promise.resolve(executor(stmt)).catch(() => undefined);
  }

  if (isDefault) {
    performanceSchemaEnsured = true;
  }
}

export async function resolveStaffAndUserIds(
  staffOrUserId: string,
  executor: PerformanceQueryExecutor = query as unknown as PerformanceQueryExecutor,
): Promise<{
  staffId: string;
  userId: string | null;
  role: string | null;
  department: CanonicalPerformanceDepartment;
  staffName: string | null;
  hasStaffRecord: boolean;
} | null> {
  const clean = String(staffOrUserId ?? "").trim();
  if (!UUID_REGEX.test(clean)) return null;

  const lookup = await executor<{
    staff_id: string | null;
    user_id: string | null;
    role: string | null;
    raw_department: string | null;
    manager_scope: string | null;
    staff_name: string | null;
  }>(
    `SELECT sp.id::text AS staff_id,
            COALESCE(sp.user_id, u.id)::text AS user_id,
            u.role::text AS role,
            NULLIF(to_jsonb(sp)->>'department', '') AS raw_department,
            NULLIF(to_jsonb(sp)->>'manager_scope', '') AS manager_scope,
            COALESCE(
              NULLIF(TRIM(CONCAT_WS(' ', sp.first_name, sp.last_name)), ''),
              NULLIF(TRIM(u.name), ''),
              u.email
            ) AS staff_name
     FROM users u
     FULL OUTER JOIN staff_profiles sp ON sp.user_id = u.id
     WHERE sp.id::text = $1::text OR sp.user_id::text = $1::text OR u.id::text = $1::text
     ORDER BY CASE WHEN sp.id::text = $1::text THEN 0 WHEN sp.user_id::text = $1::text THEN 1 ELSE 2 END
     LIMIT 1`,
    [clean],
  ).catch(() => ({
    rows: [] as Array<{
      staff_id: string | null;
      user_id: string | null;
      role: string | null;
      raw_department: string | null;
      manager_scope: string | null;
      staff_name: string | null;
    }>,
  }));

  const row = lookup.rows[0];
  return {
    staffId: row?.staff_id || clean,
    userId: row?.user_id || (UUID_REGEX.test(clean) ? clean : null),
    role: row?.role ?? null,
    department: normalizeStaffDepartment(row?.raw_department, row?.manager_scope, row?.role),
    staffName: row?.staff_name ?? null,
    hasStaffRecord: Boolean(row),
  };
}

export async function recordWorkforcePerformanceEvent(
  input: {
    staffOrUserId: string;
    sourceType: string;
    sourceId: string;
    points: number;
    completedAt?: string | Date;
    verifiedBy?: string | null;
    category: string;
    reason: string;
    extraMetadata?: Record<string, unknown>;
  },
  executor: PerformanceQueryExecutor = query as unknown as PerformanceQueryExecutor,
): Promise<boolean> {
  if (!Number.isFinite(input.points) || input.points === 0 || !input.sourceId) return false;

  await ensurePerformanceSchema(executor);
  const resolved = await resolveStaffAndUserIds(input.staffOrUserId, executor);
  if (!resolved) return false;
  if (resolved.role === "admin") return false;

  const verifiedByUuid =
    input.verifiedBy && UUID_REGEX.test(input.verifiedBy) ? input.verifiedBy : null;
  const completedIso = input.completedAt
    ? input.completedAt instanceof Date
      ? input.completedAt.toISOString()
      : input.completedAt
    : new Date().toISOString();

  const metadataJson = JSON.stringify({
    ...(input.extraMetadata ?? {}),
    category: input.category,
    reason: input.reason,
  });

  const ins = await executor<{ id: string }>(
    `INSERT INTO performance_events (
       staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata
     )
     SELECT $1::uuid, $2::uuid, $3::varchar, $4::varchar, $5::numeric, $6::timestamptz, $7::uuid, 'verified', $8::jsonb
     WHERE NOT EXISTS (
       SELECT 1 FROM performance_events pe
       WHERE pe.source_id::text = $9::text
         AND pe.source_type = $10::varchar
     )
     RETURNING id::text AS id`,
    [
      resolved.staffId,
      resolved.userId,
      input.sourceType,
      String(input.sourceId),
      input.points,
      completedIso,
      verifiedByUuid,
      metadataJson,
      String(input.sourceId),
      input.sourceType,
    ],
  ).catch((err) => {
    console.warn("[performance] Event insert skipped:", err);
    return { rows: [] as Array<{ id: string }>, rowCount: 0 };
  });

  const inserted = (ins.rowCount ?? ins.rows.length) > 0;
  if (inserted && executor === (query as unknown as PerformanceQueryExecutor)) {
    await publishRealtime("performance.updated", String(input.sourceId)).catch(() => undefined);
  }
  return inserted;
}

export async function getStaffPointsBalance(
  staffOrUserId: string,
  executor: PerformanceQueryExecutor = query as unknown as PerformanceQueryExecutor,
): Promise<{
  staffId: string;
  userId: string | null;
  department: CanonicalPerformanceDepartment;
  staffName: string | null;
  availablePoints: number;
  netOperationalPoints: number;
  redeemedPoints: number;
} | null> {
  await ensurePerformanceSchema(executor);
  const resolved = await resolveStaffAndUserIds(staffOrUserId, executor);
  if (!resolved) return null;

  const candidateIds = Array.from(
    new Set([staffOrUserId, resolved.staffId, resolved.userId].filter((v): v is string => Boolean(v))),
  );
  const res = await executor<{
    available_points: string;
    net_operational_points: string;
    redeemed_points: string;
  }>(
    `SELECT COALESCE(SUM(points), 0)::numeric AS available_points,
            COALESCE(SUM(CASE WHEN source_type NOT IN ('reward_redemption', 'reward_redemption_reversal') THEN points ELSE 0 END), 0)::numeric AS net_operational_points,
            COALESCE(SUM(CASE WHEN source_type = 'reward_redemption' THEN ABS(points) WHEN source_type = 'reward_redemption_reversal' THEN -ABS(points) ELSE 0 END), 0)::numeric AS redeemed_points
     FROM performance_events
     WHERE COALESCE(verification_status, 'verified') = 'verified'
       AND (staff_id::text = ANY($1::text[]) OR user_id::text = ANY($1::text[]))`,
    [candidateIds],
  );

  const row = res.rows[0];
  return {
    staffId: resolved.staffId,
    userId: resolved.userId,
    department: resolved.department,
    staffName: resolved.staffName,
    availablePoints: Number(row?.available_points ?? 0),
    netOperationalPoints: Number(row?.net_operational_points ?? 0),
    redeemedPoints: Math.max(0, Number(row?.redeemed_points ?? 0)),
  };
}

export class RewardClaimError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function claimStaffReward(
  input: {
    staffOrUserId: string;
    rewardId: string;
    requestedBy: string;
    notes?: string | null;
  },
  executor: PerformanceQueryExecutor,
): Promise<Record<string, unknown>> {
  await ensurePerformanceSchema(executor);
  const resolved = await resolveStaffAndUserIds(input.staffOrUserId, executor);
  if (!resolved || !resolved.hasStaffRecord) {
    throw new RewardClaimError(404, "Active staff member not found");
  }
  if (resolved.role === "admin") {
    throw new RewardClaimError(403, "Administrator accounts are excluded from staff rewards");
  }

  await executor(`SELECT pg_advisory_xact_lock(hashtext($1))`, [resolved.staffId]).catch(() => undefined);

  const rewardRes = await executor<{
    id: string;
    title: string;
    reward_type: string;
    points_cost: string;
    monetary_value_ghs: string;
    is_active: boolean;
  }>(
    `SELECT id::text, title, reward_type, points_cost::text, monetary_value_ghs::text, is_active
     FROM reward_catalog
     WHERE id = $1::uuid
     FOR UPDATE`,
    [input.rewardId],
  );
  const reward = rewardRes.rows[0];
  if (!reward || !reward.is_active) {
    throw new RewardClaimError(404, "Selected reward is unavailable or inactive");
  }

  const pointsCost = Number(reward.points_cost);
  const monetaryValueGhs = Number(reward.monetary_value_ghs);
  const balance = await getStaffPointsBalance(resolved.staffId, executor);
  const availablePoints = balance?.availablePoints ?? 0;

  if (availablePoints < pointsCost) {
    throw new RewardClaimError(
      409,
      `Insufficient points balance: ${availablePoints.toFixed(1)} pts available, ${pointsCost} pts required.`,
    );
  }

  const claimId = randomUUID();
  const requestedByUuid = UUID_REGEX.test(input.requestedBy) ? input.requestedBy : null;
  const reasonText = `Redeemed ${reward.title} (${pointsCost} pts)`;

  const peRes = await executor<{ id: string }>(
    `INSERT INTO performance_events (
       staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata
     )
     VALUES ($1::uuid, $2::uuid, 'reward_redemption', $3::varchar, $4::numeric, CURRENT_TIMESTAMP, $5::uuid, 'verified', $6::jsonb)
     RETURNING id::text AS id`,
    [
      resolved.staffId,
      resolved.userId,
      claimId,
      -Math.abs(pointsCost),
      requestedByUuid,
      JSON.stringify({
        category: "Reward Redemption",
        reason: reasonText,
        rewardId: reward.id,
        rewardTitle: reward.title,
        rewardType: reward.reward_type,
        monetaryValueGhs,
      }),
    ],
  );

  const claimRes = await executor<Record<string, unknown>>(
    `INSERT INTO staff_reward_claims (
       id, staff_id, user_id, reward_id, reward_title, reward_type, points_cost,
       monetary_value_ghs, status, performance_event_id, notes, requested_by
     )
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7::numeric, $8::numeric, 'pending_manager', $9::uuid, $10, $11::uuid)
     RETURNING *`,
    [
      claimId,
      resolved.staffId,
      resolved.userId,
      reward.id,
      reward.title,
      reward.reward_type,
      pointsCost,
      monetaryValueGhs,
      peRes.rows[0]?.id ?? null,
      input.notes?.trim() || null,
      requestedByUuid,
    ],
  );

  return claimRes.rows[0];
}

export async function decideStaffRewardClaim(
  input: {
    claimId: string;
    action: "approve" | "fulfill" | "reject" | "cancel";
    actorId: string;
    actorRole: string;
    actorDepartmentScope: CanonicalPerformanceDepartment | null;
    reason?: string | null;
  },
  executor: PerformanceQueryExecutor,
): Promise<Record<string, unknown>> {
  await ensurePerformanceSchema(executor);

  const claimRes = await executor<{
    id: string;
    staff_id: string;
    user_id: string | null;
    reward_title: string;
    reward_type: string;
    points_cost: string;
    monetary_value_ghs: string;
    status: string;
    payroll_record_id: string | null;
    requested_by: string | null;
  }>(
    `SELECT id::text, staff_id::text, user_id::text, reward_title, reward_type,
            points_cost::text, monetary_value_ghs::text, status, payroll_record_id::text, requested_by::text
     FROM staff_reward_claims
     WHERE id = $1::uuid
     FOR UPDATE`,
    [input.claimId],
  );
  const claim = claimRes.rows[0];
  if (!claim) {
    throw new RewardClaimError(404, "Reward claim not found");
  }

  if (["paid_in_payroll", "fulfilled", "rejected", "cancelled"].includes(claim.status)) {
    throw new RewardClaimError(409, `Reward claim is already ${claim.status.replace(/_/g, " ")}.`);
  }
  if (claim.payroll_record_id) {
    throw new RewardClaimError(409, "Reward claim is already attached to a payroll record.");
  }

  const target = await resolveStaffAndUserIds(claim.staff_id, executor);

  if (input.action === "cancel") {
    const isOwner =
      claim.requested_by === input.actorId ||
      claim.user_id === input.actorId ||
      claim.staff_id === target?.staffId && target?.userId === input.actorId;
    if (!isOwner && !["admin", "manager"].includes(input.actorRole)) {
      throw new RewardClaimError(403, "Only the requester or management may cancel this claim.");
    }
    if (claim.status !== "pending_manager") {
      throw new RewardClaimError(409, "Only pending reward claims can be cancelled.");
    }
  } else {
    if (input.actorDepartmentScope && target && target.department !== input.actorDepartmentScope) {
      throw new RewardClaimError(
        403,
        `You may only review reward claims for staff in the ${input.actorDepartmentScope} department.`,
      );
    }
    if (
      (input.action === "approve" || input.action === "fulfill") &&
      (claim.requested_by === input.actorId || claim.user_id === input.actorId)
    ) {
      throw new RewardClaimError(
        403,
        "Separation of duties: you cannot approve or fulfill your own reward claim.",
      );
    }
  }

  const actorUuid = UUID_REGEX.test(input.actorId) ? input.actorId : null;

  if (input.action === "approve") {
    if (claim.status !== "pending_manager") {
      throw new RewardClaimError(409, "Only pending reward claims can be approved.");
    }
    const nextStatus =
      claim.reward_type === "cash_bonus" ? "approved_for_payroll" : "fulfilled";
    const upd = await executor<Record<string, unknown>>(
      `UPDATE staff_reward_claims
       SET status = $2::varchar,
           approved_by = $3::uuid,
           approved_at = CURRENT_TIMESTAMP,
           fulfilled_by = CASE WHEN $2::varchar = 'fulfilled' THEN $3::uuid ELSE fulfilled_by END,
           fulfilled_at = CASE WHEN $2::varchar = 'fulfilled' THEN CURRENT_TIMESTAMP ELSE fulfilled_at END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid
       RETURNING *`,
      [claim.id, nextStatus, actorUuid],
    );
    return upd.rows[0];
  }

  if (input.action === "fulfill") {
    if (claim.reward_type === "cash_bonus") {
      throw new RewardClaimError(
        409,
        "Cash bonus rewards must be approved and paid through Payroll.",
      );
    }
    const upd = await executor<Record<string, unknown>>(
      `UPDATE staff_reward_claims
       SET status = 'fulfilled',
           approved_by = COALESCE(approved_by, $2::uuid),
           approved_at = COALESCE(approved_at, CURRENT_TIMESTAMP),
           fulfilled_by = $2::uuid,
           fulfilled_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid
       RETURNING *`,
      [claim.id, actorUuid],
    );
    return upd.rows[0];
  }

  // Reject or Cancel -> refund points back via compensating ledger row
  const terminalStatus = input.action === "cancel" ? "cancelled" : "rejected";
  const pointsCost = Math.abs(Number(claim.points_cost));
  await executor(
    `INSERT INTO performance_events (
       staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata
     )
     SELECT $1::uuid, $2::uuid, 'reward_redemption_reversal', $3::varchar, $4::numeric, CURRENT_TIMESTAMP, $5::uuid, 'verified', $6::jsonb
     WHERE NOT EXISTS (
       SELECT 1 FROM performance_events pe
       WHERE pe.source_type = 'reward_redemption_reversal' AND pe.source_id = $3::varchar
     )`,
    [
      claim.staff_id,
      claim.user_id,
      `reversal:${claim.id}`,
      pointsCost,
      actorUuid,
      JSON.stringify({
        category: "Reward Reversal",
        reason: `${terminalStatus === "cancelled" ? "Cancelled" : "Rejected"} claim restored ${pointsCost} pts (${claim.reward_title})`,
        claimId: claim.id,
      }),
    ],
  );

  const upd = await executor<Record<string, unknown>>(
    `UPDATE staff_reward_claims
     SET status = $2::varchar,
         rejected_by = $3::uuid,
         rejection_reason = $4::text,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1::uuid
     RETURNING *`,
    [claim.id, terminalStatus, actorUuid, input.reason?.trim() || null],
  );
  return upd.rows[0];
}

export async function syncOperationalPerformanceEvents(
  options?: {
    from?: string;
    to?: string;
    actorId?: string | null;
  },
  executor: PerformanceQueryExecutor = query as unknown as PerformanceQueryExecutor,
): Promise<{
  synced: number;
  attendance: number;
  shiftsCompleted: number;
  tasks: number;
  maintenance: number;
  orders: number;
}> {
  await ensurePerformanceSchema(executor);

  const from = options?.from || "1970-01-01";
  const to = options?.to || "2999-12-31";
  const actorUuid =
    options?.actorId && UUID_REGEX.test(options.actorId) ? options.actorId : null;

  // 1. Verified / Approved Attendance Check-Ins (+1 on-time, +0.5 late), excluding admin accounts
  const attRes = await executor(
    `INSERT INTO performance_events (staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata)
     SELECT
       COALESCE(sp.id, ar.staff_id),
       COALESCE(sp.user_id, ar.user_id),
       'attendance_verified',
       ar.id,
       CASE
         WHEN ar.verification_status IN ('late', 'approved_late') OR ar.late_minutes > 15 THEN 0.5
         ELSE 1
       END,
       COALESCE(ar.verified_at, ar.check_in_at, ar.created_at, CURRENT_TIMESTAMP),
       ar.verified_by,
       'verified',
       jsonb_build_object(
         'category', 'Attendance',
         'reason', CASE
           WHEN ar.verification_status IN ('late', 'approved_late') OR ar.late_minutes > 15
             THEN 'Verified shift attendance (late arrival)'
           ELSE 'Verified on-time shift attendance'
         END
       )
     FROM (
       SELECT
         ar_raw.id::text AS id,
         ar_raw.staff_id,
         (NULLIF(to_jsonb(ar_raw)->>'user_id', ''))::uuid AS user_id,
         ar_raw.verified_at,
         ar_raw.check_in_at,
         ar_raw.created_at,
         ar_raw.verified_by,
         ar_raw.verification_status,
         COALESCE((NULLIF(to_jsonb(ar_raw)->>'late_minutes', ''))::numeric, 0) AS late_minutes
       FROM attendance_records ar_raw
     ) ar
     LEFT JOIN staff_profiles sp ON sp.id = ar.staff_id OR sp.user_id = ar.staff_id
     LEFT JOIN users u ON u.id = COALESCE(sp.user_id, ar.user_id, ar.staff_id)
     WHERE ar.verification_status IN ('verified', 'approved', 'approved_late', 'late')
       AND COALESCE(u.role::text, 'staff') <> 'admin'
       AND (timezone('Africa/Accra', COALESCE(ar.verified_at, ar.check_in_at, ar.created_at)))::date BETWEEN $1::date AND $2::date
       AND NOT EXISTS (
         SELECT 1 FROM performance_events pe
         WHERE pe.source_id = ar.id AND pe.source_type = 'attendance_verified'
       )`,
    [from, to],
  ).catch(() => ({ rows: [], rowCount: 0 }));

  // 2. Completed Shift Check-Outs (+1 full shift, +0.5 early departure), excluding admin accounts
  const shiftOutRes = await executor(
    `INSERT INTO performance_events (staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata)
     SELECT
       COALESCE(sp.id, ar.staff_id),
       COALESCE(sp.user_id, (NULLIF(to_jsonb(ar)->>'user_id', ''))::uuid),
       'shift_checkout_completed',
       ar.id::text,
       CASE WHEN COALESCE((NULLIF(to_jsonb(ar)->>'early_checkout_minutes', ''))::numeric, 0) > 15 THEN 0.5 ELSE 1 END,
       COALESCE(ar.check_out_at, (NULLIF(to_jsonb(ar)->>'updated_at', ''))::timestamptz, CURRENT_TIMESTAMP),
       ar.verified_by,
       'verified',
       jsonb_build_object(
         'category', 'Shift Completion',
         'reason', CASE
           WHEN COALESCE((NULLIF(to_jsonb(ar)->>'early_checkout_minutes', ''))::numeric, 0) > 15
             THEN 'Shift check-out recorded (early departure)'
           ELSE 'Completed full scheduled work shift'
         END
       )
     FROM attendance_records ar
     LEFT JOIN staff_profiles sp ON sp.id = ar.staff_id OR sp.user_id = ar.staff_id
     LEFT JOIN users u ON u.id = COALESCE(sp.user_id, (NULLIF(to_jsonb(ar)->>'user_id', ''))::uuid, ar.staff_id)
     WHERE ar.check_in_at IS NOT NULL
       AND ar.check_out_at IS NOT NULL
       AND COALESCE(ar.verification_status, 'pending') <> 'rejected'
       AND COALESCE(to_jsonb(ar)->>'status', '') <> 'auto_checked_out'
       AND COALESCE(u.role::text, 'staff') <> 'admin'
       AND (timezone('Africa/Accra', ar.check_out_at))::date BETWEEN $1::date AND $2::date
       AND NOT EXISTS (
         SELECT 1 FROM performance_events pe
         WHERE pe.source_id::text = ar.id::text AND pe.source_type = 'shift_checkout_completed'
       )`,
    [from, to],
  ).catch(() => ({ rows: [], rowCount: 0 }));

  // 3. Housekeeping Completed Tasks (+2 points; resolves users.id -> staff_profiles.id cleanly, excludes admin)
  const tasksRes = await executor(
    `INSERT INTO performance_events (staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata)
     SELECT
       COALESCE(sp.id, ht.assigned_to),
       COALESCE(sp.user_id, u.id),
       'housekeeping_task_completed',
       ht.id::text,
       2,
       COALESCE(ht.completed_at, (NULLIF(to_jsonb(ht)->>'updated_at', ''))::timestamptz, CURRENT_TIMESTAMP),
       $3::uuid,
       'verified',
       jsonb_build_object('category', 'Housekeeping', 'reason', 'Completed room housekeeping task')
     FROM housekeeping_tasks ht
     LEFT JOIN staff_profiles sp ON sp.id = ht.assigned_to OR sp.user_id = ht.assigned_to
     LEFT JOIN users u ON u.id = COALESCE(sp.user_id, ht.assigned_to)
     WHERE ht.status IN ('completed', 'done')
       AND ht.assigned_to IS NOT NULL
       AND COALESCE(u.role::text, 'staff') <> 'admin'
       AND (timezone('Africa/Accra', COALESCE(ht.completed_at, (NULLIF(to_jsonb(ht)->>'updated_at', ''))::timestamptz, CURRENT_TIMESTAMP)))::date BETWEEN $1::date AND $2::date
       AND NOT EXISTS (
         SELECT 1 FROM performance_events pe
         WHERE pe.source_id::text = ht.id::text AND pe.source_type = 'housekeeping_task_completed'
       )`,
    [from, to, actorUuid],
  ).catch(() => ({ rows: [], rowCount: 0 }));

  // 4. Maintenance Resolved Tickets (+2 points, excludes admin)
  const maintRes = await executor(
    `INSERT INTO performance_events (staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata)
     SELECT
       COALESCE(sp.id, mt.assigned_to),
       COALESCE(sp.user_id, u.id),
       'maintenance_ticket_resolved',
       mt.id::text,
       2,
       COALESCE(
         (NULLIF(to_jsonb(mt)->>'completed_at', ''))::timestamptz,
         (NULLIF(to_jsonb(mt)->>'resolved_at', ''))::timestamptz,
         (NULLIF(to_jsonb(mt)->>'updated_at', ''))::timestamptz,
         CURRENT_TIMESTAMP
       ),
       $3::uuid,
       'verified',
       jsonb_build_object(
         'category', 'Maintenance',
         'reason', CONCAT('Resolved maintenance ticket ', COALESCE(to_jsonb(mt)->>'ticket_number', mt.id::text))
       )
     FROM maintenance_tickets mt
     LEFT JOIN staff_profiles sp ON sp.id = mt.assigned_to OR sp.user_id = mt.assigned_to
     LEFT JOIN users u ON u.id = COALESCE(sp.user_id, mt.assigned_to)
     WHERE mt.status IN ('resolved', 'completed', 'closed')
       AND mt.assigned_to IS NOT NULL
       AND COALESCE(u.role::text, 'staff') <> 'admin'
       AND (timezone('Africa/Accra', COALESCE(
         (NULLIF(to_jsonb(mt)->>'completed_at', ''))::timestamptz,
         (NULLIF(to_jsonb(mt)->>'resolved_at', ''))::timestamptz,
         (NULLIF(to_jsonb(mt)->>'updated_at', ''))::timestamptz,
         CURRENT_TIMESTAMP
       )))::date BETWEEN $1::date AND $2::date
       AND NOT EXISTS (
         SELECT 1 FROM performance_events pe
         WHERE pe.source_id::text = mt.id::text AND pe.source_type = 'maintenance_ticket_resolved'
       )`,
    [from, to, actorUuid],
  ).catch(() => ({ rows: [], rowCount: 0 }));

  // 5a. Restaurant POS / Waiter / Cashier Completed Guest Orders from kitchenorders (+1 point)
  const kitchenOrdersRes = await executor(
    `INSERT INTO performance_events (staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata)
     SELECT
       COALESCE(sp.id, ko.performed_by),
       COALESCE(sp.user_id, u.id),
       'pos_order_completed',
       ko.id::text,
       1,
       COALESCE(
         (NULLIF(to_jsonb(ko)->>'created_at', ''))::timestamptz,
         (NULLIF(to_jsonb(ko)->>'createdat', ''))::timestamptz,
         CURRENT_TIMESTAMP
       ),
       $3::uuid,
       'verified',
       jsonb_build_object(
         'category', 'Guest Service (POS)',
         'reason', CONCAT('Processed guest order #', COALESCE(to_jsonb(ko)->>'ordernumber', ko.id::text))
       )
     FROM kitchenorders ko
     LEFT JOIN staff_profiles sp ON sp.id = ko.performed_by OR sp.user_id = ko.performed_by
     LEFT JOIN users u ON u.id = ko.performed_by
     WHERE ko.performed_by IS NOT NULL
       AND COALESCE(u.role::text, 'staff') <> 'admin'
       AND LOWER(COALESCE(ko.status, '')) NOT IN ('cancelled', 'void', 'refunded')
       AND (timezone('Africa/Accra', COALESCE(
         (NULLIF(to_jsonb(ko)->>'created_at', ''))::timestamptz,
         (NULLIF(to_jsonb(ko)->>'createdat', ''))::timestamptz,
         CURRENT_TIMESTAMP
       )))::date BETWEEN $1::date AND $2::date
       AND NOT EXISTS (
         SELECT 1 FROM performance_events pe
         WHERE pe.source_id::text = ko.id::text AND pe.source_type = 'pos_order_completed'
       )`,
    [from, to, actorUuid],
  ).catch(() => ({ rows: [], rowCount: 0 }));

  // 5b. Canonical orders table fallback (+1 point when created_by is recorded on orders)
  const canonicalOrdersRes = await executor(
    `INSERT INTO performance_events (staff_id, user_id, source_type, source_id, points, completed_at, verified_by, verification_status, metadata)
     SELECT
       COALESCE(sp.id, o.created_by),
       COALESCE(sp.user_id, u.id),
       'pos_order_completed',
       o.id::text,
       1,
       COALESCE(o.created_at, CURRENT_TIMESTAMP),
       $3::uuid,
       'verified',
       jsonb_build_object(
         'category', 'Guest Service (POS)',
         'reason', CONCAT('Processed guest order #', COALESCE(to_jsonb(o)->>'order_number', o.id::text))
       )
     FROM orders o
     LEFT JOIN staff_profiles sp ON sp.id = o.created_by OR sp.user_id = o.created_by
     LEFT JOIN users u ON u.id = o.created_by
     WHERE o.created_by IS NOT NULL
       AND COALESCE(u.role::text, 'staff') <> 'admin'
       AND LOWER(COALESCE(o.status, '')) IN ('completed', 'served', 'paid')
       AND (timezone('Africa/Accra', COALESCE(o.created_at, CURRENT_TIMESTAMP)))::date BETWEEN $1::date AND $2::date
       AND NOT EXISTS (
         SELECT 1 FROM performance_events pe
         WHERE pe.source_id::text = o.id::text AND pe.source_type = 'pos_order_completed'
       )`,
    [from, to, actorUuid],
  ).catch(() => ({ rows: [], rowCount: 0 }));

  const attendance = attRes.rowCount ?? 0;
  const shiftsCompleted = shiftOutRes.rowCount ?? 0;
  const tasks = tasksRes.rowCount ?? 0;
  const maintenance = maintRes.rowCount ?? 0;
  const orders = (kitchenOrdersRes.rowCount ?? 0) + (canonicalOrdersRes.rowCount ?? 0);

  return {
    synced: attendance + shiftsCompleted + tasks + maintenance + orders,
    attendance,
    shiftsCompleted,
    tasks,
    maintenance,
    orders,
  };
}

export async function syncOperationalPerformanceEventsIfStale(options?: {
  from?: string;
  to?: string;
  actorId?: string | null;
  force?: boolean;
}): Promise<Awaited<ReturnType<typeof syncOperationalPerformanceEvents>> | null> {
  const now = Date.now();
  if (!options?.force && now - lastAutoSyncAt < AUTO_SYNC_THROTTLE_MS) {
    return null;
  }
  lastAutoSyncAt = now;
  return syncOperationalPerformanceEvents({
    from: options?.from,
    to: options?.to,
    actorId: options?.actorId,
  });
}
