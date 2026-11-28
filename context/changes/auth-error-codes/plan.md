# Auth error codes instead of reflected `?error=` text Implementation Plan

## Overview

`/auth/signin` and `/auth/signup` currently render whatever `?error=` contains in the destructive Alert, and the
auth API routes put Supabase's `error.message` (or a zod message) straight into that query string. This change makes the
routes redirect with a short **error code** (`?error=<code>`) and makes the pages translate known codes into fixed
English messages, falling back to a generic message for anything unknown. This closes two issues from the
auth-entry-redesign review (F8): content spoofing via a crafted link, and account enumeration on sign-up.

## Current State Analysis

- `src/pages/auth/signin.astro:6` and `src/pages/auth/signup.astro:6` read `Astro.url.searchParams.get("error")` and pass
  it unchanged as `serverError` to `SignInForm` / `SignUpForm`, which hand it to `ServerError`
  (`src/components/auth/ServerError.tsx`) as the Alert text. React escapes it (no XSS) but the text is
  attacker-chosen.
- `src/pages/api/auth/signin.ts:16,22,27` and `src/pages/api/auth/signup.ts:19,25,30` redirect with
  `encodeURIComponent(<zod message | "Supabase is not configured" | error.message>)`.
- Supabase `AuthError` carries a stable `code` (e.g. `invalid_credentials`, `user_already_exists`, `email_exists`,
  `weak_password`, `over_request_rate_limit`, `over_email_send_rate_limit`, `email_address_invalid`) and a `status`.
  Locally `enable_confirmations = false` (`supabase/config.toml:209`), so sign-up of an existing email returns an
  explicit `user_already_exists` error, which is the enumeration vector.
- The forms already validate email and password client-side (`SignInForm.tsx`, `SignUpForm.tsx`), so the server's
  `invalid_input` path is a fallback for non-JS or crafted posts.
