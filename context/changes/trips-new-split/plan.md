# Split /trips into the trip list and a /trips/new generator Implementation Plan

## Overview

Today `/trips` is one React island (`TripsPanel`) holding the generator and the saved-trip list. This plan moves the generator to `/trips/new`, leaves `/trips` as "My trips", makes `/trips/new` the post-login / post-signup / `/` landing page, sends the user back to `/trips` with the new trip highlighted after Accept, and warns before an unsaved plan is lost. It is change B of two; change A (`auth-entry-redesign`) is archived and merged.

## Current State Analysis

- `src/pages/trips.astro:1-14` renders `TripsPanel client:load`; `TripsPanel.tsx:14-65` renders the generator card (`id="new-trip"`) and the list card, and bridges them with `addTrip` + `newTripId` (`:18-29`).
- `TripGeneratorFlow.tsx` is independent of the list; its only link is the `onTripSaved` callback (`:10-13`). After Accept it stays on the page, shows a success `Alert` and returns focus to the city input (`:163-171`).
- `TripList.tsx` already takes `newTripId` (expands, scrolls to and rings that trip for 2.5 s, `:131-149`); its empty state links to `#new-trip` (`:82`).
- `AppHeader.astro:13` marks "My trips" active by equality with `/trips`; "New trip" points to `/trips#new-trip` (`:38`).
- `src/middleware.ts:5` protects `/trips` by prefix, so `/trips/new` is already covered. Redirect targets `/trips` live in `middleware.ts:30`, `src/pages/index.ts:8`, `src/pages/api/auth/signin.ts:30`, `src/pages/api/auth/signup.ts:34`.
- No `ClientRouter` / view transitions exist, so every navigation is a full document load.
- Hard-coded `/trips` expectations: `scripts/smoke.mjs`, `tests/e2e/helpers.ts:19-20`, `tests/e2e/accepted-plan-persists.spec.ts`, `tests/e2e/seed.spec.ts`; UI-literal scan lists in `scripts/check-ui-literals.mjs:40-44` and `package.json:73` name `src/pages/trips.astro` explicitly.

## Desired End State

- `/trips/new` shows only the generator and plan review (heading "Plan a trip"). `/trips` shows only "My trips": the list, a "Plan a new trip" action, and the empty-state button "Plan your first trip" → `/trips/new`.
- Signing in, signing up with a session, and `/` for a signed-in user land on `/trips/new`.
- After a successful Accept the browser goes to `/trips?saved=<id>`; that trip is expanded and highlighted and a `role="status"` message says it was saved; the `saved` parameter is removed from the address bar after reading.
- On `/trips/new`, leaving (header links, other links, reload, closing the tab) while a generation is running or a plan awaits review triggers the browser's `beforeunload` confirmation. Discard and a successful Accept never trigger it.
- Verified by lint, type/build, unit/DB tests, smoke, and the Playwright suite, plus a manual walk-through.

### Key Discoveries:

- Generator and list share only the `onTripSaved` callback, so the split is a move, not a rewrite (`TripsPanel.tsx:37`, `TripGeneratorFlow.tsx:10-13`).
- Middleware prefix matching already protects `/trips/new` (`middleware.ts:34`); no middleware logic change, only its guest-only redirect target (`:30`).
- Full-page navigation means the saved id cannot travel in React state; a live-region announcement made before navigating is lost, so the list page must supply its own status message.
- `GET /api/trips` is ordered `created_at` desc (`src/pages/api/trips/index.ts:165`), so a freshly saved trip is first after the page's normal fetch.

## What We're NOT Doing

- Editing/deleting trips, a trip detail page `/trips/[id]` (only keep the `src/pages/trips/` directory layout so it can be added), a dark-mode toggle.
- Server-rendering the trip list; it stays a client fetch via `useTrips`.
- A custom in-app confirm dialog for header/in-page links; the browser's generic `beforeunload` dialog is accepted.
- Warning when the generator is in the `error` state (no plan exists; only typed form values would be lost).
- The F8 auth error-code change (`context/archive/2026-09-30-auth-entry-redesign/follow-ups/review-fixes.md`). It touches `signin.ts`/`signup.ts`/`smoke.mjs` on different lines; this change goes first and F8 rebases.
- Changing `middleware.ts` protection logic or the Gemini/persistence code.

