import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { activeFlagExpr } from "@/lib/db/user-sql";
import { deductInventorySupplyLines, SupplyDeductionError } from "@/lib/supply-deduction";
import { updateSystemState } from "@/lib/system-sync";
import { publishRealtime } from "@/lib/realtime";

const deductSchema = z.object({
  taskId: z.string().uuid().optional().nullable(),
  roomId: z.string().uuid().optional().nullable(),
  usageArea: z
    .enum(["room_cleaning", "laundry", "front_desk", "shift_refill"])
    .optional()
    .nullable(),
  notes: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        inventoryId: z.string().uuid(),
        quantity: z.coerce.number().positive().finite().max(10000),
        unit: z.string().trim().max(32).optional().nullable(),
        notes: z.string().trim().max(300).optional().nullable(),
      }),
    )
    .min(1)
    .max(30),
});

const USAGE_AREA_LABELS: Record<string, string> = {
  room_cleaning: "Room Cleaning / Turnover",
  laundry: "Laundry Operations",
  front_desk: "Front Desk / Rooms",
  shift_refill: "General Shift Refill",
};

const kitConfigSchema = z.object({
  taskType: z.string().trim().min(1).max(64).default("cleaning"),
  kitName: z.string().trim().min(1).max(120).default("Standard Room Kit"),
  items: z
    .array(
      z.object({
        inventoryId: z.string().uuid(),
        quantity: z.coerce.number().positive().finite().max(1000),
        unit: z.string().trim().min(1).max(32),
      }),
    )
    .max(20),
});

async function isHousekeepingAdvancedEnabled(): Promise<boolean> {
  const res = await query<{ enabled: boolean }>(
    `SELECT enabled FROM public.feature_toggles WHERE key = 'housekeeping_advanced' LIMIT 1`,
  ).catch(() => ({ rows: [] as Array<{ enabled: boolean }> }));
  return res.rows[0]?.enabled === true;
}

/**
 * GET /api/hotels/housekeeping/supplies
 * Returns ONLY housekeeping & shared supply quantities (never supplier prices or restaurant ingredients).
 */