- `scripts/smoke.mjs:88,111` assert only the `?error=` **prefix** of the redirect `Location`; that stays valid.
- `src/components/auth/AuthKitchenSink.tsx:58,103` pass raw strings ("Invalid login credentials", "User already
  registered") as `serverError`.
- No existing test covers the auth routes; unit tests live in `tests/` (Vitest, Node, `@` alias) and `npm test` picks up
  `tests/**/*.test.ts`.

## Desired End State

- Every redirect from `signin.ts` / `signup.ts` to an auth page carries only a code from a closed set.
- Both auth pages show a fixed message for a known code, a generic message for an unknown or crafted value, and no
  alert when `?error=` is absent.
- Sign-up of an already registered email shows the same generic sign-up failure as any other sign-up error.
- Verified by: `npm test` (mapping unit tests), `npm run lint`, `npm run build`, `npm run smoke` against a running
  server (including a crafted `?error=` page that must not echo its text), and a look at the kitchen sink.

### Key Discoveries:

- Reflection point is just two lines, `signin.astro:6` / `signup.astro:6`; the forms and `ServerError` are untouched
  because they already take a plain message string.
- `@supabase/auth-js` exposes `error.code` and `error.status`, so mapping needs no message-string matching.
- Smoke only checks the `Location` prefix, so changing the value after `?error=` is backward compatible.

## What We're NOT Doing

- No change to the forms, `ServerError`, `FormField` or other auth UI components.
- No change to validation rules, `MIN_PASSWORD_LENGTH` or Supabase configuration.
- No granular validation codes (`invalid_email`, `password_too_short`, ...); one `invalid_input` covers them.
- No dedicated "account already exists" message (it would keep enumeration open).
- No Playwright E2E for this screen; coverage is unit tests plus smoke.
- No i18n; messages stay English like the rest of the auth UI.
- No handling of other `?error=` consumers (trips pages use their own in-app error states).

## Implementation Approach

Add one small pure module, `src/lib/auth-errors.ts`, that owns the closed set of codes, the code → message table, and
the Supabase-error → code mapping. The API routes call only the mapping side; the pages call only the message side.
The module has no Astro or Supabase runtime imports, so it is trivially unit-testable in plain Node. Phases are ordered
so each leaves the app working: the module first (unused), then the routes start emitting codes, then the pages stop
echoing text. A brief intermediate state after phase 2 (pages still echo the raw value, which is now a code) is
harmless and is fixed in phase 3.

## Phase 1: Error-code module and unit tests

### Overview

Introduce the shared module and lock its behaviour with unit tests before anything depends on it.

### Changes Required:

#### 1. Error-code module

**File**: `src/lib/auth-errors.ts`

**Intent**: Single source of truth for auth error codes, their user-facing messages, and the mapping from a Supabase
auth error to one of our codes, so routes and pages never handle free text.

**Contract**:

- `AUTH_ERROR_MESSAGES`: a closed map from code to fixed English message for exactly these codes:
  `invalid_credentials`, `invalid_input`, `signin_failed`, `signup_failed`, `not_configured`, `too_many_requests`.
- `AuthErrorCode`: the union of those keys.
- `authErrorMessage(code: string | null | undefined): string | null`: returns `null` for a missing or empty code (no
  alert), the mapped message for a known code, and a single generic message ("Something went wrong. Please try
  again.") for any other value. Lookup must be an own-property check so values like `__proto__` or `constructor` are
  treated as unknown.
- `authErrorCodeFromSupabase(error: { code?: string; status?: number }, flow: "signin" | "signup"): AuthErrorCode`:
  - `invalid_credentials` on `signin` → `invalid_credentials`;
  - `over_request_rate_limit`, `over_email_send_rate_limit`, or `status === 429` → `too_many_requests`;
  - `weak_password`, `email_address_invalid` → `invalid_input`;
  - everything else, including `user_already_exists` and `email_exists` → `signin_failed` or `signup_failed` by `flow`.

#### 2. Unit tests

**File**: `tests/lib/auth-errors.test.ts`

**Intent**: Pin the security-relevant behaviour: known codes map to their fixed message, crafted or unknown values never
come back verbatim, and duplicate-email errors are indistinguishable from other sign-up failures.

**Contract**: Vitest cases covering: every code in `AUTH_ERROR_MESSAGES` returns a non-empty message; `null`,
`undefined` and `""` return `null`; an arbitrary string such as `"<b>Your account is locked, call 555-0100</b>"` and
`"__proto__"` return the generic message and never contain the input; rate-limit codes and `status: 429` map to
`too_many_requests`; `user_already_exists` and `email_exists` on `signup` map to the same code as an unknown error on
`signup`; `invalid_credentials` on `signin` maps to itself and on `signup` falls to `signup_failed`.

### Success Criteria:

#### Automated Verification:

- Unit tests pass: `npm test`
- Linting passes: `npm run lint`
- Type check passes (via build): `npm run build`

#### Manual Verification:

- The message table reads naturally and says nothing that confirms whether an account exists

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: API routes redirect with codes

### Overview

Make `signin.ts` and `signup.ts` stop forwarding free text and emit only codes from the module.

### Changes Required:

#### 1. Sign-in route

**File**: `src/pages/api/auth/signin.ts`

**Intent**: Redirect to `/auth/signin?error=<code>` for every failure instead of a message string.

**Contract**: zod validation failure → `invalid_input`; missing Supabase client → `not_configured`; Supabase error →
`authErrorCodeFromSupabase(error, "signin")`. The success redirect (`/trips/new`) and the `/auth/signin?error=` prefix
are unchanged. The zod schema messages may stay (they are no longer sent anywhere) or be trimmed; do not change what is
validated.

#### 2. Sign-up route

**File**: `src/pages/api/auth/signup.ts`

**Intent**: Same change for `/auth/signup?error=<code>`, so duplicate-email errors become the generic sign-up failure.

**Contract**: zod failure → `invalid_input`; no client → `not_configured`; Supabase error →
`authErrorCodeFromSupabase(error, "signup")`. The success redirects (`/trips/new` with a session, `/auth/confirm-email`
without) and the `/auth/signup?error=` prefix are unchanged.

### Success Criteria:

#### Automated Verification:

- Unit tests still pass: `npm test`
- Linting passes: `npm run lint`
- Build passes: `npm run build`
- Smoke passes against a running server (prefix assertions): `npm run smoke`

#### Manual Verification:

- Posting a wrong password to `/api/auth/signin` redirects to `/auth/signin?error=invalid_credentials`
- Posting a malformed email redirects with `?error=invalid_input`
- Signing up with an already registered email redirects with `?error=signup_failed`, same as any other sign-up failure

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 3: Pages map codes, kitchen sink and smoke

### Overview

Stop echoing `?error=` on the pages, align the kitchen sink fixtures, and add a smoke assertion for the spoofing fix.

### Changes Required:

#### 1. Auth pages

**File**: `src/pages/auth/signin.astro`, `src/pages/auth/signup.astro`

**Intent**: Translate the `error` query value through `authErrorMessage` before it reaches the form, so only fixed
messages can ever appear.

**Contract**: `const error = authErrorMessage(Astro.url.searchParams.get("error"));` passed as `serverError` as today.
Absent or empty `?error=` still renders no alert.

#### 2. Kitchen sink fixtures

**File**: `src/components/auth/AuthKitchenSink.tsx`

**Intent**: Show the real fixed messages in the server-error states instead of hard-coded Supabase strings, per the
project rule that new states appear in `/dev/kitchen-sink`.

**Contract**: the sign-in server-error fixture uses `authErrorMessage("invalid_credentials")` and the sign-up one uses
`authErrorMessage("signup_failed")`; section titles and layout unchanged.

#### 3. Smoke assertion

**File**: `scripts/smoke.mjs`

**Intent**: Prove end to end that a crafted `?error=` text is not reflected, while keeping the existing prefix checks.

**Contract**: add anonymous-section entries that GET `/auth/signin?error=<crafted text>` and `/auth/signup?error=<crafted
text>`, expect status 200, assert the body does not contain the crafted text, and assert it contains the generic
message. If the smoke `request` helper does not expose the body yet, extend it minimally and keep the `[name, fn,
expectation]` table style; existing expectations must keep working unchanged.

### Success Criteria:

#### Automated Verification:

- Unit tests pass: `npm test`
- Linting passes: `npm run lint`
- UI literal scan passes: `npm run lint:ui`
- Build passes: `npm run build`
- Smoke passes, including the new reflection checks: `npm run smoke`

#### Manual Verification:

- `/dev/kitchen-sink` shows the sign-in and sign-up server-error states with the fixed messages
- Opening `/auth/signin?error=Your%20account%20is%20locked` shows only the generic message, not that text
- Opening `/auth/signin` and `/auth/signup` with no `?error=` shows no alert
- A real wrong-password sign-in shows "Invalid email or password."

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Testing Strategy

### Unit Tests:

- Message table and lookup (known, unknown, empty, prototype-key inputs).
- Supabase error mapping for both flows, including rate limits, `weak_password` and duplicate-email codes.

### Integration Tests:

- `npm run smoke` against a running server: existing `?error=` prefix assertions plus crafted-text non-reflection on
  both pages.

### Manual Testing Steps:

1. Wrong password on sign-in → fixed "Invalid email or password." message.
2. Sign up with an already registered email → generic sign-up failure message.
3. Visit a crafted `/auth/signin?error=...` link → generic message only.
4. Check both states in `/dev/kitchen-sink`.

## Performance Considerations

None; one object lookup per auth page render.

## Migration Notes

None. Old bookmarked or in-flight links with message text in `?error=` simply render the generic message.

## References

- Source spec: `context/archive/2026-09-30-auth-entry-redesign/follow-ups/review-fixes.md` (F8)
- Reflection point: `src/pages/auth/signin.astro:6`, `src/pages/auth/signup.astro:6`
- Routes: `src/pages/api/auth/signin.ts`, `src/pages/api/auth/signup.ts`
- Smoke prefix checks: `scripts/smoke.mjs:88`, `scripts/smoke.mjs:111`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Error-code module and unit tests

#### Automated

- [x] 1.1 Unit tests pass: `npm test`
- [x] 1.2 Linting passes: `npm run lint`
- [x] 1.3 Type check passes (via build): `npm run build`

#### Manual

- [x] 1.4 The message table reads naturally and says nothing that confirms whether an account exists

### Phase 2: API routes redirect with codes

#### Automated

- [x] 2.1 Unit tests still pass: `npm test`
- [x] 2.2 Linting passes: `npm run lint`
- [x] 2.3 Build passes: `npm run build`
- [x] 2.4 Smoke passes against a running server (prefix assertions): `npm run smoke`

#### Manual

- [x] 2.5 Posting a wrong password to `/api/auth/signin` redirects to `/auth/signin?error=invalid_credentials`
- [x] 2.6 Posting a malformed email redirects with `?error=invalid_input`
- [x] 2.7 Signing up with an already registered email redirects with `?error=signup_failed`, same as any other sign-up failure

### Phase 3: Pages map codes, kitchen sink and smoke

#### Automated

- [x] 3.1 Unit tests pass: `npm test`
- [x] 3.2 Linting passes: `npm run lint`
- [x] 3.3 UI literal scan passes: `npm run lint:ui`
- [x] 3.4 Build passes: `npm run build`
- [x] 3.5 Smoke passes, including the new reflection checks: `npm run smoke`

#### Manual

- [x] 3.6 `/dev/kitchen-sink` shows the sign-in and sign-up server-error states with the fixed messages
- [x] 3.7 Opening `/auth/signin?error=Your%20account%20is%20locked` shows only the generic message, not that text
- [x] 3.8 Opening `/auth/signin` and `/auth/signup` with no `?error=` shows no alert
- [x] 3.9 A real wrong-password sign-in shows "Invalid email or password."