## Implementation Approach

Three phases, each leaving the app, tests and tooling green. Phase 1 does the structural split with a deliberately minimal Accept (navigate to plain `/trips`). Phase 2 replaces that with the highlighted hand-off and removes the now-dead in-page success path. Phase 3 adds the unsaved-plan warning and syncs docs.

The saved trip id travels as a query parameter (`?saved=<id>`). The list never trusts the value as content: it only highlights and announces a trip whose id is found among the user's own fetched trips, and builds the message from that trip's data, never from the URL text. An unknown id is ignored.

## Critical Implementation Details

- **State sequencing (Phase 2):** the `saved` id must be captured before the first list render (lazy `useState` initializer guarded for SSR, reading `location.search`) because `TripItem` only applies `isNew` at mount (`TripList.tsx:133-134`). SSR markup does not depend on it (the list renders the loading skeleton while `trips` is `null`), so there is no hydration mismatch. Strip the parameter in an effect with `history.replaceState`.
- **Timing & lifecycle (Phase 3):** the `beforeunload` listener must be disarmed synchronously before the post-Accept navigation. React state updates are async, so the hook exposes a `disarm()` that removes the listener immediately; otherwise Accept would trigger the dialog.

## Phase 1: Split the routes

### Overview

Create `/trips/new` (generator only), reduce `/trips` to the list, repoint all landing redirects, fix the header, and bring smoke, E2E and tooling lists in line. Accept navigates to plain `/trips` for now.

### Changes Required:

#### 1. Pages

**Files**: `src/pages/trips.astro` → `src/pages/trips/index.astro` (move), new `src/pages/trips/new.astro`

**Intent**: `/trips` renders the list page ("My trips" heading, "Plan a new trip" button → `/trips/new`); `/trips/new` renders the generator card with the existing "Plan a trip" heading and intro, wrapping `TripGeneratorFlow client:load`. Both use `AppLayout`.

**Contract**: titles "My trips · TripPlanner" and "New trip · TripPlanner". `new.astro` composes the shadcn `Card` with Astro-rendered header and the island (no `id="new-trip"` anchor). Both pages `prerender` default (SSR) like today.

#### 2. Components

**Files**: `src/components/trips/TripsPanel.tsx`, `src/components/trips/TripGeneratorFlow.tsx`, `src/components/trips/TripList.tsx`

**Intent**: `TripsPanel` becomes list-only (drops the generator card, `children` slot, `handleTripSaved`, `newTripId`). `TripGeneratorFlow` navigates to `/trips` with `window.location.assign` after a successful save instead of calling `onTripSaved`. The `TripList` empty-state button targets `/trips/new`.

**Contract**: `TripGeneratorFlow` Props lose `onTripSaved`; on a 201 it sets no success state and navigates (`/trips`). Leave `useTrips`'s `addTrip` in place until Phase 2.

#### 3. Redirect targets and header

**Files**: `src/middleware.ts`, `src/pages/index.ts`, `src/pages/api/auth/signin.ts`, `src/pages/api/auth/signup.ts`, `src/components/AppHeader.astro`

**Intent**: signed-in landing becomes `/trips/new` in the four redirects (guest-only routes, `/`, sign-in, sign-up-with-session). Header: "New trip" → `/trips/new` with its own `aria-current="page"` and active styling when the path is `/trips/new`; "My trips" stays active only on `/trips`; the logo links to `/trips/new`.

**Contract**: path comparison uses the trailing-slash-normalized pathname; `/trips/new` must not mark "My trips" active. Update the comment at `src/pages/dev/kitchen-sink.astro:38` to say `/trips/new`.

#### 4. Smoke, E2E and tooling lists