export async function GET() {
  const access = await requirePermission("housekeeping");
  if (access.error) return access.error;

  try {
    const [advancedMode, suppliesRes, kitsRes, movementsRes, staffRes] = await Promise.all([
      isHousekeepingAdvancedEnabled(),
      query(
        `SELECT id, name, category, department_scope, quantity, unit,
                container_unit, quantity_per_container, reorder_level, last_updated
         FROM public.inventory
         WHERE category = 'supply'
           AND department_scope IN ('housekeeping', 'hotel', 'shared')
         ORDER BY
           CASE department_scope WHEN 'housekeeping' THEN 0 WHEN 'hotel' THEN 1 ELSE 2 END,
           name ASC`,
      ),
      query(
        `SELECT k.id, k.kit_name, k.task_type, k.inventory_id, k.quantity, k.unit,
                i.name AS item_name, i.quantity AS available_quantity, i.unit AS stock_unit
         FROM public.housekeeping_supply_kits k
         INNER JOIN public.inventory i ON i.id = k.inventory_id
         WHERE k.is_active = true
         ORDER BY i.name ASC`,
      ),
      query(
        `SELECT im.id, im.inventory_id, i.name AS item_name, i.unit AS stock_unit,
                im.quantity_delta, im.source_type, im.source_id, im.reason, im.metadata, im.created_at,
                u.name AS actor_name
         FROM public.inventory_movements im
         INNER JOIN public.inventory i ON i.id = im.inventory_id
         LEFT JOIN public.users u ON u.id = im.actor_id
         WHERE LOWER(COALESCE(i.category, '')) = 'supply'
           AND COALESCE(i.department_scope, 'shared') IN ('housekeeping', 'hotel', 'shared')
           AND (
             im.source_type = 'housekeeping_usage'
             OR (
               im.source_type = 'supply_issue'
               AND LOWER(COALESCE(im.metadata->>'department', '')) IN ('housekeeping', 'laundry', 'front desk / rooms')
             )
           )
         ORDER BY im.created_at DESC
         LIMIT 40`,
      ),
      query(
        `SELECT u.id, COALESCE(NULLIF(TRIM(u.name), ''), u.email) AS name, u.role::text AS role
         FROM public.users u
         WHERE ${activeFlagExpr("u")} AND u.role::text IN ('housekeeping', 'hotelManager', 'frontDesk', 'manager', 'admin')
         ORDER BY name ASC`,
      ),
    ]);

    return NextResponse.json(
      {
        advancedMode,
        supplies: suppliesRes.rows,
        kits: kitsRes.rows,
        recentMovements: movementsRes.rows,
        staff: staffRes.rows,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Failed to fetch housekeeping supplies:", error);
    return NextResponse.json({ error: "Failed to load housekeeping supplies" }, { status: 500 });
  }
}

/**
 * POST /api/hotels/housekeeping/supplies
 * Deducts housekeeping supplies linked to a cleaning task or shift consumption.
 */
export async function POST(request: NextRequest) {
  const access = await requirePermission("housekeeping");
  if (access.error) return access.error;

  const isManagerial = ["admin", "manager", "hotelManager", "frontDesk"].includes(access.session.role);
  const advancedEnabled = await isHousekeepingAdvancedEnabled();
  if (!advancedEnabled && !isManagerial) {
    return NextResponse.json(
      { error: "Enable Advanced Housekeeping in System Settings before logging per-room supply deductions" },
      { status: 403 },
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = deductSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Enter valid housekeeping supply quantities" },
      { status: 400 },
    );
  }

  const data = parsed.data;

  try {
    const deducted = await transaction(async (client) => {
      let resolvedRoomId: string | null = data.roomId || null;
      let resolvedRoomNumber: string | null = null;
      let sourceId: string = randomUUID();

      if (data.taskId) {
        const taskRes = await client.query<{ id: string; room_id: string | null; room_number: string | null }>(
          `SELECT ht.id, ht.room_id, r.room_number
           FROM public.housekeeping_tasks ht
           LEFT JOIN public.rooms r ON r.id = ht.room_id
           WHERE ht.id = $1::uuid
           LIMIT 1`,
          [data.taskId],
        );
        const task = taskRes.rows[0];
        if (!task) {
          throw new SupplyDeductionError(404, "TASK_NOT_FOUND", "Linked housekeeping task was not found");
        }
        resolvedRoomId = task.room_id;
        resolvedRoomNumber = task.room_number;
        sourceId = `hk-task:${task.id}`;
      } else if (resolvedRoomId) {
        const roomRes = await client.query<{ room_number: string }>(
          `SELECT room_number FROM public.rooms WHERE id = $1::uuid LIMIT 1`,
          [resolvedRoomId],
        );
        resolvedRoomNumber = roomRes.rows[0]?.room_number || null;
      }

      const usageLabel = data.usageArea ? USAGE_AREA_LABELS[data.usageArea] ?? null : null;
      const defaultReason = resolvedRoomNumber
        ? `Housekeeping supplies used for Room ${resolvedRoomNumber}`
        : usageLabel
          ? `${usageLabel} supply consumption`
          : "Housekeeping shift supply consumption";

      const linesSummary = await deductInventorySupplyLines(client, {
        session: access.session,
        sourceType: "housekeeping_usage",
        sourceId,
        department: usageLabel === "Laundry Operations" ? "Laundry" : "Housekeeping",
        reason: data.notes || defaultReason,
        lines: data.items,
        allowedScopes: ["housekeeping", "hotel", "shared"],
        allowedCategories: ["supply"],
        roomId: resolvedRoomId,
        roomNumber: resolvedRoomNumber,
        taskId: data.taskId ?? null,
      });

      const netDeducted = linesSummary.filter((l) => !l.duplicateSkipped);
      if (netDeducted.length > 0 && resolvedRoomId) {
        await client.query(
          `INSERT INTO public.hotel_activity_ledger (event_type, entity_type, entity_id, room_id, amount, description, metadata)
           VALUES ('housekeeping_supplies_used', 'room', $1, $1, 0, $2, $3)`,
          [
            String(resolvedRoomId),
            `Housekeeping deducted ${netDeducted.map((l) => `${l.quantityDeducted} ${l.stockUnit} ${l.name}`).join(", ")} for Room ${resolvedRoomNumber || resolvedRoomId}`,
            JSON.stringify({ source: "housekeeping", taskId: data.taskId ?? null, lines: netDeducted }),
          ],
        );
      }

      return linesSummary;
    });

    await updateSystemState("inventory").catch(() => undefined);
    await publishRealtime("inventory.updated", "housekeeping").catch(() => undefined);
    await publishRealtime("notifications.updated", "housekeeping-supplies").catch(() => undefined);

    return NextResponse.json({ deducted }, { status: 201 });
  } catch (error) {
    if (error instanceof SupplyDeductionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("Failed to deduct housekeeping supplies:", error);
    return NextResponse.json({ error: "Failed to deduct housekeeping supplies" }, { status: 500 });
  }
}

/**
 * PUT /api/hotels/housekeeping/supplies
 * Configures Standard Room Kit default items & quantities (Admin / Manager / Hotel Manager only).
 */
export async function PUT(request: NextRequest) {
  const access = await requirePermission("housekeeping");
  if (access.error) return access.error;

  if (!["admin", "manager", "hotelManager"].includes(access.session.role)) {
    return NextResponse.json(
      { error: "Only Admin, General Manager, or Hotel Manager can update standard room supply kits" },
      { status: 403 },
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = kitConfigSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Enter valid kit configuration" },
      { status: 400 },
    );
  }

  const { taskType, kitName, items } = parsed.data;

  try {
    const savedKits = await transaction(async (client) => {
      await client.query(`DELETE FROM public.housekeeping_supply_kits WHERE task_type = $1`, [taskType]);

      for (const item of items) {
        const invCheck = await client.query<{ id: string }>(
          `SELECT id FROM public.inventory
           WHERE id = $1::uuid AND department_scope IN ('housekeeping', 'hotel', 'shared')
           LIMIT 1`,
          [item.inventoryId],
        );
        if (invCheck.rowCount === 0) {
          throw new SupplyDeductionError(400, "INVALID_KIT_ITEM", "Kit items must belong to housekeeping or shared supplies");
        }
        await client.query(
          `INSERT INTO public.housekeeping_supply_kits (kit_name, task_type, inventory_id, quantity, unit, updated_by, updated_at)
           VALUES ($1, $2, $3::uuid, $4::numeric, $5, $6::uuid, NOW())`,
          [kitName, taskType, item.inventoryId, item.quantity, item.unit, access.session.id],
        );
      }

      const res = await client.query(
        `SELECT k.id, k.kit_name, k.task_type, k.inventory_id, k.quantity, k.unit,
                i.name AS item_name, i.quantity AS available_quantity, i.unit AS stock_unit
         FROM public.housekeeping_supply_kits k
         INNER JOIN public.inventory i ON i.id = k.inventory_id
         WHERE k.task_type = $1 AND k.is_active = true
         ORDER BY i.name ASC`,
        [taskType],
      );
      return res.rows;
    });

    return NextResponse.json({ kits: savedKits });
  } catch (error) {
    if (error instanceof SupplyDeductionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("Failed to save housekeeping kit:", error);
    return NextResponse.json({ error: "Failed to save room kit" }, { status: 500 });
  }
}
