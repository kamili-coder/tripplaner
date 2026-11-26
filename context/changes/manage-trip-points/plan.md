# Manage trip points: delete, add and edit Implementation Plan

## Overview

Saved trips are read-only today: the list on `/trips` can only expand a trip and show its points. This change merges roadmap slices S-02 (add and edit points, FR-007/FR-008) and S-03 (delete a point or a whole trip, FR-009/FR-010) into one change, delivered in two shippable phases plus a gate phase. The user manages points inline in the existing expandable trip item; there is no separate trip detail page and no schema change.

## Current State Analysis

- `/trips` renders `TripsPanel` → `TripList` → `TripItem`; a trip expands inline and shows `DayPointsList` (`src/components/trips/TripList.tsx`, `src/components/trips/DayPointsList.tsx`). There is no trip detail view.
- Days are derived from the points (`groupPointsByDay` in `TripList.tsx`), so a day whose points are all gone would vanish while `trips.day_count` stays.
- The only trip routes are `POST`/`GET /api/trips` (`src/pages/api/trips/index.ts`) and `POST /api/trips/generate`. No update or delete route exists; the E2E suite cleans up through PostgREST because of that (`tests/e2e/helpers.ts`).
- Schema and RLS already allow what we need: `trips`/`trip_points` have per-operation `for update`/`for delete` policies on `auth.uid() = user_id`, `trip_points.trip_id` cascades on delete, and a trigger keeps `trip_points.user_id` equal to the parent trip's owner (`supabase/migrations/20260926141148_create_trips_schema.sql`).
- `/api/trips*` is already in `PROTECTED_ROUTES`, so new nested routes get the JSON 401 for free (`src/middleware.ts`).
- `useTrips` loads the list once and exposes `refresh()`, which keeps the previous list visible while refetching (`src/components/hooks/useTrips.ts`).
- Save-side limits (name ≤ 200, description ≤ 2000, ≤ 20 points per day) live as private constants in `src/pages/api/trips/index.ts`.
- `src/components/ui/` has `alert`, `button`, `card`, `input`, `skeleton`, `spinner`; no `textarea` or `label`.
- PRD guardrail: "an accepted, saved plan is never silently lost or overwritten"; PRD leaves a confirmation step for deletes as an implementation consideration.

## Desired End State

On `/trips`, an expanded trip shows every day from 1 to `day_count` (empty days included). Each point has Edit and Delete controls; each day has an "Add place" control; the trip has a Delete trip control. Deleting a point or a trip needs an inline "Are you sure?" confirmation. Adding or editing a point uses one inline form (name + description). After every mutation the list reflects the database. A user can never modify or delete another user's data.

Verification: the Vitest API and RLS suites pass, the E2E specs for delete and add/edit pass against local Supabase, and `npm run lint`, `lint:ui`, `build` and `smoke` are green.

### Key Discoveries:

- No migration is needed: the UPDATE and DELETE policies and the `ON DELETE CASCADE` already exist (`supabase/migrations/20260926141148_create_trips_schema.sql`).
- Under RLS a foreign or unknown row is not an error: supabase-js returns an empty result for UPDATE/DELETE (documented in `tests/db/trips-isolation.test.ts`), so the routes must `.select()` the mutated rows and map "zero rows" to 404.
- `GET /api/trips` also filters `.eq("user_id", …)`, so RLS tests must use the user's own client, not that route (same rule as `tests/db/trips-isolation.test.ts`).
- `DayPointsList` is shared with the unsaved plan review (`PlanReview.tsx`), so new per-point actions must be optional props that leave that screen unchanged.
- Existing route pattern to follow: JSON 401 check on `context.locals.user`, zod `safeParse`, `createClient(...)`, `reportError(...)` with `user_id`, JSON error bodies (`src/pages/api/trips/index.ts`).

## What We're NOT Doing

- No trip detail page, no routing changes; everything stays inline in the expanded trip item.
- No moving a point to another day, no reordering, no editing coordinates (latitude/longitude are not displayed anywhere today).
- No renaming the city or changing `day_count`; no adding or removing days.
- No undo, soft delete or `deleted_at` column; deletion is permanent after one confirmation.
- No modal dialog and no new dependency for confirmation (no `@radix-ui/react-alert-dialog`).
- No optimistic updates; the list is refetched after each successful mutation.
- No new DB migration and no change to RLS policies.

