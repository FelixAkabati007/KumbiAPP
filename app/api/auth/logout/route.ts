import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { clearSessionData } from "@/lib/session-manager";

export async function POST() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get("session_token")?.value;
  if (sessionToken) {
    await clearSessionData(sessionToken).catch(() => {});
  }
  cookieStore.delete("auth_token");
  cookieStore.delete("session_token");
  return NextResponse.json({ success: true });
}
