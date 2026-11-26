<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Split /trips into the trip list and a /trips/new generator

- **Plan**: context/changes/trips-new-split/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3
- **Date**: 2026-11-26
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 1 observation

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Success criteria: lint, lint:ui, test (74), build, smoke and Playwright (6/6) passed at the end of each phase; manual items 1.7-3.9 confirmed by the user. Scope: only extra is the user-requested `centered` prop in AppLayout.

## Findings

### F1 — Accept stays clickable while navigation is pending (duplicate trip)

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/trips/TripGeneratorFlow.tsx:161-168
- **Detail**: After a successful save, `window.location.assign()` is followed by `finally { setIsSaving(false) }`. Accept/Discard are re-enabled while the page is still unloading, and the beforeunload guard is already disarmed, so a second click on Accept POSTs /api/trips again and creates a duplicate trip.
- **Fix**: Reset `isSaving` only on failure paths (the `!ok` branch and the catch), not on success.
- **Decision**: FIXED (Fix now) - isSaving reset only on failure paths

### F2 — beforeunload handler lacks returnValue; disarm is permanent

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/useBeforeUnloadWarning.ts:3-5
- **Detail**: The handler only calls `preventDefault()`; some browsers (older Safari) also need `event.returnValue = ""`. Also, after `disarm()` the guard is not re-armed while `active` stays true, so if `assign` throws the user is left in review unguarded (rare).
- **Fix**: Add `event.returnValue = ""` in the handler.
- **Decision**: SKIPPED - returnValue is flagged by ESLint no-deprecated; current browsers honour preventDefault()

### F3 — Saved status region is inserted with its content

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality (accessibility)
- **Location**: src/components/trips/TripsPanel.tsx:29-35
- **Detail**: The `role="status"` Alert is mounted already containing text after the list fetch resolves. Many screen readers do not announce live regions inserted with content; the reliable pattern is an always-mounted region updated afterwards (as the old generator live region did). Manual check 2.9 (screen reader) was a spot check only.
- **Fix**: Keep an always-mounted `<div role="status" className="sr-only">` that receives the message when `savedTrip` is set, and mark the visual Alert as non-live (no role).
  - Strength: Matches the previous live-region pattern in this repo and is announced reliably.
  - Tradeoff: Small added markup; message exists twice (visual + sr-only), the visual one must not be a live region.
  - Confidence: MED — depends on the screen reader; not tested with one here.
  - Blind spot: No real screen-reader run.
- **Decision**: FIXED (Fix now) - always-mounted sr-only role=status region; visual Alert is aria-hidden

### F4 — Hydration safety relies on an implicit invariant

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Architecture
- **Location**: src/components/hooks/useSavedTripId.ts:9-12
- **Detail**: The lazy initializer returns null on the server and the param on the client; it is hydration-safe only because `trips` is null on first render. This dependency is not documented.
- **Fix**: Add a one-line comment stating the invariant.
- **Decision**: FIXED (Fix now) - invariant documented in useSavedTripId
