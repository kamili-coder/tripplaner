---
date: 2026-11-26T14:30:00+01:00
researcher: Claude (Sonnet 5.5)
git_commit: 0d7e0782c31bdde6952cfcbf946adc8941168a18
branch: main
repository: tripplaner
topic: "Risk #2 - plan persistence: saved whole, no partial data, never overwritten (rollout Phase 2)"
tags: [research, codebase, api-trips, supabase, persistence, testing]
status: partial
last_updated: 2026-11-26
last_updated_by: Claude (Sonnet 5.5)
---

# Research: Plan persistence (Risk #2)

**Git Commit**: 0d7e078 (main; the working tree has unrelated uncommitted skill-file edits, none touching the save path)

## Research Question

Ground test-plan §2 Risk #2 / rollout Phase 2: on the real save path, what do "saved whole", "mid-write failure leaves no partial data" and "never overwritten" mean in code, where can each fail, and what is the cheapest integration test against local Supabase that does not copy expected values from production code?

## Summary

- The whole save path is one function: `POST` in [src/pages/api/trips/index.ts:34-131](src/pages/api/trips/index.ts:34). It makes two **separate, non-transactional** PostgREST calls: insert one `trips` row (L80-84), then one bulk insert of `trip_points` (L108). There is no RPC, DB function or transaction wrapper (a grep of `src` for `.rpc(`/`.upsert(`/`.update(` found none; the only `.delete(` is the cleanup at L114).
- **Partial data is possible.** If the points insert returns an error, a *best-effort* `delete` of the trip runs (L114) with its result ignored. If that delete fails, a `trips` row with zero `trip_points` remains. A thrown exception after step 1 (L125-129) skips cleanup entirely. The archived plan accepted the non-transactional design as an MVP risk (`context/archive/2026-09-26-generate-and-save-trip-plan/plan-brief.md:67`).
- **"Overwritten" has no code path on the inspected tree.** The route only inserts (new `gen_random_uuid()` id, no unique constraint on `trips`), and no other route writes `trips`/`trip_points` (`src/pages/api` contains only `auth/*`, `trips/generate.ts`, `trips/index.ts`). The realistic reading today is the inverse: a repeated accept creates a **duplicate** trip, never a replacement. Overwrite becomes testable only when edit/delete slices (S-02/S-03) land.
- Saved shape: days are not a table. "Number of days" = `trips.day_count` plus the distinct `trip_points.day_number` values; `order_index` = array position within the day (L94-98). Omitted `description`/`latitude`/`longitude` become NULL.
- **Nothing below was executed against a database**: the Docker daemon is not running in this session (`docker ps` failed), so local Supabase could not be started. Items marked *unverified* need a first run. Hence `status: partial`.

## Detailed Findings

### Save path and validation order

- Order of rejection: 401 if no `locals.user` (L35); 400 `invalid_json` (L44-50); zod `saveRequestSchema` → 400 `invalid_input` (L25-32, L52-58); `hasValidDayCount` → 400 (L62-67); `createClient` null → 500 (L69-75). All of these return before any DB write, so rejected input persists nothing (this inspected path).
- Input caps: city ≤100, day_count 1-14, 1-14 days, 1-20 points/day, name ≤200, description ≤2000 (L16-32).
- Day coverage `1..day_count` exactly once: [src/lib/services/itinerary-schema.ts:100-114](src/lib/services/itinerary-schema.ts:100).

### Write sequence and failure handling

- Step 1: `trips` insert with `user_id` from `locals.user.id`; an error returns 500 `save_failed`, nothing to clean (L80-91).
- Step 2: a single `insert(pointsToInsert)`, one PostgREST request. Reasoned (not run): one request = one SQL statement, so the points are all-or-nothing among themselves. *Unverified.*
- Step 3 on points error: `delete().eq("id", trip.id)`, result discarded, then 500 `save_failed` (L110-119). The response never reveals whether cleanup worked.
- A thrown exception (e.g. network) inside the `try` after step 1 skips the cleanup and returns 500 `unexpected_error` (L125-129). This is a second partial-write path, distinct from "points insert returned an error".
- Success returns 201 with `{...trip, trip_points}` from `.select()` (L121). The 201 is the route's own echo; it does not prove rows persist independently, matching the plan's "must challenge".

### Schema

- [supabase/migrations/20260926141148_create_trips_schema.sql](supabase/migrations/20260926141148_create_trips_schema.sql): `trips.day_count` has only `check (day_count > 0)`; `trip_points.day_number` `check (> 0)`; `latitude/longitude numeric(9,6)`; FK `trip_id ... on delete cascade` (deleting a trip removes its points). No uniqueness on (user, city) or (trip, day, order), so duplicates are allowed.
- Trigger `set_trip_points_user_id` (security definer) overwrites `trip_points.user_id` from the parent trip on insert/update; the route still passes `user_id` only to satisfy generated types (route L96-98). RLS: per-operation own-row policies on both tables.
- The 14-day upper bound exists only in zod, not in the DB (plan-brief L69); a second write path would bypass it, and none exists today.

### Existing tests and helpers

