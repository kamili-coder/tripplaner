# Plan persistence tests (rollout Phase 2) Implementation Plan

## Overview

Add integration tests for the save path `POST /api/trips` against a real local Supabase (Risk #2 in `context/foundation/test-plan.md`): an accepted plan lands in the database whole, a mid-write failure is characterised honestly, and a repeated accept never replaces an earlier trip. Assertions are made by an independent service-role read of the database, never from the route's own 201 body. This is a test-only change: **no production code changes**.

## Current State Analysis

- The whole save path is `POST` in `src/pages/api/trips/index.ts:34-131`: insert one `trips` row (L80-84), then one bulk `insert` into `trip_points` (L108). It is not transactional.
- On a points-insert error a best-effort `delete` of the trip runs and its result is ignored (L110-119). A thrown exception after the trip insert goes to `catch` (L125-129) with no cleanup. Both can leave a `trips` row with zero points. The archived plan accepted this as an MVP trade-off.
- There is no overwrite path in code: the route only inserts (new `gen_random_uuid()` id, no uniqueness constraint), and no other route writes these tables. Today "never overwritten" means "a second accept creates a second trip".
- Days are not a table: "number of days" is `trips.day_count` plus the distinct `trip_points.day_number` values; `order_index` is the array position within the day (L94-100). Trigger `set_trip_points_user_id` overwrites `trip_points.user_id` from the parent trip; RLS is per-operation own-row; FK `trip_id` cascades on delete (`supabase/migrations/20260926141148_create_trips_schema.sql`).
- No test touches `POST /api/trips` or a database. `vitest.config.ts` includes `tests/**/*.test.ts`, so a DB-backed test placed there would run inside `npm test`, whose CI job (`ci`) has no Supabase. Only the `smoke` job runs `supabase start` (`.github/workflows/ci.yml:32-62`).
- Seam to reuse: `vi.doMock("@/lib/supabase", () => ({ createClient }))` plus a fake context `{ locals: { user }, request }` (`tests/api/trips-generate.test.ts:14-51`). Here `createClient` returns a **real** `@supabase/supabase-js` client signed in as the test user, so RLS and the trigger are exercised.
- Unverified until first run (Docker was not running during research): PostgREST bulk insert being all-or-nothing, and a NUL character in a point name being accepted by zod but rejected by Postgres `text`.

## Desired End State

`npm run test:db` starts from a running local Supabase, creates a fresh user per test, drives the real route `POST` and verifies, with independent reads, that:

- a valid 2-day plan (3 + 2 points) produces exactly 1 trip and 5 points with correct day/order/coordinates;
- rejected input persists nothing;
- a mid-write database error leaves 0 trips and 0 points when cleanup succeeds, and the two orphan-trip paths (exception after trip insert, failed cleanup) are pinned as **known gaps**;
- two accepts of the same plan produce two independent trips and leave the first unchanged.

The suite runs in CI inside the `smoke` job; `npm test` stays free of any Docker/Supabase dependency. Verified by `npm run test:db` green locally and in the CI smoke job, plus mutation checks (deliberately breaking the route turns the matching test red).

### Key Discoveries:

- `src/pages/api/trips/index.ts:108-129` is the entire write surface; `createClient` (`src/lib/supabase.ts:6`) is the one seam to swap.
- postgrest-js usually converts a rejected `fetch` into an `{ error }` result rather than throwing. A throwing `fetch` for `trip_points` will therefore most likely reach the `pointsError` branch (cleanup runs, 0 orphans), not `catch`. Reaching the `catch` path (L125) needs a client-level throw (e.g. a Proxy over the client whose `from("trip_points")` throws). Research item #3(b) assumed otherwise; the first run settles it and tests pin what is observed.
- `supabase status -o env` already provides `API_URL`, `ANON_KEY` and `SERVICE_ROLE_KEY`; CI already uses it for `API_URL`/`ANON_KEY` (`ci.yml:49`).
- `[auth.email] enable_confirmations = false` in `supabase/config.toml`, so `signUp` returns a session without an inbox.

## What We're NOT Doing

- No production changes: no RPC/transaction, no cleanup fix in the `catch` path (the orphan gap is pinned, not fixed; a single-RPC save is a possible later change).
- No ownership/RLS cross-user tests, route-protection tests or input-abuse tests (rollout Phase 3).
- No pre-commit hook for DB tests and no standalone CI job (rollout Phase 4).
- No `supabase/seed.sql`, no `supabase db reset` in the test flow.
- No UI/e2e test of the Accept button (open question whether `isSaving` disables it stays product-side).
- No change to `GET /api/trips`.

## Implementation Approach

A separate Vitest config and `npm run test:db` script keep DB-backed tests out of `npm test`. A small runner script reads connection details from `supabase status -o env` and launches Vitest, so local use and CI use are identical and nothing is silently skipped: if Supabase is down, the run fails loudly. Tests live under `tests/db/` (excluded from the default config). Each test creates a unique user through `signUp`, signs the same client in, mocks `@/lib/supabase` so the route uses that client, imports the route dynamically and calls `POST` with a fake context. Verification and cleanup use a separate service-role client; deleting the auth user cascades to its trips and points. Expected values are literals written from the contract (Risk #2, PRD), never imported from route code (oracle problem, test-plan §6.1).

## Phase 1: DB test harness

### Overview

Everything the later phases need: config, runner, and helpers, proven by one harness-level smoke test.

### Changes Required:

#### 1. Vitest config split

**File**: `vitest.config.ts`, new `vitest.db.config.ts`

**Intent**: Keep `npm test` exactly as it is (no DB), and add a second config that runs only DB tests.

**Contract**: `vitest.config.ts` gains `exclude` for `tests/db/**` (keeping Vitest's default excludes). `vitest.db.config.ts` uses the same `@` alias, `environment: "node"`, `include: ["tests/db/**/*.test.ts"]`, `restoreMocks: true`, and a generous `testTimeout` (DB round trips). Files run sequentially or in parallel safely because every test owns its user.

#### 2. Runner script and npm script

**File**: `scripts/run-db-tests.mjs`, `package.json`

**Intent**: One entry point that works locally and in CI by deriving connection details from the running local stack.

**Contract**: `npm run test:db` → `node scripts/run-db-tests.mjs`. The script runs `supabase status -o env` (via `npx supabase` locally), parses `API_URL`, `ANON_KEY`, `SERVICE_ROLE_KEY`, and spawns `vitest run --config vitest.db.config.ts` with `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` in the child env. If status fails or a key is missing it prints an actionable message ("run `npx supabase start`") and exits non-zero. No skipping logic anywhere.

#### 3. Test helpers

**File**: `tests/helpers/supabase-db.ts`

**Intent**: Reusable building blocks, so each test reads as a scenario.

**Contract**: exports typed with `Database` from `@/db/database.types`:
- `adminClient()` — service-role client (no session persistence) for independent reads and cleanup.
- `createTestUser()` — unique email per call, `signUp` + session on an anon client (`SUPABASE_KEY`); returns `{ id, client, cleanup }`, where `cleanup` deletes the auth user through the admin API (cascade removes trips/points).
- `callSave(route, { user, client, body })` — builds the fake route context (`locals.user = { id }`, `request` with JSON body) and returns the `Response`.
- `loadSaveRoute(clientFactory)` — `vi.resetModules()`, `vi.doMock("@/lib/supabase", () => ({ createClient: () => clientFactory() }))`, dynamic import of `@/pages/api/trips/index`, returns `POST`.
- `readTrips(userId)` / `readPoints(userId)` — admin reads filtered by the user, ordered deterministically.
- Missing env throws a clear error at helper load time.

#### 4. Harness smoke test

**File**: `tests/db/harness.test.ts`

**Intent**: Prove the harness itself before any behavior test relies on it.

**Contract**: creates a user, asserts the admin read sees zero trips/points for them, asserts the signed-in client can read its own (empty) `trips`, runs `cleanup` and asserts the user no longer exists.

### Success Criteria:

#### Automated Verification:

- Harness test passes against local Supabase: `npm run test:db`
- Default suite unchanged and does not pick up `tests/db/`: `npm test`
- Linting passes: `npm run lint`
- Type checking passes: `npx astro check`

#### Manual Verification:

- With Docker running and `npx supabase start` up, `npm run test:db` is green locally; with Supabase stopped it fails with the "run `npx supabase start`" message rather than skipping
- After the run, an admin query shows no leftover test users

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: Happy path and rejected input

### Overview

Prove "saved whole" and "rejected input persists nothing" on the real route and database.

### Changes Required:

#### 1. Save happy path

**File**: `tests/db/trips-save.test.ts`

**Intent**: A valid plan appears in the database exactly as sent, verified by an independent read.

**Contract**: a plan with city `"Lisbon"`, `day_count: 2`, day 1 with 3 points, day 2 with 2 points (names, coordinates and descriptions written as literals in the test; at least one point omits `description`, `latitude`, `longitude`). After `POST` → 201, the admin read must show: exactly 1 `trips` row for the user with `city = "Lisbon"` and `day_count = 2`; exactly 5 `trip_points` rows; distinct `day_number` set `{1, 2}`; per-day `order_index` equal to `0..n-1` in sent order; names/coordinates round-trip; omitted optional fields are NULL; every point's `user_id` equals the owner; every point's `trip_id` equals the trip's id. The response body is not used as the oracle.

#### 2. Rejected input persists nothing

**File**: `tests/db/trips-save.test.ts`

**Intent**: Every pre-write rejection leaves zero rows for the user.

**Contract**: table of cases, each asserting the status and that admin reads return 0 trips and 0 points: invalid JSON (400), day gap (`day_count: 3` with days 1 and 3 only → 400), `day_count` not matching the days (400), 21 points in one day (400), empty `city` (400), no user in `locals` (401). Literals only; no import of `MAX_TRIP_DAYS` or schema constants.

### Success Criteria:

#### Automated Verification:

- Happy-path test passes: `npm run test:db`
- Rejected-input cases pass (0 rows for each): `npm run test:db`
- Linting passes: `npm run lint`

#### Manual Verification:

- Mutation check: temporarily change `order_index: index` to `order_index: index + 1` in `src/pages/api/trips/index.ts`, confirm the happy-path test fails, then revert the change

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 3: Mid-write failures

### Overview

Characterise what happens when the save fails after the trip row exists, and pin the orphan-trip gap honestly.

### Changes Required:

#### 1. Database error with successful cleanup

**File**: `tests/db/trips-save-failure.test.ts`

**Intent**: A real database rejection of the points insert must leave nothing behind.

**Contract**: a plan whose first point name contains a NUL character (`"Bad\u0000Name"`), which zod accepts (`z.string().min(1)`) and Postgres `text` is hypothesised to reject. Expect 500 `save_failed`, 0 trips and 0 points for the user. If the first run shows Postgres accepts NUL, find another zod-passing value that the schema rejects (check `pointSchema`/column types, e.g. coordinate precision); if none exists, drop this case and record it in test-plan §6.6, since the injected cases below cover the same branch.

#### 2. Pinned known gaps (orphan trip)

**File**: `tests/db/trips-save-failure.test.ts`

**Intent**: Pin today's behaviour of the two paths that leave a trip with zero points, each marked as a KNOWN GAP so a later fix (single RPC/transaction) flips the test deliberately.

**Contract**: two cases using a wrapped real client.
- Exception path (L125): a Proxy over the signed-in client whose `from("trip_points")` throws; expected: 500 `unexpected_error` and exactly 1 trip with 0 points remaining (observed, not hoped).
- Failed cleanup (L114): a client built with a custom `fetch` that returns failure for the `trip_points` insert and for the `trips` delete; expected: 500 `save_failed` and exactly 1 trip with 0 points.

The test names and a comment state "KNOWN GAP: non-transactional save, see research.md" and the intended end state (0 trips) once a transaction exists. If a first run contradicts the expectation (e.g. a rejected `fetch` becomes an error result and cleanup succeeds), adjust the injection so the intended path is actually hit and record the finding in the Progress notes, not by loosening the assertion.

### Success Criteria:

#### Automated Verification:

- DB-error case leaves 0 trips and 0 points: `npm run test:db`
- Exception-path orphan is pinned (1 trip, 0 points): `npm run test:db`
- Failed-cleanup orphan is pinned (1 trip, 0 points): `npm run test:db`
- Linting passes: `npm run lint`

#### Manual Verification:

- Mutation check: temporarily remove the cleanup `delete` (L114) in the route, confirm the DB-error test fails, then revert the change
- Both pinned tests are clearly labelled KNOWN GAP and point to the possible RPC fix

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 4: No overwrite and CI wiring

### Overview

Pin the "never overwritten" guarantee in its only meaningful form today, run the suite in CI, and update the cookbook.

### Changes Required:

#### 1. Two accepts, two trips

**File**: `tests/db/trips-save.test.ts`

**Intent**: Guard the PRD guarantee against a future switch to upsert/replace semantics.

**Contract**: save the same plan twice as the same user. Assert two `trips` rows with different ids; after the second save the first trip's id, `city`, `day_count`, `created_at` and point count (5) are unchanged compared with a read taken right after the first save; total points 10. Literal expectations only.

#### 2. CI step in the smoke job

**File**: `.github/workflows/ci.yml`

**Intent**: Run the DB suite where local Supabase already runs, without adding a job.

**Contract**: in the `smoke` job, after "Start local Supabase", a step `npm run test:db`. No environment is passed by hand; the runner script derives it from `supabase status`. The `ci` job and `npm test` are untouched.

#### 3. Cookbook update

**File**: `context/foundation/test-plan.md`

**Intent**: Make the new pattern discoverable for later phases.

**Contract**: §3 Phase 2 status → `complete`; §4 table gains the `test:db` row and the quality gate (§5) "data isolation + persistence tests" notes persistence is wired; §6.2 replaces "Persistence pattern against local Supabase: TBD" with the harness description (config split, runner, per-test user, mock of `@/lib/supabase`, independent admin read); §6.6 gains "Phase 2" notes (orphan gap pinned, `postgrest-js` converting fetch rejection into an error result, no overwrite path yet, how to flip the pins after an RPC fix); `Last updated` line refreshed.

### Success Criteria:

#### Automated Verification:

- Two-accepts test passes: `npm run test:db`
- Whole DB suite passes through the runner: `npm run test:db`
- Default suite and lint pass: `npm test`, `npm run lint`
- CI workflow contains the DB step in the smoke job: `grep -n "test:db" .github/workflows/ci.yml`

#### Manual Verification:

- The CI `smoke` job on the pull request is green and its log shows the DB tests actually executed (not skipped)
- `test-plan.md` §3, §4, §5, §6.2 and §6.6 read correctly and match what shipped

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Testing Strategy

### Unit Tests:

- None; this change adds integration tests only.

### Integration Tests:

- Route `POST /api/trips` in-process against local Supabase: happy path, rejected input, mid-write failures (DB error, exception, failed cleanup), repeated accept.

### Manual Testing Steps:

1. Start Docker and `npx supabase start`, run `npm run test:db`, expect green.
2. Stop Supabase, run it again, expect a clear failure rather than a skip.
3. Apply each mutation check (Phase 2 and Phase 3) and revert.

## Performance Considerations

Each test performs a few HTTP round trips plus a `signUp`; expect seconds for the whole suite. Unique users avoid any serial dependency or database reset.

## Migration Notes

No schema or data changes. `src/db/database.types.ts` is only imported for types.

## References

- Related research: `context/changes/testing-plan-persistence/research.md`
- Test plan: `context/foundation/test-plan.md` (§2 Risk #2, §3 Phase 2, §6.1)
- Route under test: `src/pages/api/trips/index.ts:34-131`
- Seam / pattern: `src/lib/supabase.ts:6`, `tests/api/trips-generate.test.ts:14-51`
- Archived design acceptance: `context/archive/2026-09-26-generate-and-save-trip-plan/plan-brief.md:56,67`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: DB test harness

#### Automated

- [x] 1.1 Harness test passes against local Supabase: `npm run test:db` — b5c0caa
- [x] 1.2 Default suite unchanged and does not pick up `tests/db/`: `npm test` — b5c0caa
- [x] 1.3 Linting passes: `npm run lint` — b5c0caa
- [x] 1.4 Type checking passes: `npx astro check` — b5c0caa

#### Manual

- [x] 1.5 With Docker running and `npx supabase start` up, `npm run test:db` is green locally; with Supabase stopped it fails with the "run `npx supabase start`" message rather than skipping — b5c0caa
- [x] 1.6 After the run, an admin query shows no leftover test users — b5c0caa

### Phase 2: Happy path and rejected input

#### Automated

- [x] 2.1 Happy-path test passes: `npm run test:db` — 58430c6
- [x] 2.2 Rejected-input cases pass (0 rows for each): `npm run test:db` — 58430c6
- [x] 2.3 Linting passes: `npm run lint` — 58430c6

#### Manual

- [x] 2.4 Mutation check: temporarily change `order_index: index` to `order_index: index + 1` in `src/pages/api/trips/index.ts`, confirm the happy-path test fails, then revert the change — 58430c6

### Phase 3: Mid-write failures

#### Automated

- [x] 3.1 DB-error case leaves 0 trips and 0 points: `npm run test:db` — 4f37f80
- [x] 3.2 Exception-path orphan is pinned (1 trip, 0 points): `npm run test:db` — 4f37f80
- [x] 3.3 Failed-cleanup orphan is pinned (1 trip, 0 points): `npm run test:db` — 4f37f80
- [x] 3.4 Linting passes: `npm run lint` — 4f37f80

#### Manual

- [x] 3.5 Mutation check: temporarily remove the cleanup `delete` (L114) in the route, confirm the DB-error test fails, then revert the change — 4f37f80
- [x] 3.6 Both pinned tests are clearly labelled KNOWN GAP and point to the possible RPC fix — 4f37f80

### Phase 4: No overwrite and CI wiring

#### Automated

- [x] 4.1 Two-accepts test passes: `npm run test:db` — 156a8f6
- [x] 4.2 Whole DB suite passes through the runner: `npm run test:db` — 156a8f6
- [x] 4.3 Default suite and lint pass: `npm test`, `npm run lint` — 156a8f6
- [x] 4.4 CI workflow contains the DB step in the smoke job: `grep -n "test:db" .github/workflows/ci.yml` — 156a8f6

#### Manual

- [x] 4.5 The CI `smoke` job on the pull request is green and its log shows the DB tests actually executed (not skipped) — 156a8f6
- [x] 4.6 `test-plan.md` §3, §4, §5, §6.2 and §6.6 read correctly and match what shipped — 156a8f6
