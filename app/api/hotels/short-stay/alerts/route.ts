import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { dispatchShortStayAlerts } from "@/lib/hotels/short-stay-alerts";

export const dynamic = "force-dynamic";

export async function POST() {
  const access = await requirePermission("checkIn");
  if (access.error) return access.error;

  try {
    const authoritativeNow = await getCanonicalTransactionTimestamp();
    const result = await dispatchShortStayAlerts({
      referenceTimestamp: authoritativeNow,
    });
    return NextResponse.json(
      { ...result, authoritativeNow },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Failed to evaluate short-stay alerts:", error);
    return NextResponse.json(
      { error: "Failed to check short-stay timers" },
      { status: 500 },
    );
  }
}
