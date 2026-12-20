import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { putBlob } from "@/lib/blob-storage";

const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;

export async function POST(request: Request) {
  let auth = await requirePermission("maintenance");
  if (auth.error) {
    auth = await requirePermission("operations");
    if (auth.error) {
      auth = await requirePermission("finance");
      if (auth.error) return auth.error;
    }
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Select a quote, receipt, or repair photo file" }, { status: 400 });
    }

    const ext = ALLOWED_TYPES[file.type];
    if (!ext) {
      return NextResponse.json(
        { error: "Only JPG, PNG, WebP images or PDF files are accepted" },
        { status: 400 },
      );
    }

    if (file.size <= 0 || file.size > MAX_EVIDENCE_BYTES) {
      return NextResponse.json(
        { error: "Attachment must be between 1 byte and 5 MB" },
        { status: 400 },
      );
    }

    const kind = String(formData.get("kind") || "evidence").replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "evidence";
    const pathname = `maintenance-evidence/${kind}-${Date.now()}-${randomUUID()}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    const uploaded = await putBlob(pathname, buffer, {
      contentType: file.type,
      access: "private",
    });

    return NextResponse.json({
      url: uploaded.url,
      pathname: uploaded.pathname,
      contentType: file.type,
      size: file.size,
    });
  } catch (error) {
    console.error("Failed to upload maintenance evidence:", error);
    return NextResponse.json({ error: "Failed to upload evidence attachment" }, { status: 500 });
  }
}
