import { NextResponse } from "next/server";
import { requireSession } from "@/lib/api-auth";
import { getAuthoritativeNow, getPropertyTimeZone } from "@/lib/property-time";

export async function GET() {
  const access = await requireSession();
  if (access.error) return access.error;

  const now = await getAuthoritativeNow();
  return NextResponse.json({
    iso: now.toISOString(),
    timeZone: getPropertyTimeZone(),
    source: "aisense-public-datetime-api",
  }, { headers: { "Cache-Control": "no-store" } });
}