- Test files: `tests/api/trips-generate.test.ts`, `tests/services/gemini.test.ts`, helpers `gemini-stub.ts`, `timers.ts`. **No test touches `POST /api/trips` or a database** (listing of `tests/`).
- Pattern to reuse: `vi.resetModules()` + `vi.doMock("astro:env/server")` + `vi.doMock("@/lib/supabase", () => ({ createClient }))`, dynamic route import, fake context `{ locals: { user }, request }` ([tests/api/trips-generate.test.ts:14-51](tests/api/trips-generate.test.ts:14)). For persistence, the mocked `createClient` would return a **real** `@supabase/supabase-js` client signed in as a test user, so RLS and the trigger are exercised.
- `vitest.config.ts`: node env, `include: tests/**/*.test.ts`; `npm test` has no Supabase dependency today.
- No `supabase/seed.sql` exists although `config.toml` `[db.seed]` points to it. Local ports: API 54321, DB 54322. `[auth.email] enable_confirmations = false`, so test users can be created via `signUp` without an inbox.

### CI

- The `ci` job (lint, test, build) has **no Supabase**; only the `smoke` job runs `supabase start` (`.github/workflows/ci.yml`). A Supabase-backed test inside `npm test` would fail in `ci` unless env-gated or given its own job. This couples to Phase 4 (quality-gates wiring); Phase 2 must decide how to leave it.

## Test-design implications (for /10x-plan)

Layer: integration, route `POST` in-process against real local Supabase, with assertions made by an independent read of the DB (separate client or service role), never from the 201 body.

Candidate behaviors, expected values as literals:

1. Happy path: a 2-day plan with 3 + 2 points → exactly 1 `trips` row (`day_count=2`), 5 `trip_points`, day_number set {1,2}, per-day `order_index` 0..n-1, names/coords round-trip, omitted optional fields NULL, `trip_points.user_id` equal to the owner.
2. Rejected input (day gap, wrong count, >20 points, no user) → 0 rows for that user.
3. Mid-write failure → 0 trips and 0 points for that user. Two injection routes: (a) a real DB rejection that zod lets through: a point name containing a NUL character is accepted by `z.string().min(1)` but Postgres `text` rejects it (*unverified hypothesis*, confirm on first run); (b) a wrapper client whose `fetch` throws for the `trip_points` request, which covers the L125 path. By reading, (b) **leaves an orphan**, so expect that test to fail and expose a real bug, or pin it as a known gap.
4. Compensating delete also fails → documents the orphan-trip gap. Fix (single RPC/transaction) vs. pin the gap is a plan decision.
5. "Never overwritten": two accepts of the same plan → two independent trips, first row unchanged (id, day_count, point count). Guards against a future switch to upsert.

Anti-patterns: do not import `MAX_TRIP_DAYS` or reuse the route's row mapping for expectations (oracle problem, test-plan §6.1). Risk #2's §2 Source cites interview/PRD only, so there is no misleading hot-spot to correct.

## Code References

- `src/pages/api/trips/index.ts:80-91` trips insert; `:108` points insert; `:110-119` best-effort cleanup; `:125-129` catch without cleanup
- `src/lib/services/itinerary-schema.ts:100-114` `hasValidDayCount`
- `supabase/migrations/20260926141148_create_trips_schema.sql` tables, cascade FK, user_id trigger, RLS
- `src/lib/supabase.ts:6-19` `createClient`, the seam to mock
- `tests/api/trips-generate.test.ts:14-51` route-import / fake-context pattern
- `.github/workflows/ci.yml` Supabase only in `smoke`

## Architecture Insights

- Atomicity is delegated to a client-side compensating action instead of the database. Moving both writes into one Postgres function would remove the partial-state class, but that is a production change outside a test-only phase.
- Middleware resolves the user from cookies and guards `/api/trips` (src/middleware.ts:8-45); route-level tests with a fake `locals.user` bypass it, so route protection belongs to Phase 3.

## Historical Context (from prior changes)

- `context/archive/2026-09-26-generate-and-save-trip-plan/plan.md:139` - supported: non-transactional two-step insert accepted deliberately. Partly superseded: the shipped code adds best-effort cleanup beyond that plan.
- `plan-brief.md:56,67` - supported: "Insert-order failure between trips and trip_points rows (no transaction)" flagged as the Phase 2 risk.
- `plan.md:24` - contradicted in detail: says the insert payload should omit `user_id`; the route passes it (type requirement) and the trigger overwrites it.
- `context/foundation/prd.md:40` - guardrail "accepted, saved plan is never silently lost or overwritten".
- `context/archive/2026-11-18-testing-gemini-boundary/` - Phase 1 conventions (test-plan §6.5).

## Related Research

- `context/archive/2026-11-18-testing-gemini-boundary/research.md`

## Open Questions

1. Is the orphan-on-failed-cleanup / thrown-exception path an acceptable known gap to pin, or should Phase 2 include a production fix (RPC transaction)? This decides whether tests are regression guards or bug-finders.
2. How do Supabase-backed tests run in CI: a separate job, or an env-gated skip in `npm test`? (Affects Phase 4 and whether `npm test` stays dependency-free.)
3. Test-user and cleanup strategy: unique email per run via `signUp` plus deletes by user, vs. `supabase db reset`. A service-role key (from `supabase status`) is needed for independent reads/cleanup.
4. The NUL-character failure injection and PostgREST all-or-nothing bulk insert are unverified until Docker/Supabase is available.
5. Does the Accept button stay disabled during save (duplicate-submit risk)? `isSaving` is set at TripGeneratorFlow.tsx:145, but its use on the button was not inspected.