## Implementation Approach

Backend first, in the same pattern as the existing route: three nested route files under `src/pages/api/trips/[id]/`, each validating with zod and mapping "no row" to 404. The shared point limits move out of `index.ts` into `src/lib/services/itinerary-schema.ts` so save, add and edit enforce the same bounds. The UI extends `TripItem` and `DayPointsList` with optional action slots, adds a small `ConfirmDelete` inline control and a `PointForm` used for both add and edit, and calls `useTrips().refresh()` after each success. Phase 1 (delete) ends in a mergeable state; phase 2 (add/edit) builds on its row-level action layout; phase 3 is the visual gate and the full verification pass.

## Critical Implementation Details

- **Zero-row mutations**: every UPDATE/DELETE must chain `.select()` and treat an empty array as `404 not_found`. Without this, a foreign trip id returns 200 and nothing happens.
- **Order index on add**: the server computes `order_index` as `max(order_index) + 1` for that trip and day (0 for an empty day); the client never sends it. Gaps left by deletes are fine because the UI only sorts.
- **Day bound on add**: `day_number` must satisfy `1 ≤ day_number ≤ trip.day_count`; the route loads the trip through the user's client first (RLS gives 404 for a foreign trip) and answers 400 `invalid_input` for an out-of-range day. The 20-points-per-day cap from the save schema also applies (400 `invalid_input`).
- **Focus after a mutation**: after deleting a point focus moves to the heading of its day; after deleting a trip it moves to the "Your trips" heading; after saving an add/edit form it returns to the control that opened it. The existing always-mounted `role="status"` region announces "Place added / updated / deleted" and "Trip deleted".

## Phase 1: Delete a point and delete a trip (S-03)

### Overview

Adds the two DELETE routes, the inline confirmation control, row-level and trip-level delete buttons, and rendering of every day 1..`day_count` (so an emptied day stays visible). Mergeable on its own.

### Changes Required:

#### 1. Shared point limits

**File**: `src/lib/services/itinerary-schema.ts` (and `src/pages/api/trips/index.ts`)

**Intent**: Move the save-time limits and the stricter point schema out of the save route so add/edit can reuse them, without changing the save behavior.

**Contract**: Export `MAX_POINT_NAME_LENGTH` (200), `MAX_POINT_DESCRIPTION_LENGTH` (2000), `MAX_POINTS_PER_DAY` (20) and `savePointSchema` from `itinerary-schema.ts`; `index.ts` imports them. `tests/api` and `tests/db` save tests stay green unchanged.

#### 2. Delete trip route

**File**: `src/pages/api/trips/[id].ts` (new, `export const prerender = false`)

**Intent**: Delete one trip of the signed-in user; its points go with it through the existing cascade.

**Contract**: `DELETE /api/trips/:id` → 204 on success; 401 `unauthorized` without a session; 400 `invalid_input` when `:id` is not a UUID (zod); 404 `not_found` when no row was deleted (unknown or foreign id); 500 `delete_failed` with `reportError("trips.delete.failed", …)`; 500 `supabase_not_configured` like the other routes. Uses `.delete().eq("id", id).select("id")`.

#### 3. Delete point route

**File**: `src/pages/api/trips/[id]/points/[pointId].ts` (new, `prerender = false`; this phase adds only `DELETE`, phase 2 adds `PATCH` to the same file)

**Intent**: Delete one point of a trip the user owns.

**Contract**: `DELETE /api/trips/:id/points/:pointId` → 204; same 401/400/404/500 mapping as above, matching on both `id = pointId` and `trip_id = :id` so a point is never deleted through the wrong trip; `reportError("trips.points.delete.failed", …)`.

#### 4. Inline confirmation control

**File**: `src/components/trips/ConfirmDelete.tsx` (new)

**Intent**: A reusable inline control: a "Delete" button that, once clicked, is replaced in place by "Are you sure? Delete / Cancel", with Escape cancelling and focus staying inside the control.

**Contract**: Props `{ label: string; confirmLabel: string; pending: boolean; error?: string | null; onConfirm: () => void }`. The confirm button's accessible name names the target ("Delete Wawel Castle"). While `pending` both buttons are disabled and a `Spinner` shows. Uses only token classes and existing `ui/` components.

