# Manage trip points: delete, add and edit — Plan Brief

> Full plan: `context/changes/manage-trip-points/plan.md`

## What & Why

Merge roadmap slices S-02 (add and edit points) and S-03 (delete points and trips) into one change so the saved-trip list stops being read-only. The user can fix an AI plan (add places, correct text) and remove what they do not want, and the work is done once instead of twice. The product deadline is 2026-12-06, so the plan is phased to stay shippable after each phase.

## Starting Point

`/trips` lists saved trips and expands them inline to show points; nothing can be changed. The database already allows UPDATE and DELETE per user (RLS and cascade exist) but there are no API routes for them, and days are derived from points, so an emptied day would vanish from the view.

## Desired End State

An expanded trip shows every day 1..`day_count`. Each point can be edited or deleted, each day has "Add place", and the trip can be deleted. Deletes ask for an inline confirmation. After each action the list matches the database, and one user can never touch another user's data.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Slice structure | One change, phased delete → add/edit → gate | Same files and routes; phase 1 stays mergeable alone | Plan |
| Delete confirmation | Inline "Are you sure? Delete / Cancel" | No new dependency or modal, simple focus handling | Plan |
| Add point | Form per day, appended last (`order_index` = max+1, server-side) | The day is obvious and ordering stays trivial | Plan |
| Edit scope | Name + description only | Matches what the UI shows today; no day move or reorder | Plan |
| Empty days | Always render days 1..`day_count` | Keeps "N days" truthful and lets users refill a day | Plan |
| API shape | Nested under `/api/trips/:id/...`; zero rows → 404 | Covered by existing protected-route middleware | Plan |
| Testing | API + RLS (tests/db) + E2E per phase | Covers isolation guardrail and the real browser flow | Plan |

## Scope

**In scope:** DELETE trip, DELETE point, POST point, PATCH point (name/description), inline confirm, point form, all-days rendering, tests, kitchen-sink states, stale docs.

**Out of scope:** detail page, moving or reordering points, editing coordinates or city/day count, undo or soft delete, modal dialogs, optimistic updates, migrations.

## Architecture / Approach

Three nested route files under `src/pages/api/trips/[id]/` validated with zod, each answering 404 when RLS hides or no row matches. Shared point limits move to `itinerary-schema.ts`. In the UI, `TripItem` and `DayPointsList` gain optional action slots, a new `ConfirmDelete` and `PointForm` do the inline work, and a `useTripMutations` hook calls the API and triggers `useTrips().refresh()`.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Delete point/trip | Two DELETE routes, inline confirm, all-days list, API/RLS/E2E tests | Changing the shared `DayPointsList` must not alter the plan review |
| 2. Add and edit | POST/PATCH routes, shared form, shadcn textarea/label, tests | Server-side `order_index` and per-day cap edge cases |
| 3. Gate and close-out | Kitchen-sink states, stale comments fixed, full gate green | Full E2E needs local Supabase and a free port |

**Prerequisites:** local Supabase running (Docker via Rancher Desktop), no `npm run dev` on :4321 when running E2E (`E2E_PORT=4399`).
**Estimated effort:** ~3 sessions across 3 phases.

## Open Risks & Assumptions

- Per-day cap of 20 points is reused from the save schema; assumed acceptable for manual adds.
- Timing: 10 days to the deadline; phase 1 alone satisfies the "saved plan can be removed" gap if time runs out.
- Screen-reader behavior of the status region is verified manually, not automated.

## Success Criteria (Summary)

- A user can delete a point or a whole trip only after confirming, and can add and edit points, all persisted after reload.
- No user can change or delete another user's trips or points (proved by `tests/db`).
- Lint, UI scan, tests, build, smoke and E2E are green.
