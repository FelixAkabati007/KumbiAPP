import { NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { publishRealtime } from "@/lib/realtime";
import { toSafeUuid } from "@/lib/pos-order-inventory";
import { buildInventoryCostPriceSql } from "@/lib/inventory-cost";

const VALID_ORDER_STATUSES = new Set([
  "pending",
  "in-progress",
  "preparing",
  "ready",
  "completed",
  "cancelled",
]);
const ORDER_CANCELLATION_ROLES = new Set(["admin", "manager", "restaurantManager"]);

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { session, error } = await requirePermission("orderBoard");
    if (error) return error;

    const { id } = await params;
    const body = await req.json();
    const { status, priority, chefNotes, batchItemStatus } = body;

    let normalizedBatchItemStatus: "preparing" | "ready" | undefined;
    if (batchItemStatus !== undefined) {
      const candidate = String(batchItemStatus).trim().toLowerCase();
      if (candidate !== "preparing" && candidate !== "ready") {
        return NextResponse.json(
          { error: `Invalid batchItemStatus: ${String(batchItemStatus)}` },
          { status: 400 },
        );
      }
      normalizedBatchItemStatus = candidate;
    }

    let normalizedStatus: string | undefined;
    if (status !== undefined) {
      normalizedStatus = String(status).trim().toLowerCase();
      if (!VALID_ORDER_STATUSES.has(normalizedStatus)) {
        return NextResponse.json(
          { error: `Invalid order status: ${String(status)}` },
          { status: 400 },
        );
      }
      if (normalizedStatus === "cancelled" && !ORDER_CANCELLATION_ROLES.has(session.role)) {
        return NextResponse.json(
          { error: "Only administrators or restaurant/general managers can cancel orders and reverse stock/ledger entries." },
          { status: 403 },
        );
      }
    } else if (normalizedBatchItemStatus) {
      normalizedStatus = normalizedBatchItemStatus === "preparing" ? "in-progress" : "ready";
    }

    const updates: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;

    if (normalizedStatus) {
      updates.push(`status = $${paramIndex++}`);
      values.push(normalizedStatus);
    }
    if (priority) {
      updates.push(`priority = $${paramIndex++}`);
      values.push(priority);
    }
    if (chefNotes !== undefined) {
      updates.push(`chefnotes = $${paramIndex++}`);
      values.push(chefNotes);
    }

    if (updates.length === 0) {
      return NextResponse.json({ message: "No updates provided" });
    }

    updates.push(`updated_at = timezone('utc', now())`);
    values.push(id);

    const queryText = `
      UPDATE kitchenorders
      SET ${updates.join(", ")}
      WHERE id = $${paramIndex}
      RETURNING *
    `;

    let inventoryReversed = false;

    const updatedOrder = await transaction(async (client) => {
      // Check current order state before applying update
      const existingRes = await client.query(
        `SELECT id, ordernumber, status FROM kitchenorders WHERE id = $1 FOR UPDATE`,
        [id],
      );

      if (!existingRes.rows || existingRes.rows.length === 0) {
        return null;
      }

      const previousOrder = existingRes.rows[0];
      if (normalizedBatchItemStatus && previousOrder.status !== "cancelled") {
        if (normalizedBatchItemStatus === "preparing") {
          await client.query(
            `UPDATE kitchen_orderitems
             SET status = 'preparing'
             WHERE kitchenorderid = $1 AND (status IS NULL OR status = 'pending')`,
            [id],
          );
        } else {
          await client.query(
            `UPDATE kitchen_orderitems
             SET status = 'ready'
             WHERE kitchenorderid = $1 AND (status IS NULL OR status IN ('pending', 'preparing'))`,
            [id],
          );
        }
      }
      const result = await client.query(queryText, values);
      const orderRow = result.rows[0];

      // If transitioning to 'cancelled' from a non-cancelled state, atomically reverse stock deductions
      if (normalizedStatus === "cancelled" && previousOrder.status !== "cancelled") {
        const movementsRes = await client.query(
          `SELECT id, inventory_id, menu_item_id, quantity_delta
           FROM inventory_movements
           WHERE (order_id::text = $1::text OR source_id = $2::text)
             AND LOWER(movement_type) = 'sale'
             AND NOT EXISTS (
               SELECT 1 FROM inventory_movements rev
               WHERE (rev.order_id::text = $1::text OR rev.source_id = $2::text)
                 AND LOWER(rev.movement_type) IN ('return', 'reversal', 'cancellation_reversal')
             )`,
          [id, previousOrder.ordernumber || ""],
        );

        for (const mov of movementsRes.rows) {
          const restoreQty = Math.abs(Number(mov.quantity_delta || 0));
          if (restoreQty > 0 && mov.inventory_id) {
            await client.query(
              `UPDATE inventory
               SET quantity = quantity + $1,
                   container_count = CASE
                     WHEN COALESCE(quantity_per_container, 0) > 0 THEN ROUND((quantity + $1::numeric) / quantity_per_container, 4)
                     ELSE container_count
                   END,
                   cost_price = ${buildInventoryCostPriceSql("(quantity + $1::numeric)")},
                   last_updated = NOW()
               WHERE id = $2`,
              [restoreQty, mov.inventory_id],
            );
            await client.query(
              `INSERT INTO inventory_movements (
                 inventory_id, menu_item_id, quantity_delta, movement_type,
                 source_type, source_id, order_id, reason, actor_id
               ) VALUES ($1, $2, $3, 'return', 'order_cancellation', $4, $5, $6, $7)`,
              [
                mov.inventory_id,
                toSafeUuid(mov.menu_item_id),
                restoreQty,
                previousOrder.ordernumber || String(id),
                id,
                `Automatic stock restoration for cancelled order ${previousOrder.ordernumber || id}`,
                toSafeUuid(session.id),
              ],
            );
            inventoryReversed = true;
          }
        }

        // Mark canonical financial ledger entry as cancelled if present
        await client.query(
          `UPDATE canonical_financial_ledger
           SET status = 'cancelled', updated_at = NOW()
           WHERE entity_id = $1 OR event_key = $2`,
          [String(id), `pos-order:${previousOrder.ordernumber || ""}`],
        );
      }

      return orderRow;
    });

    if (!updatedOrder) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const normalizedRole = session.role;
    const isKitchenCredit =
      normalizedRole !== "admin" &&
      (normalizedStatus === "ready" ||
        (normalizedStatus === "completed" &&
          ["kitchen", "restaurantManager", "manager", "generalManager"].includes(normalizedRole)));
    if (isKitchenCredit) {
      const { recordWorkforcePerformanceEvent } = await import("@/lib/performance-service");
      await recordWorkforcePerformanceEvent({
        staffOrUserId: String(session.id),
        sourceType: "kitchen_order_prepared",
        sourceId: String(id),
        points: 1,
        verifiedBy: session.id,
        category: "Kitchen Production",
        reason: `Prepared order #${updatedOrder.ordernumber || id}`,
      }).catch(() => undefined);
    }

    await publishRealtime("orders.updated", String(id));
    if (normalizedStatus === "cancelled") {
      await logAudit({
        performedBy: session.id,
        action: "CANCEL_ORDER",
        entityType: "ORDER",
        entityId: String(id),
        details: {
          orderNumber: updatedOrder.ordernumber ?? null,
          inventoryReversed,
        },
        ipAddress: req.headers.get("x-forwarded-for") || "unknown",
      }).catch(() => undefined);
    }
    if (inventoryReversed) {
      await publishRealtime("inventory.updated", String(id));
      await publishRealtime("finance.updated", String(id));
    }

    return NextResponse.json({
      success: true,
      order: updatedOrder,
      inventoryReversed,
    });
  } catch (error) {
    console.error("Failed to update order:", error);
    return NextResponse.json(
      { error: "Failed to update order" },
      { status: 500 },
    );
  }
}
