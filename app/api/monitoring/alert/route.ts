import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { notifyAdminsAndGeneralManagers } from "@/lib/server-notifications";

const monitoringAlertSchema = z.object({
  level: z.enum(["error", "warning", "info"]).default("error"),
  message: z.string().trim().min(1).max(1000),
  context: z.record(z.unknown()).optional(),
});

/**
 * Receives client/service monitoring alerts (e.g. from TransactionLogger) and
 * persists an operational alert notification for Admins and General Managers.
 */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = monitoringAlertSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid monitoring alert payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { level, message, context } = parsed.data;
  const titlePrefix = level === "error" ? "Payment / System Alert" : "Operational Warning";

  try {
    await notifyAdminsAndGeneralManagers({
      title: titlePrefix,
      message,
      type: `monitoring_${level}`,
      url: "/finance",
      metadata: {
        level,
        reportedBy: session.id,
        reportedByRole: session.role,
        ...(context ?? {}),
      },
    });
  } catch (err) {
    console.warn("[monitoring/alert] Notification dispatch degraded:", err);
  }

  return NextResponse.json({ ok: true });
}
