import { NextResponse } from "next/server";
import { checkDatabaseHealth } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const dbHealthy = await checkDatabaseHealth().catch(() => false);
  const strict = new URL(req.url).searchParams.get("strict") === "1";

  return NextResponse.json(
    {
      status: dbHealthy ? "ok" : "degraded",
      database: dbHealthy ? "connected" : "unavailable",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      env: process.env.NODE_ENV,
    },
    { status: strict && !dbHealthy ? 503 : 200 },
  );
}
