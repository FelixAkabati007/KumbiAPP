import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { query, transaction } from "@/lib/db";
import { requirePermission } from "@/lib/api-auth";
import { logAudit } from "@/lib/audit";
import { deductInventorySupplyLines, SupplyDeductionError } from "@/lib/supply-deduction";
import { updateSystemState } from "@/lib/system-sync";
import { publishRealtime } from "@/lib/realtime";

const ISSUE_MANAGEMENT_ROLES = new Set([
  "admin",
  "manager",
  "restaurantManager",
  "hotelManager",
  "operationsManager",
]);

const ROLE_ALLOWED_ISSUE_DEPARTMENTS: Record<string, Set<string>> = {
  kitchen: new Set(["Kitchen"]),
  housekeeping: new Set(["Housekeeping", "Laundry"]),
  frontDesk: new Set(["Housekeeping", "Laundry", "Front Desk / Rooms"]),
  restaurantFrontDesk: new Set(["Kitchen"]),
};

const EXCLUDED_ISSUE_DEPARTMENTS = new Set([
  "Housekeeping",
  "Laundry",
  "Front Desk / Rooms",
  "Technical Operations",
  "General",
]);

const issueSchema = z.object({
  quantity: z.coerce.number().positive().finite().max(100000),
  unit: z.string().trim().max(32).optional().nullable(),
  department: z.enum(["Housekeeping", "Laundry", "Kitchen", "Front Desk / Rooms", "Technical Operations", "General"]),
  recipientName: z.string().trim().min(1, "Enter who received the issued stock").max(160),
  recipientUserId: z.string().uuid().optional().nullable(),
  roomNumber: z.string().trim().max(32).optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
});

/**
 * POST /api/inventory/[id]/issue
 * Issues / deducts Kitchen-eligible stock from Inventory to Kitchen
 * atomically with unit conversion, negative-stock guard, and movement/event logging.
 * Hotel and Technical Operations departments deduct directly from their own workspaces.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const access = await requirePermission("inventory");
  if (access.error) return access.error;

  const { id } = await params;
  const rawBody = await req.json().catch(() => null);
  const parsed = issueSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Enter valid issue details" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const role = access.session.role;
  if (!ISSUE_MANAGEMENT_ROLES.has(role)) {
    const allowedDepts = ROLE_ALLOWED_ISSUE_DEPARTMENTS[role];
    if (!allowedDepts || !allowedDepts.has(data.department)) {
      return NextResponse.json(
        { error: `Forbidden: your role (${role}) cannot issue stock to ${data.department}.` },
        { status: 403 },
      );
    }
  }

  if (EXCLUDED_ISSUE_DEPARTMENTS.has(data.department)) {
    const itemRes = await query<{ category: string | null }>(
      `SELECT category FROM public.inventory WHERE id = $1::uuid LIMIT 1`,
      [id],
    ).catch(() => ({ rows: [] as Array<{ category: string | null }> }));
    const itemCategory = String(itemRes.rows[0]?.category || "").trim().toLowerCase();
    const targetWorkspace =
      data.department === "Technical Operations"
        ? "Maintenance → Parts & Supplies"
        : "Housekeeping → Room Supplies & Kits";

    if (itemCategory === "ingredient" || itemCategory === "beverage") {
      return NextResponse.json(
        {
          error: `Ingredients and beverages are not allowed to be issued to ${data.department}. Deduct scoped supplies directly from ${targetWorkspace}.`,
          code: "INGREDIENT_NOT_ALLOWED",
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        error: `Direct Inventory stock issuance to ${data.department} is disabled to prevent duplicate deductions. Deduct supplies directly inside ${targetWorkspace}.`,
        code: "DEPARTMENT_SELF_DEDUCTS",
      },
      { status: 400 },
    );
  }

  const sourceId = randomUUID();
  const reasonText =
    data.reason?.trim() ||
    `Issued to ${data.department} (Received by ${data.recipientName}${data.roomNumber ? ` · Room ${data.roomNumber}` : ""})`;

  try {
    const deducted = await transaction(async (client) => {
      return deductInventorySupplyLines(client, {
        session: access.session,
        sourceType: "supply_issue",
        sourceId,
        department: data.department,
        reason: reasonText,
        lines: [{ inventoryId: id, quantity: data.quantity, unit: data.unit ?? null, notes: reasonText }],
        allowedScopes: ["kitchen", "restaurant", "shared"],
        roomNumber: data.roomNumber ?? null,
        recipientUserId: data.recipientUserId ?? null,
        recipientName: data.recipientName,
      });
    });

    await logAudit({
      performedBy: access.session.id,
      action: "ISSUE_INVENTORY_SUPPLY",
      entityType: "INVENTORY",
      entityId: id,
      details: {
        department: data.department,
        recipientName: data.recipientName,
        roomNumber: data.roomNumber ?? null,
        summary: deducted[0],
      },
      ipAddress: req.headers.get("x-forwarded-for") || "unknown",
    });

    await updateSystemState("inventory").catch(() => undefined);
    await publishRealtime("inventory.updated", id).catch(() => undefined);
    await publishRealtime("notifications.updated", id).catch(() => undefined);

    return NextResponse.json({ issued: deducted[0] }, { status: 201 });
  } catch (error) {
    if (error instanceof SupplyDeductionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("Failed to issue inventory supply:", error);
    return NextResponse.json({ error: "Failed to issue inventory stock" }, { status: 500 });
  }
}