#### 5. Mutation hook

**File**: `src/components/hooks/useTripMutations.ts` (new)

**Intent**: One place for the `fetch` calls (delete trip, delete point in this phase; add and edit in phase 2), error-message mapping and the pending state, so components stay presentational.

**Contract**: Returns `{ deleteTrip(id), deletePoint(tripId, pointId) }`, each resolving to `{ ok: true } | { ok: false; error: string; sessionExpired: boolean }`; messages for 401 (session expired), 404 ("already removed"), network and generic failure; a 404 is treated as success for the UI refresh but reported in the status line.

#### 6. List UI: all days, delete controls

**File**: `src/components/trips/TripList.tsx`, `src/components/trips/DayPointsList.tsx`, `src/components/trips/TripsPanel.tsx`

**Intent**: Build the day list as 1..`day_count` (empty day shows "No places yet"), add an optional per-point actions slot and per-day footer slot to `DayPointsList` (default rendering unchanged for `PlanReview`), a trip-level Delete trip control in the expanded panel, and refresh the list after a successful delete.

**Contract**: `groupPointsByDay` becomes `daysForTrip(trip)` returning exactly `day_count` entries. `DayPointsList` gains optional `renderPointActions?(point)` and `renderDayFooter?(day)`; points keep stable keys by id for saved trips. `TripList` receives an `onChanged` callback (wired to `refresh` in `TripsPanel`) and an announce function for the status region. The "N places" count in the item header stays derived from `trip_points.length`.

#### 7. Tests

**File**: `tests/api/trips-delete.test.ts` (new), `tests/db/trips-delete.test.ts` (new), `tests/e2e/delete-trip-and-point.spec.ts` (new)

**Intent**: Cover the contract at three levels, following `tests/api/trips-generate.test.ts`, `tests/db/trips-isolation.test.ts` and the seed E2E.

