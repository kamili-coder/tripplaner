# Data isolation, auth and abuse tests (test-plan Phase 3) Implementation Plan

## Overview

Prove, with tests, the three Phase 3 risks from `context/foundation/test-plan.md` §2: #3 user B cannot read, change or delete user A's plan; #4 no session means redirect/401 from protected routes while a valid session is not rejected; #5 oversized or odd city input is rejected server-side and the missing Gemini call limit is pinned as a KNOWN GAP. The change is tests-only, with one conditional exception: a minimal middleware fix if a path probe shows an anonymous bypass.

## Current State Analysis

- **#3:** isolation rests on Postgres RLS (per-operation policies, `auth.uid() = user_id`, all `to authenticated`) plus the cookie session; no service-role key in `src`; no endpoint addresses a trip by id. Nothing has been observed at runtime: no existing test uses two users, an anon client, or cross-user update/delete (`research.md`).
- **#4:** protection is a hand-maintained allow-list in `src/middleware.ts:4` matched with `startsWith` on the raw `context.url.pathname` (L27-33); API routes add an in-route `locals.user` check. Smoke covers only a few anonymous/signed-in cases (`scripts/smoke.mjs`). Encoded/odd path variants are untested and unconfirmed.
- **#5:** `/api/trips/generate` validates `city` as `z.string().trim().min(1).max(100)` and `day_count` 1..14 before any Gemini call (`src/pages/api/trips/generate.ts:8-37`). Existing tests cover empty, whitespace, 101-char, bad `day_count`, invalid JSON, 401. No rate limit exists anywhere inspected; one `/generate` call can cause up to 6 Gemini fetches.

## Desired End State

- `npm run test:db` contains two-account and anon tests that fail if any RLS policy on `trips` or `trip_points` is dropped or loosened.
- `npm test` contains route tests that pin the `city` contract and the "no call limit" KNOWN GAP.
- `npm run smoke` asserts anonymous denial and signed-in access for the protected surface, including path variants; if a variant bypassed the middleware it is fixed and covered.
- `test-plan.md` reflects Phase 3 as complete with cookbook entries.

### Key Discoveries:

- A test through `GET /api/trips` would still pass without the select policy because the route also filters `.eq("user_id", ...)` (`src/pages/api/trips/index.ts:149-153`); RLS tests must use user B's own Supabase client directly.
- The `trip_points_sync_user_id` trigger (`SECURITY DEFINER`) overwrites `user_id` from the parent trip, so a point inserted by B on A's `trip_id` should fail B's `WITH CHECK` (order reasoned, not observed).
- `supabase-db.ts` has `adminClient`, `createTestUser`, `callSave`, `readTrips`, `readPoints`, `deleteTripsOf`; it lacks an anon (no-session) client and a GET caller. `SUPABASE_URL`/`SUPABASE_KEY` are module-private constants.
- `scriptFetch` records only URLs (`tests/helpers/gemini-stub.ts`), so asserting what reaches Gemini needs request-body capture.
- Anti-pattern from test-plan §2: do not mirror `PROTECTED_ROUTES` in tests; probe paths from the product contract (`/trips`, `/api/trips`, `/api/trips/generate`).

## What We're NOT Doing

