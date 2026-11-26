---
date: 2026-11-26
researcher: Claude (Sonnet 5.5)
git_commit: 34a068581fa544d1738aed867aaabc222ba02ce8
branch: main
repository: tripplaner
topic: "trips-new-split: what must change to split /trips (list) from /trips/new (generator)"
tags: [research, codebase, trips, routing, middleware, AppHeader, TripsPanel, smoke, e2e]
status: complete
last_updated: 2026-11-26
last_updated_by: Claude (Sonnet 5.5)
---

# Research: split `/trips` into a list and `/trips/new` generator

**Date**: 2026-11-26
**Git Commit**: 34a068581fa544d1738aed867aaabc222ba02ce8 (branch `main`, working tree clean at start)

## Research Question

Intent from `change.md`: change B after `auth-entry-redesign`. Split `/trips` (My trips list) from `/trips/new` (generator + plan review), switch the post-login/post-signup/`/` targets to `/trips/new`, add the post-accept highlight on `/trips`, the unsaved-plan warning, and leave room for `/trips/[id]`. What in the current code does this touch, and what choices remain open?

## Summary

Precondition met: change A is archived and merged (`context/archive/2026-09-30-auth-entry-redesign/`), and every redirect target it set is `/trips` today. The current `/trips` is one React island, `TripsPanel`, which holds both the generator card and the list and shares state between them. Splitting means separating those two concerns and replacing the in-memory hand-off (`addTrip` + `newTripId`) with something that survives a full page navigation. The app has no `ClientRouter` / view transitions (searched `src`, `astro.config.mjs`: no match), so every navigation is a full document load and island state does not carry over.

Middleware needs no change for `/trips/new` to be protected (prefix match). Hard-coded `/trips` expectations exist in 6 places that will need updates (listed under Code References). The unsaved-plan warning is a new mechanism: the header is outside the island and navigation is full-page, so a `beforeunload` handler in the generator island is the one mechanism that covers header links, reload and tab close on this inspected path; a custom in-app confirm is optional on top.

## Detailed Findings

### Current page and island structure

- `src/pages/trips.astro:1-14` renders `AppLayout` with `TripsPanel client:load`; the Astro-side `<h1>Plan a trip</h1>` and intro are passed as slot children into the generator card header.
- `TripsPanel.tsx:14-65` calls `useTrips()` (client-side fetch of `GET /api/trips`) and renders, in order, the generator card (`id="new-trip"`) with `TripGeneratorFlow`, then the "Your trips" card with `TripList`. `handleTripSaved` (`TripsPanel.tsx:18-29`) calls `addTrip(trip)` and `setNewTripId(trip.id)`, or `refresh()` when the save response was unreadable.
- `TripGeneratorFlow.tsx` owns generator state (status idle/loading/review/error, plan, save state) and takes an `onTripSaved` callback (`:10-13`). After a successful save it clears the plan, resets the form, sets a success message, returns focus to the city input and sets status `idle` (`:163-171`) — i.e. today it stays on the same page and shows the success `Alert` in `GeneratorForm` (`GeneratorForm.tsx:60-64`).
- `TripList.tsx` takes `newTripId` and, for that trip only, starts expanded, scrolls into view and shows a 2.5 s ring highlight (`TripList.tsx:131-149`, `HIGHLIGHT_MS` at `:23`). Its empty state links to `#new-trip` (`:82`).
- `useTrips.ts` is list-only and independent of the generator; `addTrip` protects a locally added trip against a slower in-flight fetch (`:30-31, 80-83`). `GET /api/trips` orders by `created_at` descending (`src/pages/api/trips/index.ts:165`), so a freshly saved trip is first after a re-fetch.
- Generator logic does not depend on the list: `TripGeneratorFlow` imports only the form, review and form hook. The split is a move, not a rewrite, for this inspected code.

### Routing, auth and redirect targets

- `src/middleware.ts:5` `PROTECTED_ROUTES = ["/trips", "/api/trips"]` matched with `startsWith` on the trailing-slash-normalized path (`:34`). `/trips/new` is therefore already covered; an anonymous request gets 302 to `/auth/signin` (`:41`). Note `startsWith` would also match unrelated paths like `/tripsfoo` — pre-existing, not introduced by this change.
- `GUEST_ONLY_ROUTES` redirect a signed-in user to `/trips` (`middleware.ts:30`).
- Other `/trips` targets: `src/pages/index.ts:8` (`/` for signed-in users), `src/pages/api/auth/signin.ts:30`, `src/pages/api/auth/signup.ts:34` (only when a session exists; otherwise `/auth/confirm-email`).
- `signout.ts:11` redirects to `/auth/signin`; unaffected.
- Dev kitchen sink note at `src/pages/dev/kitchen-sink.astro:38` mentions "redirects to /trips".
- Product decision recorded in `context/archive/2026-09-28-app-layout-redesign/change.md` ("Routing and pages", "App header"): `/` and post-login/signup go to `/trips/new` for signed-in users; `/trips` is "My trips" with a prominent "Plan a new trip" action; after accept go to `/trips` with the new trip highlighted; empty state "Plan your first trip" → `/trips/new`. Change A's `change.md:31` confirms the interim `/trips` targets "switch to `/trips/new` in change B".

