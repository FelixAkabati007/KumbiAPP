/**
 * Canonical unauthenticated/public route prefixes shared by client providers so
 * auth-guarded background polling and preference fetches do not fire on login,
 * verification, or customer tracking pages.
 */
export const PUBLIC_UNAUTHENTICATED_ROUTES = [
  "/login",
  "/signup",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/auth",
  "/unauthorized",
  "/track",
] as const;

export function isPublicUnauthenticatedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return PUBLIC_UNAUTHENTICATED_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}
