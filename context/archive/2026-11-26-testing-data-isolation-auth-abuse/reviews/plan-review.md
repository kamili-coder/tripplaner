<!-- PLAN-REVIEW-REPORT -->
# Plan Review: Data isolation, auth and abuse tests (test-plan Phase 3)

- **Plan**: context/changes/testing-data-isolation-auth-abuse/plan.md
- **Mode**: Deep (inline verification, no sub-agent)
- **Date**: 2026-11-26
- **Verdict**: REVISE → SOUND after fixes
- **Findings**: 0 critical, 4 warnings, 2 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| End-State Alignment | PASS |
| Lean Execution | PASS |
| Architectural Fitness | PASS |
| Blind Spots | WARNING |
| Plan Completeness | WARNING |

## Grounding
7/7 paths ✓, symbols ✓, brief↔plan ✓, Progress↔Phase 16/16 ✓

## Findings

### F1 — Smoke harness can't send what Phase 3 needs
- **Severity**: WARNING · **Impact**: MEDIUM · **Dimension**: Plan Completeness · **Location**: Phase 3 §1
- **Detail**: `request()` supports only form bodies and the jar cookie; plan needs JSON POSTs and a garbage auth cookie whose name is URL-derived.
- **Fix**: extend `request()` with `json`/`cookie`; derive cookie name from the jar.
- **Decision**: FIXED (Fix in plan)

### F2 — Probe `/trips/.` never reaches the server
- **Severity**: WARNING · **Impact**: LOW · **Dimension**: Blind Spots · **Location**: Phase 3 §1
- **Detail**: fetch normalizes the dot segment to `/trips/`.
- **Fix**: drop the probe and note the limitation.
- **Decision**: FIXED (Fix in plan)

### F3 — Conditional middleware fix can introduce a 500 and misses the dev-only check
- **Severity**: WARNING · **Impact**: MEDIUM · **Dimension**: Blind Spots · **Location**: Phase 3 §2
- **Detail**: naive `decodeURIComponent` throws on malformed `%`; dev-only check uses the same raw `startsWith`.
- **Fix**: probes `/%64ev/kitchen-sink` and malformed `%`; one safe normalization helper for all three checks.
- **Decision**: FIXED (Fix in plan)

### F4 — Mutation check and RLS cases miss the realistic regressions
- **Severity**: WARNING · **Impact**: MEDIUM · **Dimension**: Blind Spots · **Location**: Phase 1 §2, 1.5
- **Detail**: dropping a select policy hides rows rather than exposing them; user_id reassignment and moving a point into A's trip were untested.
- **Fix**: loosen-to-`using (true)` mutation; two extra cases.
- **Decision**: FIXED (Fix in plan)

### F5 — `bodies` assertion on a city with `"""` or newline
- **Severity**: OBSERVATION · **Impact**: LOW · **Dimension**: Plan Completeness · **Location**: Phase 2 §2
- **Detail**: request body is JSON (escaped); retry uses setTimeout.
- **Fix**: parse JSON body; use `settle`.
- **Decision**: FIXED (Fix in plan)

### F6 — Progress titles differ from Success Criteria wording
- **Severity**: OBSERVATION · **Impact**: LOW · **Dimension**: Plan Completeness · **Location**: Progress 1.5, 3.2
- **Detail**: wording drift.
- **Fix**: align titles.
- **Decision**: FIXED (Fix in plan)
