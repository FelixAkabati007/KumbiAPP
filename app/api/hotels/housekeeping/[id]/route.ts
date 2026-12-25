import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { deductInventorySupplyLines, SupplyDeductionError, type SupplyDeductionLineInput } from "@/lib/supply-deduction";
import { updateSystemState } from "@/lib/system-sync";
import { publishRealtime } from "@/lib/realtime";

async function isHousekeepingAdvancedEnabled(): Promise<boolean> {
  const res = await query<{ enabled: boolean }>(
    `SELECT enabled FROM public.feature_toggles WHERE key = 'housekeeping_advanced' LIMIT 1`,
  ).catch(() => ({ rows: [] as Array<{ enabled: boolean }> }));
  return res.rows[0]?.enabled === true;
}

// Update housekeeping task status
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("housekeeping");
    if (auth.error) return auth.error;

    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as {
      status?: string;
      assignedTo?: string | null;
      notes?: string | null;
      priority?: string;
      supplies?: Array<{ inventoryId?: string; quantity?: number | string; unit?: string | null; notes?: string | null }>;
      noSuppliesReason?: string;
    } | null;

    if (!body) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const { status, assignedTo, notes, priority, supplies, noSuppliesReason } = body;
    const isHousekeepingOnly = auth.session.role === "housekeeping";
    const allowedStatuses = new Set(["pending", "in_progress", "completed", "on_hold"]);

    if (status && !allowedStatuses.has(status)) {
      return NextResponse.json({ error: "Invalid housekeeping status" }, { status: 400 });
    }
    if (isHousekeepingOnly && (assignedTo !== undefined || priority !== undefined)) {
      return NextResponse.json(
        { error: "Housekeeping staff may update status and notes only" },
        { status: 403 },
      );
    }

    const advancedMode = status === "completed" ? await isHousekeepingAdvancedEnabled() : false;
    const inlineSupplies: SupplyDeductionLineInput[] = Array.isArray(supplies)
      ? supplies
          .filter((s) => s?.inventoryId && Number(s?.quantity) > 0)
          .map((s) => ({
            inventoryId: String(s.inventoryId),
            quantity: Number(s.quantity),
            unit: s.unit ?? null,
            notes: s.notes ?? null,
          }))
      : [];

    const task = await transaction(async (client) => {
      if (status === "completed" && advancedMode) {
        const existingSupplyRes = await client.query<{ cnt: string | number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM public.inventory_movements
           WHERE source_type = 'housekeeping_usage'
             AND (source_id = $1 OR metadata->>'taskId' = $2)`,
          [`hk-task:${id}`, id],
        );
        const alreadyLogged = Number(existingSupplyRes.rows[0]?.cnt ?? 0) > 0;

        if (!alreadyLogged) {
          if (inlineSupplies.length > 0) {
            const taskMetaRes = await client.query<{ room_id: string | null; room_number: string | null }>(
              `SELECT ht.room_id, r.room_number
               FROM public.housekeeping_tasks ht
               LEFT JOIN public.rooms r ON r.id = ht.room_id
               WHERE ht.id = $1::uuid
               LIMIT 1`,
              [id],
            );
            const metaRow = taskMetaRes.rows[0];
            await deductInventorySupplyLines(client, {
              session: auth.session,
              sourceType: "housekeeping_usage",
              sourceId: `hk-task:${id}`,
              department: "Housekeeping",
              reason: metaRow?.room_number
                ? `Housekeeping supplies used for Room ${metaRow.room_number}`
                : "Housekeeping task completion supplies",
              lines: inlineSupplies,
              allowedScopes: ["housekeeping", "hotel", "shared"],
              allowedCategories: ["supply"],
              roomId: metaRow?.room_id ?? null,
              roomNumber: metaRow?.room_number ?? null,
              taskId: id,
            });
          } else if (
            !isHousekeepingOnly &&
            typeof noSuppliesReason === "string" &&
            noSuppliesReason.trim().length >= 3
          ) {
            // Audited manager exception (e.g., inspection-only or guest declined amenity replenishment)
          } else {
            throw new SupplyDeductionError(
              409,
              "SUPPLIES_REQUIRED",
              "Advanced Housekeeping requires logging the supplies used for this room before marking the task done. Switch to Simplified Operations in Settings if supply tracking is not needed.",
            );
          }
        }
      }

      let sql = `UPDATE housekeeping_tasks SET updated_at = NOW()`;
      const values: (string | null)[] = [];

      if (status) {
        values.push(status);
        sql += `, status = $${values.length}`;

        if (status === "completed") {
          sql += `, completed_at = NOW()`;
        } else {
          sql += `, completed_at = NULL`;
        }
      }

      if (assignedTo !== undefined) {
        values.push(assignedTo);
        sql += `, assigned_to = $${values.length}`;
      }

      if (notes !== undefined) {
        values.push(notes);
        sql += `, notes = $${values.length}`;
      }

      if (priority) {
        values.push(priority);
        sql += `, priority = $${values.length}`;
      }

      if ((status === "in_progress" || status === "completed") && assignedTo === undefined && /^[0-9a-f-]{36}$/i.test(auth.session.id)) {
        values.push(auth.session.id);
        sql += `, assigned_to = COALESCE(assigned_to, $${values.length}::uuid)`;
      }

      values.push(id);
      if (isHousekeepingOnly && /^[0-9a-f-]{36}$/i.test(auth.session.id)) {
        values.push(auth.session.id);
        sql += ` WHERE id = $${values.length - 1} AND (assigned_to IS NULL OR assigned_to = $${values.length}::uuid) RETURNING *`;
      } else {
        sql += ` WHERE id = $${values.length} RETURNING *`;
      }

      const result = await client.query(sql, values);
      if (result.rows.length === 0) {
        if (isHousekeepingOnly && /^[0-9a-f-]{36}$/i.test(auth.session.id)) {
          const ownerCheck = await client.query<{ assigned_to: string | null }>(
            `SELECT assigned_to FROM housekeeping_tasks WHERE id = $1 LIMIT 1`,
            [id],
          );
          if (ownerCheck.rows[0]?.assigned_to && ownerCheck.rows[0].assigned_to !== auth.session.id) {
            throw new SupplyDeductionError(
              403,
              "TASK_ASSIGNED_TO_OTHER",
              "This task is assigned to another housekeeper. Ask a manager to reassign it.",
            );
          }
        }
        throw new SupplyDeductionError(404, "TASK_NOT_FOUND", "Housekeeping task not found");
      }

      const updated = result.rows[0];
      const cleaningTypes = new Set(["cleaning", "room_cleaning", "turnover", "deep_cleaning"]);

      if (status === "completed" && cleaningTypes.has(String(updated.task_type || "cleaning")) && updated.room_id) {
        await client.query(
          `UPDATE rooms
           SET status = 'available', current_guest_id = NULL, updated_at = NOW()
           WHERE id = $1 AND is_active = true AND status IN ('dirty', 'cleaning')`,
          [updated.room_id],
        );
        await client.query(
          `INSERT INTO hotel_activity_ledger (event_type, entity_type, entity_id, room_id, amount, description, metadata)
           VALUES ('room_status_available', 'room', $1, $1, 0, $2, $3)`,
          [
            String(updated.room_id),
            `Room released as available after cleaning task ${updated.id} was completed`,
            JSON.stringify({ source: "housekeeping", taskId: updated.id }),
          ],
        );
      }

      await client.query(
        `INSERT INTO hotel_activity_ledger (event_type, entity_type, entity_id, room_id, amount, description, metadata)
         VALUES ($1, 'housekeeping_task', $2, $3, 0, $4, $5)`,
        [
          status ? `housekeeping_${status}` : "housekeeping_updated",
          String(updated.id),
          updated.room_id ?? null,
          `Housekeeping task ${updated.id} updated${status ? ` to ${status}` : ""}`,
          JSON.stringify({
            source: "hotel",
            status,
            assignedTo,
            priority,
            advancedMode,
            noSuppliesReason: noSuppliesReason?.trim() || null,
          }),
        ],
      );

      return updated;
    });

    if (status === "completed") {
      const creditActor = task.assigned_to || auth.session.id;
      if (creditActor) {
        const { recordWorkforcePerformanceEvent } = await import("@/lib/performance-service");
        await recordWorkforcePerformanceEvent({
          staffOrUserId: String(creditActor),
          sourceType: "housekeeping_task_completed",
          sourceId: String(task.id),
          points: 2,
          verifiedBy: auth.session.id,
          category: "Housekeeping",
          reason: `Completed room housekeeping task (${task.task_type || "cleaning"})`,
        }).catch(() => undefined);
      }
      if (inlineSupplies.length > 0) {
        await updateSystemState("inventory").catch(() => undefined);
        await publishRealtime("inventory.updated", "housekeeping").catch(() => undefined);
      }
    }

    return NextResponse.json(task);
  } catch (error) {
    if (error instanceof SupplyDeductionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("Error updating housekeeping task:", error);
    return NextResponse.json(
      { error: "Failed to update housekeeping task" },
      { status: 500 },
    );
  }
}
