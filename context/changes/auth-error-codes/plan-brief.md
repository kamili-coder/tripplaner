# Auth error codes — Plan Brief

> Full plan: `context/changes/auth-error-codes/plan.md`

## What & Why

The sign-in and sign-up pages show whatever text is in `?error=`, and the auth API routes put Supabase's raw
`error.message` there. A crafted link can therefore display attacker-chosen text, and sign-up reveals whether an email
is already registered. This change switches to short error codes mapped to fixed messages (follow-up F8 from the
auth-entry-redesign review).

## Starting Point

`signin.ts` / `signup.ts` redirect with `encodeURIComponent(<message>)`; `signin.astro` / `signup.astro` pass
`searchParams.get("error")` straight to the form's Alert. Forms already validate client-side. Smoke checks only the
`?error=` prefix.

## Desired End State

Routes redirect with `?error=<code>` from a closed set. Pages show a fixed message for a known code, a generic one for
anything else, and nothing when absent. Registering an existing email looks identical to any other sign-up failure.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Code set | `invalid_credentials`, `invalid_input`, `signin_failed`, `signup_failed`, `not_configured`, `too_many_requests` | Spec set plus a rate-limit code so throttled users are told to wait. | Plan |
| Duplicate email on sign-up | Generic `signup_failed` | Removes account enumeration, the security point of F8. | Plan |
| Validation errors | One `invalid_input` code | The client already validates field by field; server path is a fallback. | Plan |
| Unknown or crafted `?error=` | Generic message, never echoed | Closes the content-spoofing hole without hiding that something failed. | Plan |
| Mapping location | New pure module `src/lib/auth-errors.ts` | Shared by routes and pages and unit-testable in plain Node. | Plan |
| Tests | Vitest unit tests + smoke reflection checks | Fast coverage of the fix; no E2E needed for a one-line page change. | Plan |

## Scope

**In scope:** error-code module and tests, both API routes, both auth pages, kitchen sink fixtures, smoke assertions.

**Out of scope:** form components, validation rules, Supabase config, granular validation codes, a dedicated
"account exists" message, Playwright E2E, i18n.

## Architecture / Approach

One pure module owns codes, messages and the Supabase-error → code mapping. Routes use the mapping side, pages use the
message side. Three phases, each leaving the app working: module first (unused), then routes emit codes, then pages
stop echoing text.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Error-code module + tests | `src/lib/auth-errors.ts` and `tests/lib/auth-errors.test.ts` | Message wording accidentally confirming an account exists |
| 2. Routes emit codes | `signin.ts` / `signup.ts` redirect with codes only | Missing a Supabase code that should map to `too_many_requests` or `invalid_input` |
| 3. Pages, kitchen sink, smoke | Fixed messages on pages, fixtures updated, non-reflection smoke checks | Smoke helper may need to expose the response body |

**Prerequisites:** local Supabase running for smoke (ports currently temporary, see memory note; do not commit
`supabase/config.toml`).
**Estimated effort:** ~1 session across 3 small phases.

## Open Risks & Assumptions

- Between phases 2 and 3 the pages still echo the raw value (now a code); harmless, fixed in phase 3.
- Assumes `AuthError.code` is populated by the installed `@supabase/auth-js`; mapping also falls back on `status === 429`.
- The working tree has an uncommitted, intentionally temporary `supabase/config.toml` change; commits for this change
  must add files explicitly.

## Success Criteria (Summary)

- A crafted `?error=` link shows only the generic message.
- Wrong password, bad input, rate limit and duplicate email each produce a fixed, non-revealing message.
- `npm test`, `lint`, `lint:ui`, `build` and `smoke` all pass.
