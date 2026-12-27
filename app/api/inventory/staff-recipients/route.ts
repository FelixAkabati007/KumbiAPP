import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { listInventoryStaffRecipients } from "@/lib/inventory-staff-recipients";

export const dynamic = "force-dynamic";

export async function GET() {
  const access = await requirePermission("inventory");
  if (access.error) return access.error;

  try {
    const staff = await listInventoryStaffRecipients();
    return NextResponse.json(
      { staff },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      },
    );
  } catch (error) {
    console.error("[inventory/staff-recipients GET] Failed to load staff:", error);
    return NextResponse.json(
      { error: "Failed to load department staff directory" },
      { status: 500 },
    );
  }
}
