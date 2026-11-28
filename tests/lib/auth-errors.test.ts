import { describe, expect, it } from "vitest";
import { AUTH_ERROR_MESSAGES, authErrorCodeFromSupabase, authErrorMessage } from "@/lib/auth-errors";

const GENERIC = "Something went wrong. Please try again.";

describe("authErrorMessage", () => {
  it.each(Object.entries(AUTH_ERROR_MESSAGES))("returns the fixed message for %s", (code, message) => {
    expect(message).not.toBe("");
    expect(authErrorMessage(code)).toBe(message);
  });

  it.each([null, undefined, ""])("returns null (no alert) for %j", (value) => {
    expect(authErrorMessage(value)).toBeNull();
  });

  it.each([
    "<b>Your account is locked, call 555-0100</b>",
    "User already registered",
    "__proto__",
    "constructor",
    "toString",
  ])("never echoes or resolves the unknown value %j", (value) => {
    const message = authErrorMessage(value);
    expect(message).toBe(GENERIC);
    expect(message).not.toContain(value);
  });
});

describe("authErrorCodeFromSupabase", () => {
  it("maps invalid_credentials on sign-in to itself", () => {
    expect(authErrorCodeFromSupabase({ code: "invalid_credentials" }, "signin")).toBe("invalid_credentials");
  });

  it("does not use invalid_credentials on sign-up", () => {
    expect(authErrorCodeFromSupabase({ code: "invalid_credentials" }, "signup")).toBe("signup_failed");
  });

  it.each([{ code: "over_request_rate_limit" }, { code: "over_email_send_rate_limit" }, { status: 429 }])(
    "maps rate limiting %j to too_many_requests",
    (error) => {
      expect(authErrorCodeFromSupabase(error, "signin")).toBe("too_many_requests");
      expect(authErrorCodeFromSupabase(error, "signup")).toBe("too_many_requests");
    },
  );

  it.each(["weak_password", "email_address_invalid"])("maps %s to invalid_input", (code) => {
    expect(authErrorCodeFromSupabase({ code }, "signup")).toBe("invalid_input");
  });

  it("treats duplicate-email errors like any other sign-up failure (no enumeration)", () => {
    const unknown = authErrorCodeFromSupabase({ code: "something_new" }, "signup");
    expect(authErrorCodeFromSupabase({ code: "user_already_exists" }, "signup")).toBe(unknown);
    expect(authErrorCodeFromSupabase({ code: "email_exists" }, "signup")).toBe(unknown);
    expect(unknown).toBe("signup_failed");
  });

  it("falls back to signin_failed for unknown or code-less sign-in errors", () => {
    expect(authErrorCodeFromSupabase({}, "signin")).toBe("signin_failed");
    expect(authErrorCodeFromSupabase({ code: "email_not_confirmed" }, "signin")).toBe("signin_failed");
  });
});
