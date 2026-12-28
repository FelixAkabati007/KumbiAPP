import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { buildOrderPrepSheet } from "@/lib/kitchen-prep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { error } = await requirePermission("orderBoard");
    if (error) return error;

    const { id } = await params;
    const sheet = await buildOrderPrepSheet(id);
    if (!sheet) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    return NextResponse.json(sheet);
  } catch (error) {
    console.error("Failed to build kitchen prep sheet:", error);
    return NextResponse.json(
      { error: "Failed to build kitchen prep sheet" },
      { status: 500 },
    );
  }
}
