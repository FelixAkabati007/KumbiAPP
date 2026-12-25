import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { activeFlagExpr } from "@/lib/db/user-sql";

// Get all housekeeping tasks
export async function GET(request: NextRequest) {
  try {
    const { error } = await requirePermission("housekeeping");
    if (error) return error;

    const searchParams = request.nextUrl.searchParams;
    const status = searchParams.get("status");
    const roomId = searchParams.get("roomId");
    const includeCompleted = searchParams.get("includeCompleted") === "true";

    let sql = `
      SELECT ht.*, r.room_number, u.name as assigned_to_name,
             COALESCE(sup.supplies_logged_count, 0)::int AS supplies_logged_count
      FROM housekeeping_tasks ht
      LEFT JOIN rooms r ON ht.room_id = r.id
      LEFT JOIN users u ON ht.assigned_to = u.id
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS supplies_logged_count
        FROM public.inventory_movements im
        WHERE im.source_type = 'housekeeping_usage'
          AND (im.source_id = ('hk-task:' || ht.id::text) OR im.metadata->>'taskId' = ht.id::text)
      ) sup ON true
    `;
    const params: (string | undefined)[] = [];
    const conditions: string[] = [];

    if (status) {
      conditions.push(`ht.status = $${params.length + 1}`);
      params.push(status);
    }

    if (roomId) {
      conditions.push(`ht.room_id = $${params.length + 1}`);
      params.push(roomId);
    }

    if (!includeCompleted && !status) {
      conditions.push("ht.status IN ('pending', 'in_progress')");
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    sql += ` ORDER BY ht.priority DESC, ht.created_at ASC LIMIT 500`;

    const result = await query(sql, params);
    return NextResponse.json(result.rows, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  } catch (error) {
    console.error("Error fetching housekeeping tasks:", error);
    return NextResponse.json(
      { error: "Failed to fetch housekeeping tasks" },
      { status: 500 }
    );
  }
}

// Create housekeeping task
export async function POST(request: NextRequest) {
  try {
    const { session, error } = await requirePermission("housekeeping");
    if (error) return error;
    if (!["admin", "manager", "hotelManager"].includes(session.role)) {
      return NextResponse.json({ error: "Only Admins, General Managers, and Hotel Managers can issue cleaning tasks" }, { status: 403 });
    }

    const { roomId, taskType, priority, assignedTo, notes } = await request.json();

    if (!roomId || !taskType) {
      return NextResponse.json(
        { error: "Room ID and task type are required" },
        { status: 400 }
      );
    }

    if (assignedTo) {
      const staffResult = await query(
        `SELECT u.id FROM users u WHERE u.id::text = $1::text AND u.role::text = 'housekeeping' AND ${activeFlagExpr("u")}`,
        [assignedTo],
      );
      if (staffResult.rowCount !== 1) {
        return NextResponse.json({ error: "Assigned account must be an active housekeeping user" }, { status: 400 });
      }
    }

    const { roomNumber: createdRoomNumber, task } = await transaction(async (client) => {
      const roomResult = await client.query<{ id: string; status: string; room_number: string }>(
        `SELECT id, status, room_number FROM rooms WHERE id = $1 AND is_active = true FOR UPDATE`,
        [roomId],
      );
      if (roomResult.rows[0]?.status !== "dirty") {
        throw new Error(roomResult.rows[0] ? "Cleaning tasks can only be created for dirty rooms" : "Room not found");
      }

      const activeTaskResult = await client.query(
        `SELECT id FROM housekeeping_tasks WHERE room_id = $1 AND task_type IN ('cleaning', 'room_cleaning', 'turnover', 'deep_cleaning') AND status IN ('pending', 'in_progress') LIMIT 1`,
        [roomId],
      );
      if (activeTaskResult.rowCount) {
        throw new Error("This room already has an active cleaning task");
      }

      await client.query(
        `UPDATE rooms SET status = 'cleaning', updated_at = NOW() WHERE id = $1`,
        [roomId],
      );

      const result = await client.query(
        `INSERT INTO housekeeping_tasks (room_id, task_type, priority, assigned_to, notes)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [roomId, taskType, priority || "normal", assignedTo || null, notes || null],
      );
      return { roomNumber: roomResult.rows[0].room_number || String(roomId), task: result.rows[0] };
    });
    const taskDedupeKey = `housekeeping_task:${String(task?.id ?? roomId)}`;
    await query(
      `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
       SELECT u.id, $1, $2, $3, $6::jsonb FROM users u
       WHERE (u.role::text IN ('admin', 'manager', 'hotelManager') OR u.id = $5)
         AND ${activeFlagExpr("u")}
         AND u.id <> $4
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.recipient_user_id::text = u.id::text
             AND n.type = $3
             AND n.metadata->>'dedupeKey' = $7::text
         )`,
      [
        `New cleaning task for Room ${createdRoomNumber}`,
        `${priority || "normal"} priority ${taskType.replace(/_/g, " ")} task assigned for Room ${createdRoomNumber}.`,
        "housekeeping",
        session.id,
        assignedTo || null,
        JSON.stringify({ dedupeKey: taskDedupeKey, roomId, roomNumber: createdRoomNumber, taskId: task?.id ?? null }),
        taskDedupeKey,
      ],
    );
    const { publishRealtime } = await import("@/lib/realtime");
    await publishRealtime("notifications.updated", String(task?.id ?? roomId)).catch(() => undefined);
    return NextResponse.json(task, { status: 201 });
  } catch (error) {
    console.error("Error creating housekeeping task:", error);
    const message = error instanceof Error ? error.message : "Failed to create housekeeping task";
    const status = message.includes("already has an active") || message.includes("only be created") ? 409 : message === "Room not found" ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
