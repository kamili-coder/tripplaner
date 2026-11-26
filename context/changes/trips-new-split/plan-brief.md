# Split /trips into the trip list and a /trips/new generator — Plan Brief

> Full plan: `context/changes/trips-new-split/plan.md`
> Research: `context/changes/trips-new-split/research.md`

## What & Why

`/trips` currently mixes the trip generator and the saved-trip list in one React island. We split it into `/trips` ("My trips") and `/trips/new` (generator), as agreed in `app-layout-redesign`, so the post-login home is the generator and the list is a clean page. Accepting a plan returns to the list with the new trip highlighted, and leaving an unsaved plan triggers a warning.

## Starting Point

Change A is merged: all landing redirects point to `/trips`. The generator and list already share almost no state (only an `onTripSaved` callback), middleware already protects anything under `/trips`, and there is no client-side router, so each navigation is a full page load.

## Desired End State

Sign-in, sign-up and `/` land on `/trips/new`. Accept goes to `/trips?saved=<id>`, where the trip is expanded, highlighted and announced with a status message. On `/trips/new`, leaving mid-generation or mid-review shows the browser's confirmation. Smoke, E2E and docs match the new routes.

## Key Decisions Made

| Decision | Choice | Why | Source |
| --- | --- | --- | --- |
| Product routing and header | `/trips/new` home, `/trips` list, header buttons per app-layout-redesign | Already agreed with the user | Research (history) |
| Saved-id hand-off | Query param `?saved=<id>`, stripped via `replaceState` | Stateless, testable by URL, no storage failure modes | Plan |
| Trust of the param | Only highlight/announce an id found in the user's fetched trips; message built from trip data | Prevents reflected-text spoofing | Plan |
| Unsaved-plan warning | `beforeunload` in loading + review only, disarmed synchronously before Accept navigation | One mechanism covers header, reload, tab close | Plan |
| Post-save UX | Highlight + `role="status"` message on `/trips` | Announcement before navigation is lost | Plan |
| F8 sequencing | This change first; F8 rebases | Touches different lines | Plan |
| File layout | `src/pages/trips/index.astro` + `new.astro` | Room for `/trips/[id]` later | Plan |

## Scope

**In scope:** new/split pages, redirect targets, header, post-save hand-off, status message, `beforeunload` warning, smoke/E2E/tooling/doc updates, kitchen-sink states.

**Out of scope:** trip edit/delete, detail page, custom in-app confirm dialog, warning in the error state, SSR trip list, F8, middleware logic changes.

## Architecture / Approach

Move, not rewrite: `TripGeneratorFlow` goes on its own page and navigates after save; `TripsPanel` becomes list-only and reads `saved` once at mount (before the first list render) to feed the existing `TripList` highlight. A small hook owns the `beforeunload` listener and exposes a synchronous `disarm()` for the Accept path.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Split the routes | Two pages, new redirect targets, header, smoke/E2E/UI-scan updates, plain Accept→`/trips` | Missed hard-coded `/trips` expectation or UI-scan list entry |
| 2. Post-save hand-off | `?saved=<id>` highlight and status message, dead success path removed | Id captured too late so `TripItem` mounts un-highlighted |
| 3. Unsaved-plan warning + docs | `beforeunload` guard, its E2E, CLAUDE.md/test-plan updates | Listener still armed during Accept navigation; dialog testing in Playwright |

**Prerequisites:** local Supabase running for smoke/E2E (`npx supabase start`).
**Estimated effort:** ~2-3 sessions across 3 phases.

## Open Risks & Assumptions

- Browser `beforeunload` dialogs need prior user interaction on the page; the E2E must interact (fill/click) before navigating.
- Bookmarks to `/trips#new-trip` degrade to the list page.
- F8 may need a trivial rebase on `signin.ts`/`signup.ts`/`smoke.mjs`.

## Success Criteria (Summary)

- A signed-in user lands on the generator, and an accepted plan returns them to a list showing it highlighted and announced.
- Leaving a pending plan prompts; Discard and Accept never do.
- Lint, build, tests, smoke and Playwright suite are green; docs describe the new layout.
