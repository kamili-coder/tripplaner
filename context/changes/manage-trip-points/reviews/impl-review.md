<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Manage trip points: delete, add and edit

- **Plan**: context/changes/manage-trip-points/plan.md
- **Scope**: Full plan (3 of 3 phases)
- **Reviewed phases**: 1, 2, 3
- **Date**: 2026-11-26
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 2 warnings, 5 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | WARNING |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Success Criteria: all automated gates were run on this exact code before each commit (lint, lint:ui, tsc, npm test 133, test:db 42, build, smoke, full E2E 11/11) and were not re-run for this review (only plan.md/change.md changed since). Manual rows were confirmed by the user per phase. Break-checks went red for phases 1 and 2.

## Findings

### F1 — Concurrent adds can duplicate order_index or exceed the 20-point cap

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/pages/api/trips/[id]/points/index.ts (select existing → max+1 → insert)
- **Detail**: The POST reads the day's points, computes `max(order_index)+1`, checks the cap, then inserts, as separate statements. Nothing in the DB enforces uniqueness of `(trip_id, day_number, order_index)` or the cap, so a double submit from two tabs can write equal indexes or a 21st point. Display order then depends on unspecified tie-breaking in `daysForTrip` (sorts only by `order_index`). The plan accepted "two small queries"; the consequence is cosmetic, not data loss.
- **Fix A ⭐ Recommended**: Accept the risk and document it as best-effort ordering in a code comment (and a tie-break by `created_at` in `daysForTrip`)
  - Strength: Zero schema change; single-user MVP with a 10-day deadline; tie-break makes the order deterministic.
  - Tradeoff: The 21st-point race remains possible (harmless, UI caps at 20).
  - Confidence: HIGH — no migration needed, matches the plan's own decision.
  - Blind spot: Does not stop duplicates at the DB level.
- **Fix B**: Add a migration with a unique index on `(trip_id, day_number, order_index)` and retry once on 23505
  - Strength: DB-level guarantee against duplicate indexes.
  - Tradeoff: New migration, retry logic and tests; still no cap enforcement without a trigger.
  - Confidence: MEDIUM — existing rows may already contain duplicates from saved plans.
  - Blind spot: Have not checked existing data for duplicate `(trip_id, day_number, order_index)`.
- **Decision**: FIXED via Fix A (best-effort comment in the add route; `daysForTrip` sorts by day, `order_index`, then `created_at`; no migration)

### F2 — Delete and form submit can overlap inside one trip

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: src/components/trips/TripList.tsx (`formPending`, `formError`, `pendingTarget`, `openForm`)
- **Detail**: `formPending`/`formError` are shared by the open form, but Edit/Add triggers stay enabled while a request is in flight, so `openForm` can swap the form and the new form inherits the old request's pending state and error. A point delete and an edit can be in flight together, and a second delete overwrites `pendingTarget`, re-enabling the first delete's button mid-request (double-click risk).
- **Fix**: Keep one `busy` flag per trip (`formPending || pendingTarget !== null`) and disable all mutating controls (Edit, Add place, Delete, Delete trip) while it is true.
  - Strength: One-line derived flag, no new state; matches how `ConfirmDelete` already disables while pending.
  - Tradeoff: The user cannot start a second action until the first settles (a short wait).
  - Confidence: HIGH — the shared state is local to `TripItem`.
  - Blind spot: Have not checked the exact JSX to see where each trigger is rendered.
- **Decision**: FIXED (per-trip `busy` flag disables Edit, Add place, per-point Delete and Delete trip; `openForm`/`runDelete` return early; `ConfirmDelete` got an optional `disabled` prop; new E2E holds a DELETE in flight)

### F3 — A 404 on add/edit closes the form and discards the typed text; focus can be lost

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/useTripMutations.ts (404 → `ok: true` + notice), src/components/trips/TripList.tsx (`focusAfterClose`)
- **Detail**: For delete, treating 404 as "already removed" is right. For add and edit it closes the form with "That item was already removed.", losing the user's text, and the Edit trigger of a vanished point no longer exists, so focus falls to `body`.
- **Fix**: For add/edit keep the form open with the error on 404, or at least focus the day heading when `result.notice` is set (as `runDelete` does).
- **Decision**: FIXED (404 on add/edit keeps the form open with an error; no focus branch needed because add/edit no longer produce a notice; delete 404 unchanged)