### App header

- `src/components/AppHeader.astro:13` computes `isTrips` by exact equality with `/trips`; the "My trips" link (`:27-37`) gets `aria-current="page"` and active styling only then. "New trip" links to `/trips#new-trip` (`:38`) and has no active state. The logo links to `/trips` (`:18-24`).
- After the split: "New trip" → `/trips/new` and needs its own `aria-current`; `isTrips` must not match `/trips/new` (it does not today because it uses equality, but the new path needs an explicit second flag). A future `/trips/[id]` would want "My trips" active as well — decision for the plan.

### Highlight hand-off across a full navigation

- Because navigation is a full load, the saved trip's `id` must reach `/trips` through something other than React state. The inspected options are a query parameter (e.g. `/trips?new=<id>`), `sessionStorage`, or a flash cookie. None exists in the code today. Observed constraints: `TripList` already takes `newTripId` and needs no change to its highlight logic; the list is client-fetched, so the new trip arrives via the normal `GET /api/trips` (first by `created_at`), and `addTrip`'s in-memory protection becomes unnecessary for this flow (it remains useful only if the list stays on the same page).
- If the id is in the URL, an unknown or other user's id is harmless to RLS (the list only contains the user's trips) but the plan should decide to clear it from the URL after use so reload does not replay the highlight.
- Fallback when the save response is unreadable (`readSavedTrip` returns `null`, `TripGeneratorFlow.tsx:163`): today `refresh()`; after the split, navigate to `/trips` without an id.

### Unsaved-plan warning

- Required by the agreed decisions: warn when on `/trips/new` with a generated, unaccepted plan or a generation in progress and the user leaves via header buttons, other links, reload or tab close; the explicit Discard button needs no confirm.
- Observed facts for the mechanism: header is Astro-rendered outside the island (`AppHeader.astro`, `AppLayout.astro:16`); navigation is a full document load (no `ClientRouter`); only the island knows `status`/`plan`. A `beforeunload` listener registered from `TripGeneratorFlow` while `status` is `"loading"` or `"review"` fires for all full-page exits listed above on this path, with the browser's generic dialog (text not customizable). A custom in-app dialog would need a click interceptor for `<a>` elements outside the island — not inferred as required, a product/UX choice for the plan.
- Must not trigger after a successful Accept (plan cleared and status `idle` first) or while navigating to `/trips` post-accept; the order of "clear state, then navigate" matters (`handleAccept` currently sets state before callback, `:165-171`). An E2E that accepts and expects navigation must not hit a `beforeunload` dialog.
- The `status === "error"` state holds no plan; the warning scope there is a plan decision (the form values would be lost too).

### Tests, smoke, tooling that hard-code `/trips`

- `scripts/smoke.mjs`: steps expecting `Location: /trips` after signup (`:91`), `/` (`:93`), guest-only redirects (`:94-95`, `:99`, `:114`) and signin (`:114`) must change to `/trips/new`; `trips renders for signed-in user` (`:116`) stays on `/trips` and should gain a `/trips/new` 200 step; anonymous probes (`:53, 65-68`) are about the list path and should gain `/trips/new` and `/trips/new/` equivalents (the `denied` helper at `:41`). Per `context/foundation/test-plan.md:155` smoke probes route protection from the product contract rather than mirroring `PROTECTED_ROUTES`.
- `tests/e2e/helpers.ts:19-20` `submitGeneration` does `page.goto("/trips")` then fills the generator form → must go to `/trips/new`.
- `tests/e2e/accepted-plan-persists.spec.ts:105-119`: after Accept it expects the trip article visible on the same page, then reloads and re-checks. After the split Accept navigates to `/trips`, so the assertions about the article, the reload and the `waitForResponse` ordering need the new flow (the persistence oracle via `readTripsByCity` is independent and stays valid).
- `tests/e2e/seed.spec.ts:33-39, 159` expects `/trips$` and heading "Plan a trip" after sign-in → `/trips/new$` post-login; anonymous probe of `/trips` redirecting to sign-in stays. `tests/e2e/auth.setup.ts:204` waits for any non-`/auth/signin` URL, so it is unaffected.
- `tests/e2e/gemini-busy-shows-error.spec.ts` and `gemini-malformed-shows-error.spec.ts` use `submitGeneration` (not read in full here; verify in the plan).
- `scripts/check-ui-literals.mjs:41-44` and `package.json:73` list `src/pages/trips.astro` explicitly; a new `src/pages/trips/new.astro` is NOT covered by either list (the `src/components/trips/*.tsx` glob is) and must be added to both; moving `trips.astro` to `trips/index.astro` also breaks both entries. `CLAUDE.md` text (lines 15, 34, 68, 69) describes these and needs a doc touch.
- Kitchen sink (`src/components/trips/KitchenSink.tsx`, `src/pages/dev/kitchen-sink.astro`): renders generator, plan review and trip-list states as separate fixtures, so it still works if those components keep their props; `Cell id="new-trip"` (`KitchenSink.tsx:189`) mirrors the old anchor; any new component/state (e.g. empty-state CTA target, list "just saved" banner) needs a new section per `CLAUDE.md` UI rules.
- Astro file routing: `src/pages/trips.astro` and `src/pages/trips/new.astro` can coexist; `trips/index.astro` would be the alternative layout. Not tested here which is preferable; both map `/trips` and `/trips/new`.

