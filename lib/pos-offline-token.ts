import jwt from "jsonwebtoken";
import { getJwtSecret } from "@/lib/auth";

type OfflineSyncTokenPayload = {
  purpose: "pos_offline_sync";
  userId: string;
  role: string;
};

/**
 * Issues a signed 24-hour authority token while online so authenticated POS staff
 * can replay legitimate queued offline orders when connectivity returns.
 */
export function createOfflineSyncToken(user: {
  id: string;
  role: string;
}): string {
  return jwt.sign(
    {
      purpose: "pos_offline_sync",
      userId: String(user.id),
      role: String(user.role),
    } satisfies OfflineSyncTokenPayload,
    getJwtSecret(),
    { expiresIn: "24h" },
  );
}

/**
 * Verifies a signed offline-sync authority token and ensures it belongs to the active session user.
 */
export function verifyOfflineSyncToken(
  token: unknown,
  expectedUserId?: string | null,
): { userId: string; role: string } | null {
  if (typeof token !== "string" || !token.trim()) return null;
  try {
    const decoded = jwt.verify(token.trim(), getJwtSecret()) as Partial<OfflineSyncTokenPayload>;
    if (decoded?.purpose !== "pos_offline_sync" || !decoded.userId || !decoded.role) {
      return null;
    }
    if (expectedUserId && String(decoded.userId) !== String(expectedUserId)) {
      return null;
    }
    return {
      userId: String(decoded.userId),
      role: String(decoded.role),
    };
  } catch {
    return null;
  }
}
