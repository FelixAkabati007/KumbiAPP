import { NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { z } from "zod";
import { requirePermission } from "@/lib/api-auth";
import { publishRealtime } from "@/lib/realtime";

// Validation schema
const updateItemSchema = z.object({
  status: z.enum(["pending", "preparing", "ready", "served"]),
});

function deriveParentOrderStatus(statuses: string[]): "pending" | "in-progress" | "ready" | "completed" {
  if (statuses.length === 0) return "pending";
  if (statuses.every((s) => s === "served")) return "completed";
  if (statuses.every((s) => s === "ready" || s === "served")) return "ready";
  if (statuses.some((s) => s === "preparing" || s === "ready" || s === "served")) return "in-progress";
  return "pending";
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { session, error } = await requirePermission("orderBoard");
    if (error) return error;

    const { id } = await params;
    const body = await req.json();

    // Validate input
    const validationResult = updateItemSchema.safeParse(body);
    if (!validationResult.success) {
      console.error("Validation failed:", validationResult.error);
      return NextResponse.json(
        { error: "Invalid status value" },
        { status: 400 }
      );
    }

    const { status } = validationResult.data;

    const syncResult = await transaction(async (client) => {
      const result = await client.query(
        `UPDATE kitchen_orderitems
         SET status = $1
         WHERE id = $2
         RETURNING *`,
        [status, id],
      );

      if (!result.rows || result.rows.length === 0) {
        return null;
      }

      const updatedItem = result.rows[0];
      let nextOrderStatus: string | undefined;
      let orderNumber: string | undefined;
      let transitionedToReady = false;

      if (updatedItem.kitchenorderid) {
        const orderRow = await client.query(
          `SELECT id, status, ordernumber FROM kitchenorders WHERE id = $1 FOR UPDATE`,
          [updatedItem.kitchenorderid],
        );
        const parentOrder = orderRow.rows[0];
        orderNumber = parentOrder?.ordernumber ? String(parentOrder.ordernumber) : undefined;
        const siblingRows = await client.query(
          `SELECT status FROM kitchen_orderitems WHERE kitchenorderid = $1`,
          [updatedItem.kitchenorderid],
        );
        const derivedStatus = deriveParentOrderStatus(
          siblingRows.rows.map((r) => String(r.status || "pending").toLowerCase()),
        );

        if (parentOrder && parentOrder.status !== "cancelled") {
          nextOrderStatus = parentOrder.status === "completed" && derivedStatus !== "completed"
            ? "completed"
            : derivedStatus;
          if (nextOrderStatus === "ready" && parentOrder.status !== "ready" && parentOrder.status !== "completed") {
            transitionedToReady = true;
          }
          await client.query(
            `UPDATE kitchenorders
             SET status = $1, updated_at = NOW()
             WHERE id = $2`,
            [nextOrderStatus, updatedItem.kitchenorderid],
          );
        }
      }

      return { updatedItem, nextOrderStatus, orderNumber, transitionedToReady };
    });

    if (!syncResult) {
      console.warn(`[API] Order item ${id} not found in database`);
      return NextResponse.json({ error: "Item not found" }, { status: 404 });
    }

    const { updatedItem, nextOrderStatus, orderNumber, transitionedToReady } = syncResult;

    if (
      transitionedToReady &&
      updatedItem.kitchenorderid &&
      ["kitchen", "restaurantManager", "manager", "generalManager"].includes(session.role)
    ) {
      const { recordWorkforcePerformanceEvent } = await import("@/lib/performance-service");
      await recordWorkforcePerformanceEvent({
        staffOrUserId: String(session.id),
        sourceType: "kitchen_order_prepared",
        sourceId: String(updatedItem.kitchenorderid),
        points: 1,
        verifiedBy: session.id,
        category: "Kitchen Production",
        reason: `Prepared order #${orderNumber || updatedItem.kitchenorderid}`,
      }).catch(() => undefined);
    }

    if (updatedItem.kitchenorderid) {
      await publishRealtime("orders.updated", String(updatedItem.kitchenorderid));
    }

    return NextResponse.json({
      success: true,
      item: updatedItem,
      orderStatus: nextOrderStatus,
    });
  } catch (error) {
    console.error("[API] Failed to update order item:", error);
    return NextResponse.json(
      {
        error: "Failed to update order item",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
