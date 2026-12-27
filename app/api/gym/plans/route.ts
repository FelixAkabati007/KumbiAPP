import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { query } from "@/lib/db";
import { ensureGymSchema } from "@/lib/gym/schema";
import { publishRealtime } from "@/lib/realtime";

export const dynamic = "force-dynamic";

const ALLOWED_PLAN_TYPES = [
  "walk_in_session",
  "day_pass",
  "membership",
  "personal_training",
  "corporate",
] as const;

export async function GET(request: NextRequest) {
  const { error } = await requirePermission("gym");
  if (error) return error;

  try {
    await ensureGymSchema();
    const includeInactive = request.nextUrl.searchParams.get("includeInactive") === "true";
    const res = await query(
      `SELECT p.id::text AS id, p.code, p.name, p.description, p.plan_type, p.duration_days,
              p.max_sessions, p.base_price::numeric AS base_price, p.currency,
              p.includes_trainer, p.max_capacity_per_slot, p.is_active, p.created_at, p.updated_at,
              (
                (SELECT COUNT(*)::int FROM gym_bookings b WHERE b.plan_id = p.id) +
                (SELECT COUNT(*)::int FROM gym_memberships m WHERE m.plan_id = p.id)
              ) AS usage_count
       FROM gym_plans p
       WHERE ($1::boolean = true OR p.is_active = true)
       ORDER BY
         p.is_active DESC,
         CASE p.plan_type
           WHEN 'walk_in_session' THEN 1
           WHEN 'day_pass' THEN 2
           WHEN 'personal_training' THEN 3
           WHEN 'membership' THEN 4
           ELSE 5
         END,
         p.base_price ASC`,
      [includeInactive],
    );
    return NextResponse.json({ plans: res.rows });
  } catch (err) {
    console.error("[gym/plans] GET failed:", err);
    return NextResponse.json({ error: "Failed to load gym plans" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { session, error } = await requirePermission("gymPricing");
  if (error) return error;

  try {
    await ensureGymSchema();
    const body = await request.json().catch(() => ({}));
    const name = String(body.name ?? "").trim();
    const rawCode = String(body.code ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, "-");
    const code = rawCode || `GYM-PLAN-${Date.now().toString(36).toUpperCase()}`;
    const planType = String(body.planType ?? body.plan_type ?? "membership").trim();
    const durationDays = Math.max(1, Math.trunc(Number(body.durationDays ?? body.duration_days ?? 30) || 30));
    const maxSessions =
      body.maxSessions === null || body.maxSessions === "" || body.maxSessions === undefined
        ? null
        : Math.max(1, Math.trunc(Number(body.maxSessions)));
    const basePrice = Math.max(0, Number(body.basePrice ?? body.base_price ?? 0) || 0);
    const includesTrainer = Boolean(body.includesTrainer ?? body.includes_trainer ?? false);
    const maxCapacity = Math.max(
      1,
      Math.trunc(Number(body.maxCapacityPerSlot ?? body.max_capacity_per_slot ?? 30) || 30),
    );

    if (!name) {
      return NextResponse.json({ error: "Plan name is required" }, { status: 400 });
    }
    if (!["walk_in_session", "day_pass", "membership", "personal_training", "corporate"].includes(planType)) {
      return NextResponse.json({ error: "Invalid gym plan type" }, { status: 400 });
    }

    const inserted = await query(
      `INSERT INTO gym_plans (
         code, name, description, plan_type, duration_days, max_sessions,
         base_price, currency, includes_trainer, max_capacity_per_slot, is_active, created_by
       )
       VALUES (
         $1::varchar, $2::varchar, $3::text, $4::varchar, $5::int, $6::int,
         $7::numeric, 'GHS', $8::boolean, $9::int, true, $10::varchar
       )
       RETURNING *`,
      [
        code,
        name,
        String(body.description ?? "").trim() || null,
        planType,
        durationDays,
        maxSessions,
        basePrice,
        includesTrainer,
        maxCapacity,
        session.id,
      ],
    );

    await publishRealtime("gym.updated", String(inserted.rows[0]?.id ?? code));
    return NextResponse.json({ plan: inserted.rows[0] }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create gym plan";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function PATCH(request: NextRequest) {
  const { error } = await requirePermission("gymPricing");
  if (error) return error;

  try {
    await ensureGymSchema();
    const body = await request.json().catch(() => ({}));
    const id = String(body.id ?? "").trim();
    if (!id) {
      return NextResponse.json({ error: "Plan id is required" }, { status: 400 });
    }

    const rawName = body.name !== undefined ? String(body.name).trim() : undefined;
    if (rawName !== undefined && !rawName) {
      return NextResponse.json({ error: "Plan name cannot be empty" }, { status: 400 });
    }

    const rawPlanType =
      body.planType !== undefined
        ? String(body.planType).trim()
        : body.plan_type !== undefined
          ? String(body.plan_type).trim()
          : undefined;
    if (
      rawPlanType !== undefined &&
      !(ALLOWED_PLAN_TYPES as readonly string[]).includes(rawPlanType)
    ) {
      return NextResponse.json({ error: "Invalid gym plan type" }, { status: 400 });
    }

    const rawDuration =
      body.durationDays !== undefined
        ? Number(body.durationDays)
        : body.duration_days !== undefined
          ? Number(body.duration_days)
          : undefined;
    if (rawDuration !== undefined && (!Number.isFinite(rawDuration) || rawDuration < 1)) {
      return NextResponse.json(
        { error: "Duration must be at least 1 day" },
        { status: 400 },
      );
    }

    const rawPrice =
      body.basePrice !== undefined
        ? Number(body.basePrice)
        : body.base_price !== undefined
          ? Number(body.base_price)
          : undefined;
    if (rawPrice !== undefined && (!Number.isFinite(rawPrice) || rawPrice < 0)) {
      return NextResponse.json(
        { error: "Base price must be a non-negative amount" },
        { status: 400 },
      );
    }

    const rawCapacity =
      body.maxCapacityPerSlot !== undefined
        ? Number(body.maxCapacityPerSlot)
        : body.max_capacity_per_slot !== undefined
          ? Number(body.max_capacity_per_slot)
          : undefined;
    if (rawCapacity !== undefined && (!Number.isFinite(rawCapacity) || rawCapacity < 1)) {
      return NextResponse.json(
        { error: "Slot capacity must be at least 1" },
        { status: 400 },
      );
    }

    const hasMaxSessions = body.maxSessions !== undefined || body.max_sessions !== undefined;
    const rawMaxSessionsVal =
      body.maxSessions !== undefined ? body.maxSessions : body.max_sessions;
    const parsedMaxSessions =
      !hasMaxSessions ||
      rawMaxSessionsVal === null ||
      rawMaxSessionsVal === undefined ||
      rawMaxSessionsVal === ""
        ? null
        : Math.trunc(Number(rawMaxSessionsVal));
    if (
      hasMaxSessions &&
      rawMaxSessionsVal !== null &&
      rawMaxSessionsVal !== undefined &&
      rawMaxSessionsVal !== "" &&
      (!Number.isFinite(Number(rawMaxSessionsVal)) || Number(rawMaxSessionsVal) < 1)
    ) {
      return NextResponse.json(
        { error: "Max sessions must be empty (unlimited) or at least 1" },
        { status: 400 },
      );
    }

    const hasDescription = body.description !== undefined;
    const nextDescription = hasDescription ? String(body.description ?? "").trim() || null : null;
    const nextIncludesTrainer =
      body.includesTrainer !== undefined
        ? Boolean(body.includesTrainer)
        : body.includes_trainer !== undefined
          ? Boolean(body.includes_trainer)
          : null;
    const nextIsActive =
      body.isActive !== undefined
        ? Boolean(body.isActive)
        : body.is_active !== undefined
          ? Boolean(body.is_active)
          : null;

    const updated = await query(
      `UPDATE gym_plans
       SET name = COALESCE($2::varchar, name),
           description = CASE WHEN $3::boolean THEN $4::text ELSE description END,
           plan_type = COALESCE($5::varchar, plan_type),
           duration_days = COALESCE($6::int, duration_days),
           max_sessions = CASE WHEN $7::boolean THEN $8::int ELSE max_sessions END,
           base_price = COALESCE($9::numeric, base_price),
           includes_trainer = COALESCE($10::boolean, includes_trainer),
           max_capacity_per_slot = COALESCE($11::int, max_capacity_per_slot),
           is_active = COALESCE($12::boolean, is_active),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid
       RETURNING *`,
      [
        id,
        rawName ?? null,
        hasDescription,
        nextDescription,
        rawPlanType ?? null,
        rawDuration !== undefined ? Math.trunc(rawDuration) : null,
        hasMaxSessions,
        parsedMaxSessions,
        rawPrice ?? null,
        nextIncludesTrainer,
        rawCapacity !== undefined ? Math.trunc(rawCapacity) : null,
        nextIsActive,
      ],
    );

    if (!updated.rows[0]) {
      return NextResponse.json({ error: "Gym plan not found" }, { status: 404 });
    }

    await publishRealtime("gym.updated", id);
    return NextResponse.json({ plan: updated.rows[0] });
  } catch (err) {
    console.error("[gym/plans] PATCH failed:", err);
    const msg = err instanceof Error ? err.message : "Failed to update gym plan";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const { error } = await requirePermission("gymPricing");
  if (error) return error;

  try {
    await ensureGymSchema();
    const queryId = request.nextUrl.searchParams.get("id");
    const body = await request.json().catch(() => ({}));
    const id = String(queryId ?? body?.id ?? "").trim();
    if (!id) {
      return NextResponse.json({ error: "Plan id is required" }, { status: 400 });
    }

    const refRes = await query<{ booking_count: number; membership_count: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM gym_bookings WHERE plan_id = $1::uuid) AS booking_count,
         (SELECT COUNT(*)::int FROM gym_memberships WHERE plan_id = $1::uuid) AS membership_count`,
      [id],
    );
    const bookingCount = Number(refRes.rows[0]?.booking_count ?? 0);
    const membershipCount = Number(refRes.rows[0]?.membership_count ?? 0);
    const usageCount = bookingCount + membershipCount;

    if (usageCount > 0) {
      const archived = await query(
        `UPDATE gym_plans
         SET is_active = false,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid
         RETURNING *`,
        [id],
      );
      if (!archived.rows[0]) {
        return NextResponse.json({ error: "Gym plan not found" }, { status: 404 });
      }
      await publishRealtime("gym.updated", id);
      return NextResponse.json({
        deleted: false,
        archived: true,
        usageCount,
        message:
          "Plan has existing bookings or memberships, so it was archived (deactivated) to preserve billing records.",
        plan: archived.rows[0],
      });
    }

    const deleted = await query(
      `DELETE FROM gym_plans WHERE id = $1::uuid RETURNING *`,
      [id],
    );
    if (!deleted.rows[0]) {
      return NextResponse.json({ error: "Gym plan not found" }, { status: 404 });
    }

    await publishRealtime("gym.updated", id);
    return NextResponse.json({
      deleted: true,
      archived: false,
      usageCount: 0,
      plan: deleted.rows[0],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to delete gym plan";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
