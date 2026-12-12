import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { checkConnection } from "@/lib/db";

const counters = {
  requests: 0,
};

export async function GET() {
  const { error } = await requireRole("admin", "manager");
  if (error) return error;

  counters.requests += 1;
  const dbHealthy = await checkConnection().catch(() => false);

  return NextResponse.json({
    requests: counters.requests,
    dbHealthy,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
}