**Files**: `scripts/smoke.mjs`, `tests/e2e/helpers.ts`, `tests/e2e/seed.spec.ts`, `tests/e2e/accepted-plan-persists.spec.ts`, `scripts/check-ui-literals.mjs`, `package.json` (lint-staged)

**Intent**:
- Smoke: every expected `Location: /trips` after sign-in/sign-up/`/`/guest-only becomes `/trips/new`; add signed-in `GET /trips/new` → 200; add anonymous `/trips/new`, `/trips/new/` probes using the `denied` expectation; keep `/trips` probes.
- `submitGeneration` goes to `/trips/new`; `seed.spec.ts` expects `/trips/new$` after sign-in and reload (anonymous `/trips` still redirects to sign-in).
- `accepted-plan-persists.spec.ts`: after Accept wait for `/trips`, then the existing article/reload/oracle assertions.
- UI-literal scan: replace the `src/pages/trips.astro` entry with the `src/pages/trips/*.astro` glob in both the script's `defaultFiles()` and the lint-staged pattern.

**Contract**: the database oracle in the accepted-plan spec is unchanged.

### Success Criteria:

#### Automated Verification:

- Lint passes: `npm run lint`
- UI literal scan passes on all scanned views including `src/pages/trips/*.astro`: `npm run lint:ui`
- Unit and API tests pass: `npm test`
- Production build succeeds: `npm run build`
- Smoke passes against the production preview with the new `/trips/new` redirect and protection steps: `npm run smoke`
- Playwright suite passes (seed, accepted-plan, Gemini error specs): `npx playwright test`

#### Manual Verification:

- Signing in lands on `/trips/new`; `/` for a signed-in user redirects there
- `/trips` shows only the list and a "Plan a new trip" action; `/trips/new` shows only the generator
- Header highlights "My trips" on `/trips` and "New trip" on `/trips/new`, never both
- Accepting a plan lands on `/trips` with the new trip in the list

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: Post-save hand-off and list status

### Overview

Replace the plain post-save navigation with `/trips?saved=<id>`, highlight the trip, announce the save on the list page, and delete the now-dead in-page success path.

### Changes Required:

#### 1. Navigate with the saved id

**File**: `src/components/trips/TripGeneratorFlow.tsx`

**Intent**: after a 201 with a readable body navigate to `/trips?saved=<id>`; if the body is unreadable (`readSavedTrip` returns `null`) navigate to plain `/trips`. Remove `successMessage`, its live-region branch, and the post-Accept focus-return code that no longer applies (Discard and error focus handling stay).

**Contract**: a small pure helper (in `src/lib/`) builds the URL from the id (`encodeURIComponent`) so it can be unit-tested.

#### 2. Read, highlight and announce on the list

**Files**: `src/components/trips/TripsPanel.tsx`, new hook in `src/components/hooks/` (reads the `saved` param), `src/components/hooks/useTrips.ts`

**Intent**: capture the `saved` id once (see Critical Implementation Details), strip it from the URL with `history.replaceState`, pass it as `newTripId` to `TripList`, and when `trips` contains that id render a `role="status"` message "Your N-day trip to <city> has been saved." built from the fetched trip. An id not present in the list highlights and announces nothing. Remove `addTrip` and `addedTripsRef` from `useTrips` (no caller left).

**Contract**: message and highlight depend only on the matching fetched trip; the URL value is never rendered.

#### 3. Generator success state cleanup and kitchen sink

**Files**: `src/components/trips/GeneratorForm.tsx`, `src/components/trips/KitchenSink.tsx`, `src/pages/dev/kitchen-sink.astro`

**Intent**: drop the `successMessage` prop and the "Success" generator cell; add a kitchen-sink state for the list page's saved-status message (per the CLAUDE.md rule that each new view state gets a section); remove the stale `id="new-trip"` cell id and update the page note.

**Contract**: only token classes in new markup (`npm run lint:ui` stays green).

#### 4. Tests

**Files**: `tests/e2e/accepted-plan-persists.spec.ts`, new unit test under `tests/` for the URL helper