- No rate limiter. Missing limit is pinned as a KNOWN GAP test; the limiter (Supabase counter or Cloudflare binding) is queued separately.
- No tightening of `city` validation (control chars, triple quotes): pinned as accepted-today behavior; a future tightening flips one test.
- No new migrations, no RLS policy changes, no UI changes.
- No mocked middleware unit test (cannot see Astro's real path decoding; `import.meta.env.DEV` control unverified).
- No Cloudflare WAF / body-size-limit inspection.
- No bundle secret scan or pre-commit wiring (test-plan Phase 4).
- No new test runner or CI job; the existing `ci` and `smoke` jobs already run all three layers.

## Implementation Approach

Place each test on the cheapest layer that can see the failure: RLS against local Supabase in `tests/db`, route validation in plain-Node `tests/api`, real-server routing in `scripts/smoke.mjs`. Expected values are literals written from the contract. Oracles are independent (service-role reads for DB state; Gemini fetch call counts for abuse). Order: DB isolation first (shares helpers), validation second, smoke third (may touch production middleware), docs last.

## Phase 1: Data isolation (RLS) tests

### Overview

Two real users and an anon client talk to local Supabase directly; service-role reads are the oracle. Confirms at runtime what was only reasoned in research.

### Changes Required:

#### 1. DB test helpers

**File**: `tests/helpers/supabase-db.ts`

**Intent**: Add the two missing helpers: a no-session anon client and a GET caller for the trips route, so tests need no new plumbing.

**Contract**: `anonClient(): TestClient` (anon key, `persistSession: false`, same local-host guard as existing helpers); `callList(route, { user })` mirroring `callSave` for `GET /api/trips`; `loadTripsRoutes()` (or extend `loadSaveRoute`) returning `GET` as well as `POST` with `@/lib/supabase` mocked to the signed-in client. Existing exports unchanged.

#### 2. Cross-user isolation tests

**File**: `tests/db/trips-isolation.test.ts` (new)

**Intent**: Seed trips/points for user A via the service role (or A's client), then assert B (own client) and anon cannot read, update, delete, or attach points to A's data, and that A's rows are untouched afterwards.

**Contract**: one A + one B created in `beforeAll` (keeps sign-ups under the auth rate limit), `cleanup()` in `afterAll`, rows cleared with `deleteTripsOf` between tests. Cases, each with literal expected values:
- B `select` on `trips`/`trip_points` by A's known id returns 0 rows; anon returns 0 rows (or an explicit permission error: assert whichever PostgREST actually returns and name it in the test).
- B `update` and `delete` on A's trip/point affect 0 rows; service-role read shows A's row unchanged (name/city intact).
- B inserts a `trip_points` row with A's `trip_id` → rejected; service-role shows no new point under A's trip.
- B inserts a `trips` row with `user_id = A.id` → rejected.
- Anon insert into `trips` → rejected.
- Route level: `GET` as B returns only B's trips (not A's); `POST` save as B never produces a row owned by A.
- B updates its own trip setting `user_id = A.id` → rejected (`WITH CHECK`); service-role shows the trip still owned by B.
- B updates its own point setting `trip_id` = A's trip → rejected (the trigger rewrites `user_id` to A, so `WITH CHECK` must fail); service-role shows the point still under B's trip.
- Positive control: A reads/updates own row successfully (proves the negative results are not a broken harness).

### Success Criteria:

#### Automated Verification:

- DB tests pass against local Supabase: `npm run test:db`
- Plain-Node tests unaffected: `npm test`
- Linting passes: `npm run lint`
- Formatting clean: `npx prettier --check tests`
- Mutation check: temporarily loosening `trips_select_own` and `trip_points_update_own` to `using (true)` (local DB only) makes at least one new B/anon test fail per policy, then restore

#### Manual Verification:

- The error shape for the foreign insert (42501 vs empty result) is recorded in the test comment and in test-plan §6.6 notes
- Test names read as the risk statement (B cannot read/change/delete A's plan)

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: City validation and Gemini call-limit KNOWN GAP

### Overview

Pin the server-side `city`/body contract on `/api/trips/generate` and document that no call limit exists. No production change.

### Changes Required:

#### 1. Capture Gemini request bodies

**File**: `tests/helpers/gemini-stub.ts`

**Intent**: Let tests see what actually reaches Gemini for a given `city`, without changing existing behavior.

**Contract**: `ScriptedFetch` gains `bodies: string[]` (request body text per call, `""` if none); `urls` and `calls` unchanged, so existing tests keep passing.

#### 2. Input contract tests

**File**: `tests/api/trips-generate.test.ts` (extend, new `describe` blocks)

**Intent**: Cover the gaps research found around the already-tested empty/101-char/`day_count` cases.

**Contract**: literal expectations:
- `city` of exactly 100 chars after trim → accepted (Gemini called once); a 100-char string padded with spaces to 120 → accepted (trim); 101 chars → 400 `invalid_input`, 0 fetches.
- `city` as number, null, array, object, or missing key → 400 `invalid_input`, 0 fetches; body `null`, array, primitive → 400 `invalid_input`, 0 fetches.
- Pinned as accepted-today (documented in test names as current behavior, not endorsement): city with newline/control char and city containing `"""` reach Gemini once; assert via `bodies` that the city text appears inside the request and the request is a single call. The request body is JSON, so `JSON.parse(bodies[0])` and search the prompt text for the city (a raw substring of the body would see `\n` / `\"` escaped).
- Extra keys in the body are ignored (stripped) and do not reach Gemini.

#### 3. KNOWN GAP: no call-rate limit

**File**: `tests/api/trips-generate.test.ts`

**Intent**: Document that one signed-in user can trigger unbounded Gemini calls, so a future limiter flips this test deliberately.

**Contract**: a test named with `KNOWN GAP`: N (e.g. 10) sequential valid requests from the same user all return 200 and cause exactly N Gemini fetches (no 429); use the fake-timer `settle` helper as the existing tests do, since the service has a `setTimeout` retry path. Comment points to the queued limiter (archived F4, `context/archive/2026-09-26-generate-and-save-trip-plan/follow-ups/review-fixes.md:5-8`) and says to flip the assertion to the limit once implemented.

### Success Criteria:

#### Automated Verification:

- New and existing route tests pass: `npm test`
- Existing Gemini-boundary tests still pass (helper change is additive): `npm test`
- Linting passes: `npm run lint`
- Formatting clean: `npx prettier --check tests`

#### Manual Verification:

- Reading the KNOWN GAP test makes clear it documents a missing control, not a passing guarantee
- Accepted-today tests are visibly labeled as current behavior

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 3: Route protection smoke probes

### Overview

Extend the real-server smoke to cover the protected surface and odd path variants; resolve the open question of whether encoded paths bypass the middleware, and fix it minimally if they do.

### Changes Required:

#### 1. Anonymous and signed-in probes

**File**: `scripts/smoke.mjs`

**Intent**: Extend the harness minimally and append steps that prove anonymous denial across the API surface and path variants, and that a valid session is not rejected.

**Contract**: first, `request()` gains optional `json` (sent as `application/json`) and `cookie` (replaces the jar's `Cookie` header for that call) options; existing steps are unchanged. The garbage-cookie step derives the cookie name from the real `sb-*-auth-token` cookie in `jar` after sign-up (name depends on the Supabase URL and may be chunked, e.g. `.0`; never hardcode it), replaces its value with garbage, and runs inside the signed-in window. New `steps` entries with literal expectations from the product contract:
- anonymous `POST /api/trips/generate` and `POST /api/trips` → 401
- anonymous variants of `/trips`: `/trips/`, `/TRIPS` is not asserted (routing is case-sensitive; not a contract), `/%74rips`, `//trips` (`/trips/.` is deliberately not probed: Node `fetch` normalizes the dot segment to `/trips/` before sending, so it would duplicate `/trips/`; note this in the step) → each 302 `/auth/signin` or 404/redirect that never returns 200 content (assert "not 200 and not trips HTML": status in {301,302,308,401,404} and, if 302, location is `/auth/signin`)
- anonymous `/api/%74rips`, `/api/trips/` → 401 (or non-200 as above)
- request with a garbage `sb-*-auth-token` cookie → treated as anonymous (redirect/401), not 500
- signed-in `GET /api/trips` → 200; signed-in `POST /api/trips/generate` with invalid body → 400 (proves a valid session is not rejected, without calling Gemini)
- `/dev/kitchen-sink` and `/%64ev/kitchen-sink` → 404 in the production preview (the dev-only check uses the same raw-pathname `startsWith` as the protected check)
- malformed percent path (e.g. `/%E0%A4%A`) → any status except 500, anonymous and signed-in

#### 2. Conditional middleware fix

**File**: `src/middleware.ts`

**Intent**: Only if a probe shows an anonymous request reaches protected content (or the dev-only fixture page), make the smallest change that closes it (normalize/decode the path before matching) while keeping GUEST_ONLY behavior and trailing-slash handling. If all probes pass, leave the file untouched.

**Contract**: one normalization helper (percent-decode inside try/catch, falling back to the raw path on `URIError` so a malformed `%` never yields a 500; collapse repeated slashes; strip trailing slash) feeds all three checks: dev-only, guest-only and protected. The decoded, slash-collapsed path is the path under test; `/api/*` still returns 401 JSON and pages still 302 `/auth/signin`. No other middleware behavior changes.

### Success Criteria:

#### Automated Verification:

- Build succeeds: `npm run build`
- Smoke passes against the production preview with local Supabase: `npm run build` then `npm run preview -- --port 4321` and `npm run smoke`
- Linting passes: `npm run lint`
- Tests still pass: `npm test` and `npm run test:db`

#### Manual Verification:

- Outcome of each path variant is recorded (bypass or not) in the phase note and test-plan §6.6
- If the middleware was changed, the diff is small and signed-in and sign-out flows still behave as before in a browser

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 4: Documentation and gates

### Overview

Record the shipped tests, observed facts and gate status in the test plan.

### Changes Required:

#### 1. Update the test plan

**File**: `context/foundation/test-plan.md`

**Intent**: Mark Phase 3 complete, fill the TBD cookbook entry, add Phase 3 notes with what was actually observed, and update the gates table.

**Contract**: §3 row 3 Status → `complete`; §5 "data isolation tests" row reads as wired (run by `npm run test:db` in the `smoke` job) and smoke row mentions route protection; §4 smoke "Notes" widened beyond "Auth flow only"; §6.4 filled (two-account pattern, anon client, RLS tests use the user's own client not the route); §6.6 gets a "Phase 3" block (RLS error shape, path-probe results, city contract pinned as accepted-today, rate limit KNOWN GAP and how to flip it); "Last updated" line and §8 ledger updated.

### Success Criteria:

#### Automated Verification:

- Formatting clean: `npx prettier --check context/foundation/test-plan.md`
- Full suites pass: `npm test` and `npm run test:db`

#### Manual Verification:

- Cookbook §6.4 is enough for a newcomer to write a new two-account test without reading the code

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Testing Strategy

### Unit Tests:

- Route-level `city`/body validation with stubbed Gemini (Phase 2); no middleware unit test.

### Integration Tests:

- RLS isolation with two accounts + anon against local Supabase (Phase 1).
- Real-server route protection via smoke (Phase 3).

### Manual Testing Steps:

1. Run `npm run test:db`; temporarily loosen one RLS policy to `using (true)` locally and confirm a test fails; restore.
2. Run the preview build and `npm run smoke`; read the path-variant results.
3. If middleware changed, sign in/out once in a browser.

## Performance Considerations

DB tests create two users per file (not per test) to stay under the local auth sign-up rate limit; the KNOWN GAP test uses a small N with the stubbed fetch, so it is fast.

## Migration Notes

None. No schema or data changes.

## References

- Related research: `context/changes/testing-data-isolation-auth-abuse/research.md`
- Test plan: `context/foundation/test-plan.md` §2 (risks #3-#5), §6.1-§6.2
- DB test pattern: `tests/db/trips-save.test.ts`, `tests/helpers/supabase-db.ts`
- Route test pattern: `tests/api/trips-generate.test.ts`, `tests/helpers/gemini-stub.ts`
- Middleware: `src/middleware.ts:4,27-44`
- Deferred limiter: `context/archive/2026-09-26-generate-and-save-trip-plan/follow-ups/review-fixes.md:5-8`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Data isolation (RLS) tests

#### Automated

- [x] 1.1 DB tests pass against local Supabase: `npm run test:db` — 293f2e4
- [x] 1.2 Plain-Node tests unaffected: `npm test` — 293f2e4
- [x] 1.3 Linting passes: `npm run lint` — 293f2e4
- [x] 1.4 Formatting clean: `npx prettier --check tests` — 293f2e4
- [x] 1.5 Mutation check: temporarily loosening `trips_select_own` and `trip_points_update_own` to `using (true)` (local DB only) makes at least one new B/anon test fail per policy, then restore — 293f2e4

#### Manual

- [x] 1.6 The error shape for the foreign insert (42501 vs empty result) is recorded in the test comment and in test-plan §6.6 notes — 293f2e4
- [x] 1.7 Test names read as the risk statement (B cannot read/change/delete A's plan) — 293f2e4

### Phase 2: City validation and Gemini call-limit KNOWN GAP

#### Automated

- [x] 2.1 New and existing route tests pass: `npm test` — ff554ba
- [x] 2.2 Existing Gemini-boundary tests still pass (helper change is additive): `npm test` — ff554ba
- [x] 2.3 Linting passes: `npm run lint` — ff554ba
- [x] 2.4 Formatting clean: `npx prettier --check tests` — ff554ba

#### Manual

- [x] 2.5 Reading the KNOWN GAP test makes clear it documents a missing control, not a passing guarantee — ff554ba
- [x] 2.6 Accepted-today tests are visibly labeled as current behavior — ff554ba

### Phase 3: Route protection smoke probes

#### Automated

- [x] 3.1 Build succeeds: `npm run build` — 3f5e474
- [x] 3.2 Smoke passes against the production preview with local Supabase: `npm run build` then `npm run preview -- --port 4321` and `npm run smoke` — 3f5e474
- [x] 3.3 Linting passes: `npm run lint` — 3f5e474
- [x] 3.4 Tests still pass: `npm test` and `npm run test:db` — 3f5e474

#### Manual

- [x] 3.5 Outcome of each path variant is recorded (bypass or not) in the phase note and test-plan §6.6 — 3f5e474
- [x] 3.6 If the middleware was changed, the diff is small and signed-in and sign-out flows still behave as before in a browser — 3f5e474

### Phase 4: Documentation and gates

#### Automated

- [x] 4.1 Formatting clean: `npx prettier --check context/foundation/test-plan.md` — 2eb7303
- [x] 4.2 Full suites pass: `npm test` and `npm run test:db` — 2eb7303

#### Manual

- [x] 4.3 Cookbook §6.4 is enough for a newcomer to write a new two-account test without reading the code — 2eb7303
