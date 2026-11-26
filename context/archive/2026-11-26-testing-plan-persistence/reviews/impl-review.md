<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Plan persistence tests (rollout Phase 2)

- **Plan**: context/changes/testing-plan-persistence/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-11-26
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 4 warnings, 3 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Automated criteria re-run: `npm run test:db` 12/12, `npm test` 42/42, `test:db` step present in `ci.yml:51`, no `src/` diff vs `origin/main`. Lint of the whole repo is red only because of the known CRLF baseline (accepted).

## Findings

### F1 — Test suite can hit the local sign-up rate limit

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: tests/helpers/supabase-db.ts:44, supabase/config.toml:190
- **Detail**: One run creates 12 users (`sign_in_sign_ups = 30` per 5 min per IP). Three runs within 5 minutes (watch mode, retries) hit 429, shown as "Test user sign-up failed". In CI the smoke test also signs up, so the margin is small.
- **Fix**: Create one user per file in `beforeAll` and rely on per-test row cleanup, or raise the limit in the local config.
  - Strength: Fewer sign-ups (about 4 per run); removes a flaky infrastructure failure.
  - Tradeoff: Tests in a file share a user, so each test must clean its own rows or assert on deltas.
  - Confidence: MED — the limit is confirmed in config; the real run count in CI was not measured.
  - Blind spot: Whether the limit counts per IP the way the subagent assumed.
- **Decision**: FIXED via Fix now (one user per file, rows cleared per test; 4 sign-ups per run, test:db 12/12)

### F2 — No guard that the DB tests target a local Supabase

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: tests/helpers/supabase-db.ts:18-27
- **Detail**: Via `npm run test:db` the env comes from `supabase status`, so it is safe. Running `vitest -c vitest.db.config.ts` directly with a production `SUPABASE_URL` and a service key would create and delete users there.
- **Fix**: In the helper, throw unless the `SUPABASE_URL` host is `127.0.0.1`, `localhost` or `[::1]`.
- **Decision**: FIXED via Fix now (host guard in tests/helpers/supabase-db.ts)

### F3 — Rejected-input cases assert only status and row count

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: tests/db/trips-save.test.ts (rejected table)
- **Detail**: A case could pass for the wrong reason (e.g. a 400 from a different check). The expected `error` string (`invalid_json`, `invalid_input`, `unauthorized`) is not asserted.
- **Fix**: Add the expected `error` literal to each table row and assert it.
- **Decision**: FIXED via Fix now (expected `error` literal asserted in every rejected case)

### F4 — Half-successful sign-up leaks a user

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: tests/helpers/supabase-db.ts:44-47
- **Detail**: If `signUp` returns a user but no session (e.g. confirmations enabled), the helper throws without cleanup, leaving the user in the database.
- **Fix**: On that error path call `admin.auth.admin.deleteUser(data.user.id)` when `data.user` exists.
- **Decision**: FIXED via Fix now (half-successful sign-up user is deleted)

### F5 — DB test step gates the smoke job and has no timeout

- **Severity**: 💡 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: .github/workflows/ci.yml:50-51
- **Detail**: A failing DB test aborts the `smoke` job before the preview and auth smoke, hiding that signal; `deploy` depends on `smoke`. The job has no `timeout-minutes`. This matches the plan (step in the smoke job, no new job).
- **Fix**: Add `timeout-minutes` to the job; keep the step where it is.
  - Strength: Keeps the plan's single-`supabase start` design.
  - Tradeoff: A DB failure still hides smoke results.
  - Confidence: HIGH — behaviour follows from step ordering.
  - Blind spot: Whether you prefer a separate job despite the second `supabase start`.
- **Decision**: FIXED via Fix now (timeout-minutes: 15 on the smoke job)

### F6 — Runner calls `supabase status` without a timeout

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/run-db-tests.mjs:11
- **Detail**: A hung Docker would block the run indefinitely.
- **Fix**: Add `timeout: 60_000` to the status `spawnSync`.
- **Decision**: FIXED via Fix now (timeout: 60_000 on supabase status)

### F7 — Second trip identified by array index

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: tests/db/trips-save.test.ts (two-accepts test)
- **Detail**: `trips[1]` relies on `created_at` ordering; practically safe, but the second trip can be found as "the one whose id is not the first trip's id".
- **Fix**: Select the second trip by id inequality instead of index.
- **Decision**: FIXED via Fix now (second trip selected by id inequality)