**Intent**: E2E asserts the browser lands on `/trips` with the saved city's article expanded and the saved status message visible, and the `saved` parameter is gone from the URL afterwards; reload keeps the trip but not the message. Unit test: helper encodes the id; a foreign/unknown id is ignored by the list logic where it is extractable as a pure function.

### Success Criteria:

#### Automated Verification:

- Lint passes: `npm run lint`
- UI literal scan passes: `npm run lint:ui`
- Unit and API tests pass, including the new helper test: `npm test`
- Production build succeeds: `npm run build`
- Playwright suite passes with the highlight and status assertions: `npx playwright test`

#### Manual Verification:

- After Accept the list opens with the new trip expanded, ringed for about 2.5 s, and the status message shown
- Reload of `/trips` afterwards shows no highlight, no message and no `saved` parameter
- `/trips?saved=<random-id>` highlights and announces nothing and shows no error
- Screen reader announces the saved message on arrival (spot check)
- Kitchen sink shows the new status state in light theme at desktop and mobile widths

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 3: Unsaved-plan warning and docs

### Overview

Warn before an in-progress or unaccepted plan is lost, test it, and update the documents that describe the old single-page layout.

### Changes Required:

#### 1. Warning hook

**Files**: new hook in `src/components/hooks/`, `src/components/trips/TripGeneratorFlow.tsx`

**Intent**: a hook registers a `beforeunload` listener (`preventDefault`) while the generator status is `loading` or `review`, and removes it otherwise. The flow calls the hook's `disarm()` synchronously right before the post-Accept navigation. Discard returns status to `idle`, which removes the listener through the normal path.

**Contract**: `useBeforeUnloadWarning(active: boolean): { disarm: () => void }`. No custom dialog; the `error` and `idle` states are not guarded.

#### 2. E2E for the warning

**File**: new spec in `tests/e2e/` (risk: a generated plan is lost without warning)

**Intent**: with a mocked "happy" city, reach the review step, click a header link while handling the `beforeunload` dialog by dismissing it, assert the URL is still `/trips/new` and the plan is still shown; then Discard and assert header navigation proceeds with no dialog. Accept's no-dialog path is already exercised by the accepted-plan spec (an undismissed dialog would block its navigation).

**Contract**: unique city suffix and cleanup like the sibling specs; waits are state-based, no fixed timeouts.

#### 3. Docs

**Files**: `CLAUDE.md`, `context/foundation/test-plan.md`

**Intent**: update `CLAUDE.md` where it names `src/pages/trips.astro` as the protected-page example, the kitchen-sink description and the lint:ui/lint-staged file lists; record the new smoke steps and the E2E spec in the test-plan.

### Success Criteria:

#### Automated Verification:

- Lint passes: `npm run lint`
- UI literal scan passes: `npm run lint:ui`
- Unit and API tests pass: `npm test`
- Production build succeeds: `npm run build`
- Smoke passes: `npm run smoke`
- Playwright suite passes including the unsaved-plan spec: `npx playwright test`

#### Manual Verification:

- Header link, reload and tab close each show the browser confirmation during loading and during review, and Stay keeps the plan
- Discard and a successful Accept leave without any confirmation
- No confirmation on `/trips`, on the empty form, or after a generation error

---

## Testing Strategy

### Unit Tests:

- URL helper for `/trips?saved=<id>` (encoding, plain `/trips` fallback).
- Any pure id-matching logic extracted from the list hook (unknown id → nothing highlighted).

### Integration Tests:

- Smoke: new redirect targets, `/trips/new` 200 for signed-in, denied for anonymous (including trailing slash).
- Playwright: sign-in lands on `/trips/new`; accepted plan persists and appears highlighted on `/trips`; unsaved-plan warning; existing Gemini error specs via the updated `submitGeneration`.

### Manual Testing Steps:

