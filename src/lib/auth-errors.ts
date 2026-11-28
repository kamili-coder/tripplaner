/**
 * Auth error codes: the auth API routes redirect with `?error=<code>` and the auth pages turn a code into a fixed
 * message. Free text (Supabase `error.message`, a crafted link) never reaches the UI.
 */
export const AUTH_ERROR_MESSAGES = {
  invalid_credentials: "Invalid email or password.",
  invalid_input: "Check your email and password and try again.",
  signin_failed: "We couldn't sign you in. Please try again.",
  signup_failed: "We couldn't create your account. Please try again.",
  not_configured: "Sign-in is not available right now.",
  too_many_requests: "Too many attempts. Please wait a moment and try again.",
} as const;

export type AuthErrorCode = keyof typeof AUTH_ERROR_MESSAGES;

const GENERIC_MESSAGE = "Something went wrong. Please try again.";

function isAuthErrorCode(value: string): value is AuthErrorCode {
  return Object.prototype.hasOwnProperty.call(AUTH_ERROR_MESSAGES, value);
}

/** Message for an `?error=` value: `null` when absent (no alert), a fixed message for a known code, else a generic one. */
export function authErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return isAuthErrorCode(code) ? AUTH_ERROR_MESSAGES[code] : GENERIC_MESSAGE;
}

/**
 * Maps a Supabase auth error to one of our codes. Duplicate-email errors (`user_already_exists`, `email_exists`) fall
 * into the generic failure on purpose, so sign-up cannot be used to find out which emails are registered.
 */
export function authErrorCodeFromSupabase(
  error: { code?: string; status?: number },
  flow: "signin" | "signup",
): AuthErrorCode {
  if (flow === "signin" && error.code === "invalid_credentials") return "invalid_credentials";
  if (error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit" || error.status === 429) {
    return "too_many_requests";
  }
  if (error.code === "weak_password" || error.code === "email_address_invalid") return "invalid_input";
  return flow === "signin" ? "signin_failed" : "signup_failed";
}
