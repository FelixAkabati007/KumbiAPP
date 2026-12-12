import { neonClient } from "./neon-client";

/**
 * Neon Auth Service Wrapper
 * Provides the active Neon Auth helpers used when NEON_AUTH_API_URL is configured.
 * Server-side session verification uses JWT cookies in `lib/auth.ts`.
 */
export async function signUpWithEmail(
  email: string,
  name: string,
  password: string,
) {
  return await neonClient.auth.signUp.email({
    email,
    password,
    name,
    callbackURL: `${process.env.NEXT_PUBLIC_APP_URL}/auth/callback`,
  });
}

export async function signOut() {
  return await neonClient.auth.signOut();
}
