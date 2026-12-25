import { NextResponse } from "next/server";
import { requireSession } from "@/lib/api-auth";
import { hasPermission, isAdmin, type UserRole } from "@/lib/roles";
import { canonicalizeReceipt } from "@/lib/canonical-receipts";
import { upsertCanonicalReceipt } from "@/lib/server/canonical-receipts-repository";

function isRoleAllowedForReceiptSource(role: UserRole, source: string): boolean {
  if (isAdmin(role) || role === "manager" || hasPermission(role, "finance")) return true;
  if (["waiterWaitress", "restaurantFrontDesk", "staff"].includes(role)) {
    return source === "restaurant";
  }
  switch (source) {
    case "restaurant":
      return hasPermission(role, "pos") || hasPermission(role, "receipt");
    case "hotel":
      return hasPermission(role, "checkIn") || hasPermission(role, "checkOut") || hasPermission(role, "guestFolio");
    case "event":
    case "shared_event":
      return hasPermission(role, "events");
    case "gym":
      return hasPermission(role, "gym");
    default:
      return hasPermission(role, "receipt");
  }
}

export async function POST(request: Request) {
  const auth = await requireSession();
  if (auth.error) return auth.error;
  const role = auth.session.role as UserRole;
  const canPersistReceipt =
    isAdmin(role) ||
    ["manager", "hotelManager", "restaurantManager", "frontDesk", "staff"].includes(role) ||
    hasPermission(role, "receipt") ||
    hasPermission(role, "pos") ||
    hasPermission(role, "finance") ||
    hasPermission(role, "guestFolio") ||
    hasPermission(role, "gym") ||
    hasPermission(role, "events");
  if (!canPersistReceipt) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await request.json();
    const identity = body?.identity ?? body;
    if (!identity?.entityId || !identity?.receiptNumber) {
      return NextResponse.json({ error: "entityId and receiptNumber are required" }, { status: 400 });
    }
    const receipt = canonicalizeReceipt({
      ...identity,
      printMethod: body.printMethod ?? identity.printMethod,
      payload: body.payload ?? {},
    });
    if (!isRoleAllowedForReceiptSource(role, receipt.identity.source)) {
      return NextResponse.json(
        { error: `Forbidden: role "${role}" cannot persist ${receipt.identity.source} receipts.` },
        { status: 403 },
      );
    }
    const result = await upsertCanonicalReceipt({ ...receipt.identity, printMethod: receipt.printMethod, payload: receipt.payload, requestedBy: auth.session.id });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error("[v0] canonical receipt persistence failed", error);
    return NextResponse.json({ error: "Unable to persist canonical receipt" }, { status: 500 });
  }
}
