import { NextResponse } from "next/server";
import { requireFinanceAccess } from "@/lib/api-auth";

export async function GET() {
  const access = await requireFinanceAccess({ allowManagerReadOnly: true });
  if (access.error) return access.error;

  const readOnlyOversight = Boolean(access.readOnlyOversight);
  return NextResponse.json({
    role: access.session.role,
    actingAuthority: Boolean(access.actingAuthority),
    readOnlyOversight,
    authorityLabel: readOnlyOversight
      ? "General Manager Oversight (Read-Only)"
      : access.actingAuthority
        ? "Acting Finance Authority"
        : access.session.role === "finance"
          ? "Finance Manager / CFO"
          : "Administrator Oversight",
  });
}
