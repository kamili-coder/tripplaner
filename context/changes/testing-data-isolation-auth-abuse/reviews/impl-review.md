<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Data isolation, auth and abuse tests (test-plan Phase 3)

- **Plan**: context/changes/testing-data-isolation-auth-abuse/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-11-26
- **Verdict**: APPROVED
- **Findings**: 0 critical 0 warnings 3 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | PASS |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Evidence: no change under `src/` (middleware untouched, as planned when no probe bypassed it); `npm test` 57/57, `npm run test:db` 24/24, smoke 31/31 on the production preview; break-checks done for city limit (2 tests red) and `/trips` protection (5 smoke steps red).

## Findings

### F1 — Mutation check 1.5 not met literally for `trip_points_update_own`

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: tests/db/trips-isolation.test.ts
- **Detail**: Loosening `trip_points_update_own` alone fails no test: Postgres also applies the SELECT policy to the updated row, so `trip_points_select_own` masks it. Loosening select + update together fails 3 tests. User accepted; documented in test-plan §6.6.
- **Fix**: None required; optionally add a test that isolates the update policy.
- **Decision**: SKIPPED (accepted earlier, documented in test-plan 6.6)

### F2 — Anon read assertion accepts either denial shape

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: tests/db/trips-isolation.test.ts (anon cannot read)
- **Detail**: Plan asked to assert whichever shape PostgREST returns and name it; the test accepts `data ?? []` equal to empty without naming which occurs.
- **Fix**: Run once, then assert the observed shape (error code or empty) explicitly.
- **Decision**: FIXED (anon read asserts observed shape: 200, error null, empty data)

### F3 — Repo-wide `npm run lint` not green locally (pre-existing CRLF)

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: plan.md items 1.3, 2.3, 3.3
- **Detail**: Items ticked on the basis of ESLint over changed files; full `npm run lint` fails on Windows autocrlf CRLF noise that also exists on a clean stash (already recorded in test-plan §6.6 Phase 1). CI (LF) unaffected.
- **Fix**: None; verify on CI.
- **Decision**: SKIPPED (CI on LF unaffected)
