/**
 * Shared SQL fragments for querying `users` and `staff_profiles` safely across
 * live Neon schemas where `users.role` is a `user_role` enum and legacy tables
 * may omit columns such as `is_active` or `department`.
 */

export function activeFlagExpr(alias: string): string {
  return `COALESCE((NULLIF(to_jsonb(${alias})->>'is_active', ''))::boolean, true) = true`;
}

export function activeFlagDistinctExpr(alias: string): string {
  return `COALESCE((NULLIF(to_jsonb(${alias})->>'is_active', ''))::boolean, true) IS DISTINCT FROM false`;
}
