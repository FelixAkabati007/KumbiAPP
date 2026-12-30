import { NextResponse } from "next/server";
import { transaction } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { updateSystemState } from "@/lib/system-sync";
import { publishRealtime } from "@/lib/realtime";

export async function POST(req: Request) {
  try {
    const access = await requireRole("admin");
    if (access.error) return access.error;
    const session = access.session;

    const resetSummary = await transaction(async (client) => {
      const beforeRes = await client.query<{
        total_items: string;
        previous_total_quantity: string;
        previous_total_cost: string;
      }>(
        `SELECT COUNT(*)::text AS total_items,
                COALESCE(SUM(quantity), 0)::text AS previous_total_quantity,
                COALESCE(SUM(cost_price), 0)::text AS previous_total_cost
         FROM inventory`,
      );

      const updatedRes = await client.query<{ id: string }>(
        `UPDATE inventory
         SET quantity = 0,
             container_count = 0,
             cost_price = 0,
             cost_per_container = 0,
             cost_per_item = 0,
             selling_price = CASE WHEN selling_price IS NOT NULL THEN 0 ELSE NULL END,
             last_updated = NOW()
         RETURNING id`,
      );

      const beforeRow = beforeRes.rows[0];
      return {
        resetCount: updatedRes.rowCount ?? updatedRes.rows.length,
        totalItems: Number(beforeRow?.total_items ?? 0),
        previousTotalQuantity: Number(beforeRow?.previous_total_quantity ?? 0),
        previousTotalCost: Number(beforeRow?.previous_total_cost ?? 0),
      };
    });

    await updateSystemState("menu");
    await publishRealtime("inventory.updated", "bulk-reset");

    await logAudit({
      action: "RESET_INVENTORY_PRICES_AND_UNITS",
      entityType: "INVENTORY",
      details: {
        actor: {
          id: session.id,
          email: session.email,
          role: session.role,
        },
        resetFields: [
          "quantity",
          "container_count",
          "cost_price",
          "cost_per_container",
          "cost_per_item",
          "selling_price",
        ],
        resetCount: resetSummary.resetCount,
        previousTotalQuantity: resetSummary.previousTotalQuantity,
        previousTotalCost: resetSummary.previousTotalCost,
      },
      performedBy: session.id,
      ipAddress: req.headers.get("x-forwarded-for") || "unknown",
    });

    return NextResponse.json({
      success: true,
      resetCount: resetSummary.resetCount,
    });
  } catch (error) {
    console.error("Reset Inventory Prices and Units failed:", error);
    return NextResponse.json(
      { error: "Failed to reset inventory prices and units" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