## Code References

- `src/pages/trips.astro:1-14` - current single page hosting `TripsPanel`.
- `src/components/trips/TripsPanel.tsx:14-65` - generator card + list card, `newTripId` hand-off.
- `src/components/trips/TripGeneratorFlow.tsx:60-186` - generator state machine; `handleAccept` `:143-177`; `onTripSaved` prop `:10-13`.
- `src/components/trips/TripList.tsx:41-97, 131-149, 82` - list, highlight, empty-state anchor `#new-trip`.
- `src/components/hooks/useTrips.ts:23-90` - list fetch, `addTrip`.
- `src/components/AppHeader.astro:13, 18-42` - active-state logic and nav hrefs.
- `src/middleware.ts:5-6, 30, 34-45` - protected/guest-only routes and redirects.
- `src/pages/index.ts:8`, `src/pages/api/auth/signin.ts:30`, `src/pages/api/auth/signup.ts:34` - post-login/home targets.
- `src/pages/api/trips/index.ts:163-165` - list query, `created_at` desc.
- `scripts/smoke.mjs:53-139` - route and redirect expectations.
- `tests/e2e/helpers.ts:19-20`, `tests/e2e/accepted-plan-persists.spec.ts:99-121`, `tests/e2e/seed.spec.ts:22-39` - E2E flows tied to the single page.
- `scripts/check-ui-literals.mjs:40-44`, `package.json:73` - UI-literal scan file lists.

## Architecture Insights

- The generator flow is already isolated from the list; the only coupling is the `onTripSaved` callback in `TripsPanel`. The natural seam is: `/trips/new` = `TripGeneratorFlow` alone; `/trips` = `useTrips` + `TripList`.
- "Stay on page and show success message" (current) becomes "navigate to list" (target): the `successMessage`/live-region announcement path in `TripGeneratorFlow` and the focus-return code (`:83-87`) are largely obsolete for the accept path but still serve Discard and error flows. Whether to keep the success message at all after the split is a plan decision (the list highlight replaces it).
- Full-page navigation means a screen-reader live announcement made just before navigating is lost; the target page (list) must provide its own cue (the highlighted, expanded trip, possibly a status message) — an a11y point for the plan.
- Protection is by path prefix in middleware, so new child routes under `/trips` inherit it; `/trips/[id]` later will too.

## Historical Context (from prior changes)

- `context/archive/2026-09-28-app-layout-redesign/change.md` - authoritative product decisions for this split (routing, header, empty state, unsaved-plan warning) and the explicit deferral of the split to a separate change. Supported by current code: today `/trips` still hosts both (partial: header already has "My trips"/"New trip" buttons, the latter pointing to the `#new-trip` anchor as an interim).
- `context/archive/2026-09-30-auth-entry-redesign/{plan.md:14,93,145, research.md:284, change.md:31,44}` - change A set interim `/trips` targets and handed this split to B. Supported (all current redirects are `/trips`).
- `context/archive/2026-09-30-auth-entry-redesign/follow-ups/review-fixes.md` - F8 (auth error codes instead of reflected `?error=`) is a separate, pending change; it touches the same auth API routes (`signin.ts`, `signup.ts`) and `smoke.mjs` as this change's redirect edits, so a merge conflict is possible if both run in parallel (inference).
- `context/foundation/test-plan.md:155, 194-196` - smoke probes route protection from the product contract; the new `/trips/new` path should be added there. Test-plan Phase 5 (browser-level E2E) specs listed above are directly affected.

## Related Research

- `context/archive/2026-09-30-auth-entry-redesign/research.md` (auth flow, `/` routing). No `research.md` exists in `context/archive/2026-09-28-app-layout-redesign/` beyond `change.md` (not verified for other files; only `change.md` was read).

## Open Questions

1. Highlight hand-off mechanism: query param, `sessionStorage` or flash cookie (and clearing it after use).
2. After a successful save, where does focus/announcement go on `/trips`; keep any success message?
3. Unsaved-plan warning scope: `beforeunload` only, or also a custom confirm for in-app header links; does it cover `status === "error"`?
4. File layout: `src/pages/trips/index.astro` + `trips/new.astro`, or keep `trips.astro` + add `trips/new.astro`; header active state for a future `/trips/[id]`.
5. Does the `/trips` page keep the client-side `useTrips` fetch, or should the list be server-rendered (out of the agreed scope; noted only because the split removes the need for `addTrip`'s in-memory protection).
6. Sequencing with the pending F8 auth-errors change (same files).
7. Not inspected: `gemini-busy-shows-error.spec.ts` and `gemini-malformed-shows-error.spec.ts` bodies, `PlanReview`/`DayPointsList` internals beyond headings.
