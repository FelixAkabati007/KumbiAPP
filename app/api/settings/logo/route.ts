import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function serveFallbackLogo(etagMatches?: string | null) {
  const localPath = path.join(process.cwd(), "public", "logo.jpg");
  const buffer = await fs.readFile(localPath).catch(() => null);
  if (!buffer) {
    return new NextResponse(null, { status: 404 });
  }
  const etag = `"fallback-${crypto.createHash("sha1").update(buffer).digest("hex").slice(0, 12)}"`;
  if (etagMatches && etagMatches === etag) {
    return new NextResponse(null, { status: 304, headers: { ETag: etag } });
  }
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
      ETag: etag,
    },
  });
}

export async function GET(request: NextRequest) {
  const ifNoneMatch = request.headers.get("if-none-match");

  try {
    let logo: string | null | undefined = null;

    try {
      const profileRes = await query<{ logo: string | null }>(
        "SELECT logo FROM restaurant_profile WHERE id = 1 LIMIT 1",
      );
      logo = profileRes.rows[0]?.logo;
    } catch {
      // ignore and fall through to settings JSONB
    }

    if (!logo) {
      try {
        const settingsRes = await query<{ data: { account?: { logo?: string } } }>(
          "SELECT data FROM settings WHERE id = 1 LIMIT 1",
        );
        logo = settingsRes.rows[0]?.data?.account?.logo;
      } catch {
        // ignore
      }
    }

    if (!logo || !logo.trim()) {
      return await serveFallbackLogo(ifNoneMatch);
    }

    const trimmed = logo.trim();
    const etag = `"logo-${crypto.createHash("sha1").update(trimmed).digest("hex").slice(0, 16)}"`;
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
        },
      });
    }

    if (trimmed.startsWith("data:")) {
      const headerMatch = /^data:([^;,]+);base64,(.+)$/i.exec(trimmed);
      if (headerMatch) {
        const contentType = headerMatch[1] || "image/png";
        const body = Buffer.from(headerMatch[2], "base64");
        return new NextResponse(new Uint8Array(body), {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
            ETag: etag,
          },
        });
      }
    }

    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return NextResponse.redirect(trimmed, { status: 302 });
    }

    if (trimmed.startsWith("/")) {
      const cleanRel = trimmed.replace(/^\/+/, "");
      const candidate = path.resolve(process.cwd(), "public", cleanRel);
      const publicRoot = path.resolve(process.cwd(), "public");
      if (candidate.startsWith(publicRoot)) {
        const buf = await fs.readFile(candidate).catch(() => null);
        if (buf) {
          const ext = path.extname(candidate).toLowerCase();
          const mime =
            ext === ".png"
              ? "image/png"
              : ext === ".svg"
                ? "image/svg+xml"
                : ext === ".webp"
                  ? "image/webp"
                  : "image/jpeg";
          return new NextResponse(new Uint8Array(buf), {
            status: 200,
            headers: {
              "Content-Type": mime,
              "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
              ETag: etag,
            },
          });
        }
      }
    }

    return await serveFallbackLogo(ifNoneMatch);
  } catch (error) {
    console.error("Failed to serve settings logo:", error);
    return await serveFallbackLogo(ifNoneMatch);
  }
}
