/**
 * Shared PostgreSQL / Neon availability and quota error classifiers used by
 * authentication and public endpoints so database outages fail closed with
 * clear HTTP 503 responses instead of opaque HTTP 500 errors.
 */

export function isDatabaseQuotaError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : String((err as { message?: unknown })?.message ?? err ?? "").toLowerCase();
  return (
    msg.includes("exceeded the quota") ||
    msg.includes("exceeded the compute time quota") ||
    msg.includes("exceeded the data transfer quota") ||
    msg.includes("compute time limit") ||
    msg.includes("project size limit")
  );
}

export function isDatabaseUnavailableError(err: unknown): boolean {
  if (isDatabaseQuotaError(err)) return true;
  const pgErr = err as { code?: string; message?: string };
  const msg = String(pgErr?.message ?? "").toLowerCase();
  return (
    pgErr?.code === "57P01" ||
    pgErr?.code === "57P02" ||
    pgErr?.code === "57P03" ||
    pgErr?.code === "08001" ||
    pgErr?.code === "08003" ||
    pgErr?.code === "08006" ||
    msg.includes("neon database connection string is not defined") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("connection terminated") ||
    msg.includes("timeout")
  );
}

export function getDatabaseUnavailablePayload(
  err: unknown,
): { error: string; code: "database_quota_exceeded" | "database_unavailable"; status: 503 } | null {
  if (isDatabaseQuotaError(err)) {
    return {
      error: "Database quota has been exceeded. This service is temporarily unavailable.",
      code: "database_quota_exceeded",
      status: 503,
    };
  }
  if (isDatabaseUnavailableError(err)) {
    return {
      error: "Database connection is temporarily unavailable. Please try again shortly.",
      code: "database_unavailable",
      status: 503,
    };
  }
  return null;
}