1. Sign up a fresh user locally; confirm landing on `/trips/new`.
2. Generate and Accept; confirm the list view, highlight and status message.
3. Generate, then try header links, reload and tab close; confirm the browser prompt and that Stay keeps the plan.
4. Visit `/trips` empty; confirm "Plan your first trip" → `/trips/new`.

## Performance Considerations

None expected: one extra full page load after Accept (previously none), and the list fetch already happens on `/trips`.

## Migration Notes

No data or schema changes. Bookmarks to `/trips#new-trip` open the list at `/trips` (anchor ignored); acceptable for this app stage.

## References

- Related research: `context/changes/trips-new-split/research.md`
- Product decisions: `context/archive/2026-09-28-app-layout-redesign/change.md` (Routing and pages, App header, Empty state, Unsaved-plan warning)
- Change A handoff: `context/archive/2026-09-30-auth-entry-redesign/plan.md:14`
- Highlight mechanics: `src/components/trips/TripList.tsx:131-149`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Split the routes

#### Automated

- [x] 1.1 Lint passes: `npm run lint` — b21371f
- [x] 1.2 UI literal scan passes on all scanned views including `src/pages/trips/*.astro`: `npm run lint:ui` — b21371f
- [x] 1.3 Unit and API tests pass: `npm test` — b21371f
- [x] 1.4 Production build succeeds: `npm run build` — b21371f
- [x] 1.5 Smoke passes against the production preview with the new `/trips/new` redirect and protection steps: `npm run smoke` — b21371f
- [x] 1.6 Playwright suite passes (seed, accepted-plan, Gemini error specs): `npx playwright test` — b21371f

#### Manual

- [x] 1.7 Signing in lands on `/trips/new`; `/` for a signed-in user redirects there — b21371f
- [x] 1.8 `/trips` shows only the list and a "Plan a new trip" action; `/trips/new` shows only the generator — b21371f
- [x] 1.9 Header highlights "My trips" on `/trips` and "New trip" on `/trips/new`, never both — b21371f
- [x] 1.10 Accepting a plan lands on `/trips` with the new trip in the list — b21371f

### Phase 2: Post-save hand-off and list status

#### Automated

- [x] 2.1 Lint passes: `npm run lint` — 67ff1ae
- [x] 2.2 UI literal scan passes: `npm run lint:ui` — 67ff1ae
- [x] 2.3 Unit and API tests pass, including the new helper test: `npm test` — 67ff1ae
- [x] 2.4 Production build succeeds: `npm run build` — 67ff1ae
- [x] 2.5 Playwright suite passes with the highlight and status assertions: `npx playwright test` — 67ff1ae

#### Manual

- [x] 2.6 After Accept the list opens with the new trip expanded, ringed for about 2.5 s, and the status message shown — 67ff1ae
- [x] 2.7 Reload of `/trips` afterwards shows no highlight, no message and no `saved` parameter — 67ff1ae
- [x] 2.8 `/trips?saved=<random-id>` highlights and announces nothing and shows no error — 67ff1ae
- [x] 2.9 Screen reader announces the saved message on arrival (spot check) — 67ff1ae
- [x] 2.10 Kitchen sink shows the new status state in light theme at desktop and mobile widths — 67ff1ae

### Phase 3: Unsaved-plan warning and docs

#### Automated

- [x] 3.1 Lint passes: `npm run lint` — ab46555
- [x] 3.2 UI literal scan passes: `npm run lint:ui` — ab46555
- [x] 3.3 Unit and API tests pass: `npm test` — ab46555
- [x] 3.4 Production build succeeds: `npm run build` — ab46555
- [x] 3.5 Smoke passes: `npm run smoke` — ab46555
- [x] 3.6 Playwright suite passes including the unsaved-plan spec: `npx playwright test` — ab46555

#### Manual

- [x] 3.7 Header link, reload and tab close each show the browser confirmation during loading and during review, and Stay keeps the plan — ab46555
- [x] 3.8 Discard and a successful Accept leave without any confirmation — ab46555
- [x] 3.9 No confirmation on `/trips`, on the empty form, or after a generation error — ab46555
