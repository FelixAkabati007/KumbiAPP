import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { getDatabaseBlob } from "@/lib/blob-storage";
import { API_PERMISSIONS, rolesWithAnySection, type UserRole } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MENU_BLOB_ROLES: UserRole[] = rolesWithAnySection("menu", "pos", "kitchen", "orderBoard");
const INVENTORY_BLOB_ROLES: UserRole[] = rolesWithAnySection("inventory");
const MAINTENANCE_EVIDENCE_BLOB_ROLES: UserRole[] = rolesWithAnySection("operations", "finance");
const DEFAULT_BLOB_ROLES: UserRole[] = ["admin", "manager", "hotelManager", "restaurantManager"];

function getAllowedRolesForBlobPathname(pathname: string): UserRole[] {
  if (pathname.startsWith("menu-items/")) {
    return MENU_BLOB_ROLES;
  }
  if (pathname.startsWith("inventory-evidence/")) {
    return INVENTORY_BLOB_ROLES;
  }
  if (pathname.startsWith("maintenance-evidence/") || pathname.startsWith("expense-evidence/")) {
    return MAINTENANCE_EVIDENCE_BLOB_ROLES;
  }
  return DEFAULT_BLOB_ROLES;
}

export async function GET(request: NextRequest | Request) {
  try {
    const access = await requireRole(...API_PERMISSIONS["/api/blob"]);
    if (access.error) return access.error;

    const searchParams =
      "nextUrl" in request && request.nextUrl
        ? request.nextUrl.searchParams
        : new URL(request.url).searchParams;
    const rawPathname = searchParams.get("pathname");
    const pathname = rawPathname?.trim().replace(/^\/+/, "");
    if (!pathname) {
      return NextResponse.json({ error: "Missing pathname parameter" }, { status: 400 });
    }
    if (pathname.split("/").some((segment) => segment === "..")) {
      return NextResponse.json({ error: "Invalid pathname parameter" }, { status: 400 });
    }

    const prefixAllowedRoles = getAllowedRolesForBlobPathname(pathname);
    if (!prefixAllowedRoles.includes(access.session.role as UserRole)) {
      return NextResponse.json({ error: "Forbidden: insufficient role" }, { status: 403 });
    }

    const blob = await getDatabaseBlob(pathname);
    if (!blob || !blob.data) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    const ifNoneMatch = request.headers.get("if-none-match");
    if (ifNoneMatch && ifNoneMatch === blob.etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: blob.etag,
          Vary: "Cookie",
          "Cache-Control": "private, max-age=31536000, immutable",
        },
      });
    }

    return new NextResponse(new Uint8Array(blob.data), {
      status: 200,
      headers: {
        "Content-Type": blob.contentType || "application/octet-stream",
        "Content-Length": String(blob.size),
        ETag: blob.etag,
        Vary: "Cookie",
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  } catch (error) {
    console.error("Error serving blob from database:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
