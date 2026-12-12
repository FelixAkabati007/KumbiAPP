import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { query } from "@/lib/db";

interface SavedThemeRecord {
  id: string;
  name: string;
  config: Record<string, unknown>;
  updatedAt: string;
}

const themePayloadSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(80),
  config: z.record(z.unknown()),
});

async function readSettingsRow(): Promise<{ data: Record<string, unknown>; version: number }> {
  const current = await query<{ data: Record<string, unknown> | null; version: number | null }>(
    "SELECT data, version FROM settings WHERE id = 1",
  );
  return {
    data: current.rows[0]?.data || {},
    version: Number(current.rows[0]?.version || 1),
  };
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data } = await readSettingsRow();
  const themes = Array.isArray(data.customThemes) ? data.customThemes : [];
  return NextResponse.json(themes, { status: 200 });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session || !["admin", "manager"].includes(session.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = themePayloadSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid theme payload" }, { status: 400 });
  }

  const { data, version } = await readSettingsRow();
  const existing: SavedThemeRecord[] = Array.isArray(data.customThemes)
    ? (data.customThemes as SavedThemeRecord[])
    : [];

  const nextTheme: SavedThemeRecord = {
    id: parsed.data.id || `custom-${Date.now()}`,
    name: parsed.data.name,
    config: parsed.data.config,
    updatedAt: new Date().toISOString(),
  };

  const updatedThemes = [
    ...existing.filter((t) => t.id !== nextTheme.id && t.name !== nextTheme.name),
    nextTheme,
  ];
  const nextData = { ...data, customThemes: updatedThemes };

  await query(
    "UPDATE settings SET data = $1::jsonb, version = $2, updated_at = NOW() WHERE id = 1",
    [JSON.stringify(nextData), version + 1],
  );

  return NextResponse.json({ ok: true, theme: nextTheme, themes: updatedThemes }, { status: 200 });
}

export async function PATCH(request: Request) {
  return POST(request);
}
