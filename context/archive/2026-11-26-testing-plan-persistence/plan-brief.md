# Plan persistence tests (rollout Phase 2) — Plan Brief

> Full plan: `context/changes/testing-plan-persistence/plan.md`
> Research: `context/changes/testing-plan-persistence/research.md`

## What & Why

Prove, with integration tests against a real local Supabase, that an accepted trip plan is saved whole, that a failed save is characterised honestly, and that a second accept never replaces an earlier trip. This covers Risk #2 of the project test plan (PRD guardrail: an accepted plan is never silently lost or overwritten). The change is test-only.

## Starting Point

Saving is one route, `POST /api/trips`, that inserts a trip and then its points in two separate non-transactional calls, with a best-effort cleanup delete whose result is ignored. No test touches it or any database; `npm test` runs without Supabase, and CI has Supabase only in the `smoke` job. There is no overwrite path in code today: a repeated accept creates a duplicate trip.

## Desired End State

`npm run test:db` creates a fresh user per test, calls the real route and checks the database through an independent service-role read. It covers the happy path, rejected input, mid-write failures and repeated accepts, runs in the CI smoke job, and leaves `npm test` free of Docker. The orphan-trip gap is visible as named, pinned tests instead of an unwritten assumption.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Orphan-trip gap (exception after trip insert, failed cleanup) | Pin as KNOWN GAP, no production fix | Keeps the phase test-only; the archived plan accepted the MVP trade-off | Plan |
| How DB tests run in CI | Separate `npm run test:db`, step in the `smoke` job | `npm test` stays dependency-free and nothing is silently skipped, with no extra Supabase start | Plan |
| Test users and cleanup | Unique user per test via `signUp`, service-role independent reads, delete via admin API | Isolated tests that need no clean database or seed | Plan |
| Failure injection | NUL character in a point name plus a wrapped client (throwing `from`, failing `fetch`) | Covers DB error with cleanup, exception path and failed cleanup | Plan |
| Meaning of "never overwritten" | Two accepts of the same plan = two independent trips, first unchanged | There is no overwrite path; this guards against a later switch to upsert | Plan |
| Oracle | Independent admin read with literal expectations | A 201 or the route's own mapping would prove nothing | Research |
| Seam | Mock `@/lib/supabase` to return a real signed-in client | Exercises RLS and the user-id trigger, reuses the Phase 1 pattern | Research |

## Scope

**In scope:** harness (config, runner script, helpers), happy-path and rejected-input tests, mid-write failure tests including pinned gaps, two-accepts test, CI step in `smoke`, test-plan cookbook update.

**Out of scope:** production changes (RPC/transaction, catch-path cleanup), cross-user RLS and route-protection tests (rollout Phase 3), pre-commit hook and standalone CI job (rollout Phase 4), seed data, UI/e2e of the Accept button.

## Architecture / Approach

A second Vitest config (`tests/db/**`) keeps DB tests out of `npm test`. A runner script reads `supabase status -o env` and launches Vitest, failing loudly if Supabase is down. Each test signs up a unique user, mocks `@/lib/supabase` so the route uses that user's real client, imports the route and calls `POST`. Verification and cleanup use a service-role client; deleting the auth user cascades to its trips and points. Failure cases wrap the real client (throwing `from`, failing `fetch`).

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. DB test harness | Config split, `test:db` runner, helpers, harness smoke test | Local Supabase/Docker setup; env derivation from `supabase status` |
| 2. Happy path and rejected input | Whole-save and nothing-persisted-on-rejection tests | Over-reading the 201 body instead of the DB |
| 3. Mid-write failures | DB-error test plus two pinned orphan-trip gaps | The NUL hypothesis and fetch-rejection behaviour are unverified until the first run |
| 4. No overwrite and CI wiring | Two-accepts test, `smoke` job step, cookbook update | CI Supabase services subset might lack something the runner needs |

**Prerequisites:** Docker running and `npx supabase start` locally (Docker was off during research).
**Estimated effort:** ~2-3 sessions across 4 phases.

## Open Risks & Assumptions

- Postgres rejecting a NUL character and PostgREST bulk insert being all-or-nothing are unverified until the first run; the plan has a fallback for the former.
- postgrest-js most likely turns a rejected `fetch` into an error result, so the `catch` path needs a client-level throw; the first run decides, and tests assert observed behaviour.
- Pinning the orphan gap means Risk #2 is only partly protected until a transactional save exists.
- Pinning "two accepts = two trips" could conflict with a future product decision about deduplication.
- Whether the Accept button is disabled during save (duplicate-submit exposure) is not covered.

## Success Criteria (Summary)

- `npm run test:db` is green locally and in the CI `smoke` job, and its tests actually execute there.
- Deliberately breaking the route (wrong `order_index`, removed cleanup) turns the matching test red.
- `npm test` still runs without Docker and test-plan §6.2 documents the persistence pattern.
