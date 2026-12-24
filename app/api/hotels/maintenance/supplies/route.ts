import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { deductInventorySupplyLines, SupplyDeductionError } from "@/lib/supply-deduction";
import { publishRealtime } from "@/lib/realtime";
import { updateSystemState } from "@/lib/system-sync";

export const dynamic = "force-dynamic";

const maintenanceSupplySchema = z.object({
  ticketId: z.string().uuid("Select a valid maintenance ticket"),
  notes: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        inventoryId: z.string().uuid("Select a valid inventory supply item"),
        quantity: z.coerce.number().positive().finite().max(10000),
        unit: z.string().trim().max(32).optional().nullable(),
        notes: z.string().trim().max(300).optional().nullable(),
      }),
    )
    .min(1)
    .max(25),
});

async function requireMaintenanceOrOps() {
  let auth = await requirePermission("maintenance");
  if (auth.error) {
    auth = await requirePermission("operations");
  }
  return auth;
}

/**
 * GET /api/hotels/maintenance/supplies
 * Returns operational, maintenance, and shared non-food supplies (never supplier prices)
 * plus recent maintenance/Technical Operations stock deductions.
 */
export async function GET(request: NextRequest) {
  const access = await requireMaintenanceOrOps();
  if (access.error) return access.error;

  const ticketId = request.nextUrl.searchParams.get("ticketId")?.trim() || null;

  try {
    const [suppliesRes, movementsRes] = await Promise.all([
      query(
        `SELECT id, name, category, department_scope, quantity, unit,
                container_unit, quantity_per_container, reorder_level, last_updated
         FROM public.inventory
         WHERE COALESCE(department_scope, 'shared') IN ('operations', 'shared', 'hotel')
           AND (
             LOWER(COALESCE(department_scope, '')) = 'operations'
             OR LOWER(COALESCE(category, '')) IN ('supply', 'maintenance', 'equipment', 'spare_parts', 'cleaning')
           )
         ORDER BY
           CASE COALESCE(department_scope, 'shared')
             WHEN 'operations' THEN 0
             WHEN 'shared' THEN 1
             ELSE 2
           END,
           name ASC`,
      ),
      query(
        `SELECT im.id, im.inventory_id, i.name AS item_name, i.unit AS stock_unit,
                im.quantity_delta, im.source_type, im.source_id, im.reason, im.metadata, im.created_at,
                COALESCE(NULLIF(TRIM(u.name), ''), u.email) AS actor_name
         FROM public.inventory_movements im
         INNER JOIN public.inventory i ON i.id = im.inventory_id
         LEFT JOIN public.users u ON u.id = im.actor_id
         WHERE im.source_type = 'supply_issue'
           AND (
             LOWER(COALESCE(im.metadata->>'department', '')) IN ('technical operations', 'operations')
             OR NULLIF(im.metadata->>'taskId', '') IS NOT NULL
           )
           AND ($1::text IS NULL OR im.metadata->>'taskId' = $1::text)
         ORDER BY im.created_at DESC
         LIMIT 60`,
        [ticketId],
      ).catch(() => ({ rows: [] })),
    ]);

    return NextResponse.json(
      {
        supplies: suppliesRes.rows,
        recentMovements: movementsRes.rows,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Failed to fetch maintenance supplies:", error);
    return NextResponse.json({ error: "Failed to load maintenance supplies" }, { status: 500 });
  }
}

/**
 * POST /api/hotels/maintenance/supplies
 * Deducts in-house spare parts / operational supplies directly against an active maintenance ticket.
 */
export async function POST(request: NextRequest) {
  const access = await requireMaintenanceOrOps();
  if (access.error) return access.error;

  if (!["admin", "manager", "operationsManager", "hotelManager"].includes(access.session.role)) {
    return NextResponse.json(
      { error: "Only Operations Manager, Hotel Manager, General Manager, or Admin can deduct maintenance stock" },
      { status: 403 },
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = maintenanceSupplySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Enter valid supply deduction details" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const sourceId = randomUUID();

  try {
    const outcome = await transaction(async (client) => {
      const ticketRes = await client.query<{
        id: string;
        ticket_number: string;
        room_id: string | null;
        room_number: string | null;
        status: string;
      }>(
        `SELECT mt.id, mt.ticket_number, mt.room_id, rm.room_number, mt.status
         FROM public.maintenance_tickets mt
         LEFT JOIN public.rooms rm ON rm.id = mt.room_id
         WHERE mt.id = $1::uuid
         FOR UPDATE OF mt`,
        [data.ticketId],
      );

      const ticket = ticketRes.rows[0];
      if (!ticket) {
        throw new SupplyDeductionError(404, "TICKET_NOT_FOUND", "Maintenance ticket not found");
      }
      if (["resolved", "closed", "completed"].includes(ticket.status)) {
        throw new SupplyDeductionError(
          409,
          "TICKET_CLOSED",
          `Ticket ${ticket.ticket_number} is already ${ticket.status}. Reopen it before deducting parts.`,
        );
      }

      const reason =
        data.notes?.trim() ||
        `Parts / supplies issued for ${ticket.ticket_number}${ticket.room_number ? ` (Room ${ticket.room_number})` : ""}`;

      const deducted = await deductInventorySupplyLines(client, {
        session: access.session,
        sourceType: "supply_issue",
        sourceId,
        department: "Technical Operations",
        reason,
        lines: data.items.map((item) => ({
          inventoryId: item.inventoryId,
          quantity: item.quantity,
          unit: item.unit ?? null,
          notes: item.notes?.trim() || reason,
        })),
        allowedScopes: ["operations", "shared", "hotel"],
        roomId: ticket.room_id ?? null,
        roomNumber: ticket.room_number ?? null,
        taskId: ticket.id,
        recipientUserId: access.session.id,
        recipientName: access.session.name || access.session.email,
      });

      return { ticket, deducted };
    });

    await logAudit({
      performedBy: access.session.id,
      action: "MAINTENANCE_SUPPLY_DEDUCTED",
      entityType: "maintenance_ticket",
      entityId: outcome.ticket.id,
      details: {
        ticketNumber: outcome.ticket.ticket_number,
        deducted: outcome.deducted,
      },
      ipAddress: request.headers.get("x-forwarded-for") || "unknown",
    }).catch(() => undefined);

    await updateSystemState("inventory").catch(() => undefined);
    await publishRealtime("inventory.updated", outcome.ticket.id).catch(() => undefined);
    await publishRealtime("maintenance.updated", outcome.ticket.id).catch(() => undefined);

    return NextResponse.json(
      {
        ticketId: outcome.ticket.id,
        ticketNumber: outcome.ticket.ticket_number,
        deducted: outcome.deducted,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof SupplyDeductionError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("Failed to deduct maintenance supplies:", error);
    return NextResponse.json(
      { error: "Failed to deduct maintenance supplies" },
      { status: 500 },
    );
  }
}