**Contract**: API: 401, non-UUID 400, 404 on zero rows, 204 on success, 500 with error body free of upstream text. DB (local Supabase, user's own client, service-role oracle): user B cannot delete A's trip or point (rows survive), deleting a trip removes its points, deleting a point through a different trip id deletes nothing. E2E: save a trip (Gemini mock), delete one point with confirm, cancel a delete, delete the trip; rows asserted through the existing PostgREST oracle; unique city suffix and cleanup per `CLAUDE.md` E2E rules.

### Success Criteria:

#### Automated Verification:

- Unit/API tests pass: `npm test`
- DB isolation and delete tests pass against local Supabase: `npm run test:db`
- Linting passes: `npm run lint`
- UI literal scan passes: `npm run lint:ui`
- Production build succeeds: `npm run build`
- E2E delete spec passes: `E2E_PORT=4399 npx playwright test delete-trip-and-point`

#### Manual Verification:

- Delete confirmation appears inline, Escape and Cancel keep the item, confirm removes it and the list refreshes
- Deleting every point of a day leaves the day visible with "No places yet"
- Deleting a trip removes it and its points; the empty state appears after the last trip
- Keyboard-only: focus lands on the day heading / "Your trips" heading after a delete

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 2: Add and edit a point (S-02)

### Overview

Adds `POST` (add a point to a day) and `PATCH` (edit name/description) routes, the shared inline `PointForm`, the missing shadcn primitives, and the Edit/Add controls in the expanded trip.

### Changes Required:

#### 1. shadcn primitives

**File**: `src/components/ui/textarea.tsx`, `src/components/ui/label.tsx` (generated)

**Intent**: Provide the form controls the point form needs from the registry, never overwriting tokens.

**Contract**: Generated with `npx shadcn@latest add textarea label` (never `shadcn init`); no hand edits beyond what the registry emits.

#### 2. Add point route

**File**: `src/pages/api/trips/[id]/points/index.ts` (new, `prerender = false`)

**Intent**: Append a user-written point to a day of a trip the user owns.

**Contract**: `POST /api/trips/:id/points` with `{ day_number: int, name: string(1..200), description?: string(≤2000) }` (zod, `trim()` on both strings; empty description is stored as null) → 201 with the inserted row; 401 `unauthorized`; 400 `invalid_json` / `invalid_input` (bad body, non-UUID id, `day_number` outside `1..day_count`, or already 20 points on that day); 404 `not_found` for an unknown or foreign trip; 500 `save_failed` with `reportError("trips.points.add.failed", …)`. `order_index` = max+1 for that day, computed server-side; `latitude`/`longitude` stay null.

#### 3. Edit point route

**File**: `src/pages/api/trips/[id]/points/[pointId].ts` (adds `PATCH` next to phase 1's `DELETE`)

**Intent**: Change the name and description of an existing point.

**Contract**: `PATCH /api/trips/:id/points/:pointId` with `{ name: string(1..200), description?: string(≤2000) | null }` → 200 with the updated row; other mappings as in the add route; zero updated rows → 404 `not_found`; `day_number`, `order_index` and coordinates are never writable (unknown keys rejected by `.strict()`); `reportError("trips.points.edit.failed", …)`.

#### 4. Shared types and mutation hook

**File**: `src/types.ts`, `src/components/hooks/useTripMutations.ts`

**Intent**: Give the new request bodies DTO types and extend the hook with the two calls.

**Contract**: `AddPointRequest` and `UpdatePointRequest` in `types.ts`; hook gains `addPoint(tripId, body)` and `editPoint(tripId, pointId, body)` with the same result shape; validation errors (400) are surfaced as a field-level "Check the name and description" message, not a generic failure.

#### 5. Point form and row/day controls

**File**: `src/components/trips/PointForm.tsx` (new), `src/components/trips/TripList.tsx`

**Intent**: One inline form for both flows. A day footer shows "Add place" which swaps for the form; a point's Edit swaps the point row for the form prefilled with its values. Cancel and Escape restore the previous view; only one form is open per trip at a time.

**Contract**: Props `{ initial?: { name: string; description: string | null }; submitLabel: string; pending: boolean; error?: string | null; onSubmit(values); onCancel() }`. Name is required (`<Label>` + `Input`, `maxLength` 200), description optional (`Textarea`, `maxLength` 2000); client-side check mirrors the server limits but the server stays the authority. Submit disabled while pending (reuses `usePendingSubmit` if it fits; otherwise a local pending flag). On success the form closes, `refresh()` runs and the status region announces "Place added" / "Place updated".

#### 6. Tests

**File**: `tests/api/trips-points-write.test.ts` (new), `tests/db/trips-points-write.test.ts` (new), `tests/e2e/add-and-edit-point.spec.ts` (new)

**Intent**: Same three levels as phase 1 for the write routes.

**Contract**: API: 401, bad JSON, bad body, day out of range, 21st point on a day, unknown keys rejected on PATCH, 404 on zero rows, success shapes (`order_index` = max+1; empty description → null). DB: user B cannot add to or edit A's trip/point (no rows change, foreign INSERT rejected with 42501 as observed in `trips-isolation.test.ts`); the `user_id` trigger keeps the owner on an added point. E2E: add a point to day 1 and see it last, edit its name, reload and see persistence, assert the rows through the PostgREST oracle, clean up the trip.

### Success Criteria:

#### Automated Verification:

- Unit/API tests pass: `npm test`
- DB isolation and write tests pass against local Supabase: `npm run test:db`
- Linting passes: `npm run lint`
- UI literal scan passes: `npm run lint:ui`
- Production build succeeds: `npm run build`
- E2E add/edit spec passes: `E2E_PORT=4399 npx playwright test add-and-edit-point`

#### Manual Verification:

- Add a point to a day and to an empty day; it appears last and survives a reload
- Edit a point; cancel and Escape restore the original text
- Empty name and over-long values show a clear message and nothing is saved
- Keyboard-only: focus returns to the opening control after save or cancel
- The unsaved plan review on `/trips/new` looks and behaves exactly as before

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Phase 3: Visual gate and close-out

### Overview

Adds the new view states to the visual gate, updates the docs that still claim there is no delete, and runs the whole gate once more.

### Changes Required:

#### 1. Kitchen sink states

**File**: `src/components/trips/KitchenSink.tsx` (and `src/pages/dev/kitchen-sink.astro` if sections are listed there)

**Intent**: A new component or view state needs its section in the visual gate (`CLAUDE.md` → UI). Show: an expanded trip with action buttons, the inline delete confirmation (idle, pending, error), an empty day, the add form (empty, pending, validation error) and the edit form.

**Contract**: Static fixtures only, no `fetch`; sections added next to the existing `/trips` states; token classes only so `npm run lint:ui` stays clean.

#### 2. Stale comments and docs

**File**: `src/pages/api/trips/index.ts`, `tests/e2e/helpers.ts`, `tests/e2e/accepted-plan-persists.spec.ts`, `context/foundation/test-plan.md`

**Intent**: Remove "trips can't be deleted from the UI yet" and "the app has no delete route" wording now that it is false; keep the E2E PostgREST cleanup (it is independent of the UI and does not depend on app routes). Note in the test plan's isolation row that `tests/db` now also covers UPDATE/DELETE for points and trips.

**Contract**: Comment/doc edits only; no behavior change.

#### 3. Full gate

**File**: —

**Intent**: Run the whole local gate before the change is closed.

**Contract**: `npm run lint`, `npm run lint:ui`, `npm test`, `npm run test:db`, `npm run build`, `npm run smoke` (needs local Supabase), `E2E_PORT=4399 npx playwright test`; stop any `npm run dev` on :4321 first.

### Success Criteria:

#### Automated Verification:

- Linting passes: `npm run lint`
- UI literal scan passes: `npm run lint:ui`
- All unit/API tests pass: `npm test`
- DB tests pass: `npm run test:db`
- Production build succeeds: `npm run build`
- Auth smoke passes against a running server: `npm run smoke`
- Full E2E suite passes: `E2E_PORT=4399 npx playwright test`

#### Manual Verification:

- `/dev/kitchen-sink` shows every new state in light and dark and at narrow width
- Screen-reader spot check: delete, add and edit outcomes are announced by the status region
- Roadmap shows the merged slice as `planning` → `in-progress`, ready for `/10x-archive` to mark it `done`

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding. Phase blocks use plain bullets — the corresponding `- [ ]` checkboxes for these items live in the `## Progress` section at the bottom of the plan.

---

## Testing Strategy

### Unit Tests:

- Route handlers with mocked Supabase: 401, 400 (JSON, body, UUID, day range, per-day cap, strict keys), 404 on zero rows, success status and body shape, error bodies free of upstream text.
- `daysForTrip` returns `day_count` entries, empty days included, points ordered by `order_index`.

### Integration Tests:

- `tests/db` against local Supabase with the user's own client and a service-role oracle: cross-user UPDATE/DELETE changes nothing, cascade removes points, a foreign INSERT is rejected, the owner trigger holds for added points.
- E2E (Playwright, Gemini mocked): delete point + trip with confirmation, add + edit + reload persistence.

### Manual Testing Steps:

1. Save a 2-day trip, expand it, delete a point (cancel once, confirm once).
2. Empty a day completely, then add a place to that day.
3. Edit a place, reload, confirm the change persisted.
4. Delete the trip; confirm the empty state.
5. Repeat with keyboard only and check focus and the announced status.

## Performance Considerations

None beyond one extra `GET /api/trips` refetch per mutation; the trip count is small in MVP (PRD FR-006 resolution). The add route does two small queries (trip lookup, max `order_index`).

## Migration Notes

No migration and no data change. Existing trips already satisfy `1 ≤ day_number ≤ day_count`, so rendering all days only adds empty days where the AI plan left a gap.

## References

- Roadmap: `context/foundation/roadmap.md` (merged slice, Change ID `manage-trip-points`)
- PRD: `context/foundation/prd.md` (FR-007…FR-010, guardrails)
- Route pattern: `src/pages/api/trips/index.ts`
- RLS test pattern: `tests/db/trips-isolation.test.ts`; API test pattern: `tests/api/trips-generate.test.ts`
- Schema and policies: `supabase/migrations/20260926141148_create_trips_schema.sql`
- Test conventions: `context/foundation/test-plan.md` §6, `context/foundation/test-stack.md`

## Addendum: deviations recorded after implementation review

Recorded from `reviews/impl-review.md` (F6); none violates "What We're NOT Doing".

- `DayPointsList` gained four optional props instead of two slots (`renderPointEditor`, `registerDayHeading` in addition to `renderPointActions`, `renderDayFooter`) and is generic over the point type; the row and heading classes changed slightly (`flex-wrap items-start`, `min-w-0 flex-1`, `outline-none`), so the unsaved plan review has a tiny visual delta (manual check 2.11 passed).
- `TripList` gained `onTripDeleted`; `TripsPanel` focuses the "Your trips" heading with it.
- `tests/e2e/accepted-plan-persists.spec.ts` got three `tripToggle` locator replacements (helper in `tests/e2e/helpers.ts`) because the new "Delete trip <city>" button also matched the old locator; the plan had only listed comment edits there.
- The kitchen sink's "validation error" cell is an empty form that needs a click to show the error; `ConfirmDelete` keeps its "confirming" state internally, so its pending/error cells need a click too.
- `MutationResult` success carries an optional `notice`; `sessionExpired` is returned by the hook but not consumed by the UI.
- Phase 2 added `@radix-ui/react-label` (shadcn registry output; side effect: `@radix-ui/react-slot` 1.3.3 → 1.5.0).
- Review fixes F1–F4 and F7 were applied after the review (see `follow-ups/review-fixes.md` and the report's Decision lines).

---

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Delete a point and delete a trip (S-03)

#### Automated

- [x] 1.1 Unit/API tests pass: `npm test` — 5f33acb
- [x] 1.2 DB isolation and delete tests pass against local Supabase: `npm run test:db` — 5f33acb
- [x] 1.3 Linting passes: `npm run lint` — 5f33acb
- [x] 1.4 UI literal scan passes: `npm run lint:ui` — 5f33acb
- [x] 1.5 Production build succeeds: `npm run build` — 5f33acb
- [x] 1.6 E2E delete spec passes: `E2E_PORT=4399 npx playwright test delete-trip-and-point` — 5f33acb

#### Manual

- [x] 1.7 Delete confirmation appears inline, Escape and Cancel keep the item, confirm removes it and the list refreshes — 5f33acb
- [x] 1.8 Deleting every point of a day leaves the day visible with "No places yet" — 5f33acb
- [x] 1.9 Deleting a trip removes it and its points; the empty state appears after the last trip — 5f33acb
- [x] 1.10 Keyboard-only: focus lands on the day heading / "Your trips" heading after a delete — 5f33acb

### Phase 2: Add and edit a point (S-02)

#### Automated

- [x] 2.1 Unit/API tests pass: `npm test` — c4c6156
- [x] 2.2 DB isolation and write tests pass against local Supabase: `npm run test:db` — c4c6156
- [x] 2.3 Linting passes: `npm run lint` — c4c6156
- [x] 2.4 UI literal scan passes: `npm run lint:ui` — c4c6156
- [x] 2.5 Production build succeeds: `npm run build` — c4c6156
- [x] 2.6 E2E add/edit spec passes: `E2E_PORT=4399 npx playwright test add-and-edit-point` — c4c6156

#### Manual

- [x] 2.7 Add a point to a day and to an empty day; it appears last and survives a reload — c4c6156
- [x] 2.8 Edit a point; cancel and Escape restore the original text — c4c6156
- [x] 2.9 Empty name and over-long values show a clear message and nothing is saved — c4c6156
- [x] 2.10 Keyboard-only: focus returns to the opening control after save or cancel — c4c6156
- [x] 2.11 The unsaved plan review on `/trips/new` looks and behaves exactly as before — c4c6156

### Phase 3: Visual gate and close-out

#### Automated

- [x] 3.1 Linting passes: `npm run lint` — 35083fd
- [x] 3.2 UI literal scan passes: `npm run lint:ui` — 35083fd
- [x] 3.3 All unit/API tests pass: `npm test` — 35083fd
- [x] 3.4 DB tests pass: `npm run test:db` — 35083fd
- [x] 3.5 Production build succeeds: `npm run build` — 35083fd
- [x] 3.6 Auth smoke passes against a running server: `npm run smoke` — 35083fd
- [x] 3.7 Full E2E suite passes: `E2E_PORT=4399 npx playwright test` — 35083fd

#### Manual

- [x] 3.8 `/dev/kitchen-sink` shows every new state in light and dark and at narrow width — 35083fd
- [x] 3.9 Screen-reader spot check: delete, add and edit outcomes are announced by the status region — 35083fd
- [x] 3.10 Roadmap shows the merged slice as `planning` → `in-progress`, ready for `/10x-archive` to mark it `done` — 35083fd
