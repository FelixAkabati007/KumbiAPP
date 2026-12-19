import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { API_PERMISSIONS } from "@/lib/roles";
import { INVENTORY_UNIT_CATEGORIES } from "@/lib/inventory-units";

export interface ApiUnitEntry {
  value: string;
  label: string;
  aliases: string[];
  description?: string;
}

export async function GET() {
  const access = await requireRole(...API_PERMISSIONS["/api/units"]);
  if (access.error) return access.error;

  return NextResponse.json(INVENTORY_UNIT_CATEGORIES);
}