### F4 — Day-full and day-out-of-range both show "Check the name and description."

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/pages/api/trips/[id]/points/index.ts (400 `invalid_input`), src/components/hooks/useTripMutations.ts
- **Detail**: Cap and day-range failures reuse `invalid_input`, so the UI message is misleading in the rare race from F1 (the Add button is disabled at 20).
- **Fix**: Return distinct codes (`day_full`, `invalid_day`) and map them to specific messages.
- **Decision**: FIXED (`day_full` and `invalid_day` codes with specific messages; API, DB and unit tests updated)

### F5 — Dependency side effect: @radix-ui/react-slot 1.3.3 → 1.5.0

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Scope Discipline
- **Location**: package-lock.json (verified: react-slot 1.3.3 → 1.5.0 via `@radix-ui/react-primitive@2.2.0`), package.json:26
- **Detail**: Adding `@radix-ui/react-label` (registry-generated, not named in the plan) bumped the `Button asChild` primitive across the app. Smoke and the full E2E passed after the change, which covers it.
- **Fix**: Mention the new dependency and the slot bump in the PR description; no code change.
- **Decision**: FIXED (dependency and slot bump recorded in `follow-ups/review-fixes.md` for the PR description)

### F6 — Small deviations from the plan not recorded in it

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Scope Discipline
- **Location**: src/components/trips/DayPointsList.tsx, tests/e2e/accepted-plan-persists.spec.ts, src/components/trips/KitchenSink.tsx, src/components/hooks/useTripMutations.ts
- **Detail**: (a) `DayPointsList` has four optional props instead of two slots (`renderPointEditor`, `registerDayHeading`) and is generic; row/heading classes changed slightly (`flex-wrap items-start`, `min-w-0 flex-1`, `outline-none`) so the unsaved plan review has a tiny visual delta (manual check 2.11 passed). (b) `accepted-plan-persists.spec.ts` was planned as comment-only but got three `tripToggle` locator replacements forced by the new "Delete trip {city}" button. (c) Kitchen sink "validation error" cell is an empty form that needs a click. (d) `MutationResult` success carries `notice?`, and `sessionExpired` is returned but unused by the UI. No item violates "What We're NOT Doing".
- **Fix**: Add a short addendum to the plan recording these deviations so the plan remains ground truth.
- **Decision**: FIXED (addendum added to plan.md above Progress)

### F7 — Accessibility and polish nits

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/components/trips/ConfirmDelete.tsx, src/components/trips/PointForm.tsx, src/pages/api/trips/**
- **Detail**: The trigger, confirm button and group share the same accessible name ("Delete X"), so screen readers announce it three times (group label could be "Confirm: Delete X"). `PointForm` disables inputs while pending, which drops focus from the field (`readOnly` keeps it). The `json()` response helper is duplicated in three route files. The Add button is disabled at 20 points with no explanation.
- **Fix**: Rename the group label, use `readOnly` while pending, optionally extract `json()` to a shared helper, and add a hint when the day is full.
- **Decision**: FIXED (group label `Confirm: <label>`, `readOnly` while pending, shared `json()` in `src/lib/api-response.ts`, hint when a day is full; kitchen sink got a full-day cell)

## Reviewer notes

- Dismissed reviewer claim: "`useTrips.refresh` may let an older response overwrite a newer one." `useTrips` aborts the previous fetch through an `AbortController` on each `refreshKey` change (src/components/hooks/useTrips.ts), so out-of-order overwrites do not occur.
- Clean areas confirmed by the reviewers: authz on every route (401 first, `z.uuid()` params), both ids matched for point routes (no IDOR), `.strict()` bodies (PATCH writes only `name`/`description`), generic error bodies, `reportError` without PII, two-step delete that sends the request only from the second button, status-region timer cleanup, no E2E anti-patterns (`waitForTimeout`, CSS locators). The reviewer read the unit/DB tests only by grep.
