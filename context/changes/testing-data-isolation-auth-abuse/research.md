---
date: 2026-11-26T15:03:53+01:00
researcher: kismail
git_commit: 36e30933c52fb65afc93e0f65ff0d4304415ba37
branch: main
repository: tripplaner
topic: "Phase 3 — data isolation (#3), route protection (#4), input validation and Gemini call limits (#5)"
tags: [research, codebase, rls, middleware, smoke, validation, rate-limit, supabase]
status: complete
last_updated: 2026-11-26
last_updated_by: kismail
last_updated_note: "Recorded decision: rate limit pinned as KNOWN GAP, limiter out of scope"
---

# Research: Data isolation, auth and abuse (test-plan Phase 3)

**Date**: 2026-11-26T15:03:53+01:00
**Researcher**: kismail
**Git Commit**: 36e30933c52fb65afc93e0f65ff0d4304415ba37 (working tree has unrelated uncommitted `.claude/` and `test-plan.md` edits; inspected app files are unchanged)
**Branch**: main
**Repository**: tripplaner

## Research Question

Ground the three Phase 3 risks from `context/foundation/test-plan.md` §2:
#3 user B cannot read/change/delete user A's plan; #4 no session → redirect from protected routes, valid session not rejected; #5 oversized/odd city input rejected server-side and excess Gemini calls limited. What enforces each today, where are the gaps, and what existing test assets can be reused?

## Summary

- **#3:** On the inspected path (the only migration, the `src/pages/api/trips/*` routes, `src/lib/supabase.ts`) isolation rests on Postgres RLS with the anon key plus the user's cookie session. No service-role key is used in `src`. No endpoint addresses a trip by id (only `POST` and `GET` on `/api/trips`, `POST` on `/api/trips/generate`), so there is no route-level IDOR surface. No cross-user gap was found by reading, but **nothing has been observed at runtime**: no existing test uses two users, an anon client, or cross-user update/delete.
- **#4:** Protection is middleware-only for `/trips` (page) and has a second in-route `locals.user` check for the API routes. The route list is a hand-maintained allow-list with `startsWith` matching. Smoke already covers anonymous `/` and `/trips` redirect, anonymous `/api/trips` 401, and signed-in `/trips` 200. Encoded-path variants (`/%74rips`, `//trips`) were not tested; whether they bypass is **unconfirmed**.
- **#5:** The server validates the city (`trim().min(1).max(100)`, string only) on `/api/trips/generate` before any Gemini call, and existing route tests cover empty/whitespace/101-char/bad `day_count`/invalid JSON/401. **No rate limit of any kind exists** in the inspected code or `wrangler.jsonc`; each `/generate` call can cause up to 6 Gemini fetches. The limit half of risk #5 cannot be proven protected today; a test can only document the gap.

## Detailed Findings

### #3 Data isolation

- Schema, only migration `supabase/migrations/20260926141148_create_trips_schema.sql`: `trips.user_id` NOT NULL FK to `auth.users` with cascade, no default (L8-14); `trip_points.user_id` denormalized, NOT NULL (L18-29). RLS enabled on both tables (L53-54). Per-operation policies for select/insert/update/delete on each of the 2 tables, all `to authenticated`, all `auth.uid() = user_id` (trips L56-72; trip_points L77-93). No `anon` policy and no GRANT/REVOKE in the migration, so anon denial relies on Supabase default grants plus RLS — **inferred, not observed**.
- Trigger `trip_points_sync_user_id` (L48-51) runs `BEFORE INSERT OR UPDATE` and, via `SECURITY DEFINER` function (L36-46, `search_path=''`), overwrites `new.user_id` from the parent trip, bypassing RLS on `trips`. Expected consequence for a foreign `trip_id`: the point's `user_id` becomes A's id and the `WITH CHECK` of B's session fails. The BEFORE-trigger-then-WITH-CHECK order is reasoned from Postgres semantics, not observed. Side effect: error shape may differ for existing-foreign vs nonexistent trip id (existence probe, low severity).
- App code (`src/pages/api/trips/index.ts`): POST takes `user_id` from the session (L82, L98), never from the body; GET filters `.eq("user_id", locals.user.id)` (L149-153) in addition to RLS. **Test implication:** a test through the GET route would still pass if the select policy were dropped (app-level filter masks it); an RLS test must use user B's own Supabase client directly.
- Reusable (`tests/helpers/supabase-db.ts`): `adminClient()` (L31, refuses non-local URL L23-26), `createTestUser()` (L43-65 → `{id, client, cleanup}`), `loadSaveRoute`/`callSave` (L68, L76, POST only), `readTrips`/`readPoints`/`deleteTripsOf`. Missing: an anon (no-session) client helper (`SUPABASE_URL`/`SUPABASE_KEY` are env vars, not exported), and a GET caller. Runner: `scripts/run-db-tests.mjs` + `vitest.db.config.ts` (`tests/db/**`), fails loudly if Supabase is down.
- Existing db tests (`harness.test.ts`, `trips-save.test.ts`, `trips-save-failure.test.ts`): none involves two users, cross-user update/delete or anon (per the worker's grep/read; `trips-save*.test.ts` not read in full).

### #4 Route protection

- `src/middleware.ts` (read directly): `PROTECTED_ROUTES = ["/trips", "/api/trips"]` (L4); user from `supabase.auth.getUser()` (server-validated, L15-24); `error` ignored so expired/failed lookup → `user = null` (fail-closed); trailing slashes stripped (L27-28); match is `normalizedPath.startsWith(route)` (L33), so `/tripsfoo` over-matches (harmless). No user: `/api/*` → 401 `{"error":"unauthorized"}`, pages → 302 `/auth/signin` (L36-42). `/dev/` → rewrite to `/404` outside dev, before user resolution (L11-13). No try/catch around `getUser`; a thrown error would be a 500 (uncertain; supabase-js normally returns errors).
- Page inventory (11 files under `src/pages`, per worker): `trips.astro` has **no** page-level auth check (middleware only); `api/trips/index.ts` (GET L133/134, POST L34/35) and `generate.ts` (L14) have in-route `locals.user` guards. `/api/auth/*`, `/auth/confirm-email`, `/` are public by design; `/auth/signin|signup` are guest-only (exact match).
- **Open, untested:** raw `context.url.pathname` is used with no decoding. If Astro decodes the path when routing, `/%74rips`, `//trips`, `/trips/.` could skip `PROTECTED_ROUTES` while still rendering `trips.astro`. Not confirmed either way; a smoke probe resolves it cheaply.
- `scripts/smoke.mjs` (per worker): fetch with `redirect:"manual"`, manual cookie jar, Origin header, fresh `smoke-${Date.now()}@example.com` per run. Covers: anon `/` and `/trips` → 302 `/auth/signin`; anon `/api/trips` → 401; signed-in `/`, `/auth/signin`, `/auth/signup`, `/auth/signin/` → 302 `/trips`; signed-in `/trips` → 200; after signout `/trips` → 302. Not covered: anon `POST /api/trips/generate`, anon `POST /api/trips`, trailing-slash/encoded variants of protected paths, tampered/garbage auth cookie, authenticated `GET /api/trips` → 200, `/dev/*` 404 in the preview build. Extending = appending entries to `steps`.
- CI `smoke` job (`.github/workflows/ci.yml` L32-65): local Supabase (signup auto-confirms; `enable_confirmations = false`, `supabase/config.toml` L209), `npm run test:db`, build, `npm run preview` on :4321, `npm run smoke`.
- Plain-Node middleware test is feasible with mocks: `vi.doMock("astro:middleware", () => ({ defineMiddleware: (f) => f }))`, `vi.doMock("@/lib/supabase", ...)`, and `import.meta.env.DEV` control (`vi.stubEnv`; not verified to work for `import.meta.env.DEV` in this Vitest setup). It would cover matching logic but **not** Astro's real path decoding, so the encoded-path question belongs in smoke against the built server. The test-plan anti-pattern "a test that mirrors the route list from code" applies: probe paths from the product contract (`/trips`, `/api/trips`, `/api/trips/generate`), not by importing `PROTECTED_ROUTES`.

### #5 Input validation and Gemini call limits

- `src/pages/api/trips/generate.ts`: schema `city: z.string().trim().min(1).max(100)`, `day_count` int 1..14 (L8-11); extra keys stripped (non-strict); no charset restriction; length counts UTF-16 code units after trim. Order: auth 401 (L14-19) → JSON parse (`invalid_json` 400, L21-29) → zod (`invalid_input` 400, L31-37) → Gemini. Content-Type is not checked; no body-size limit in code (platform limit unverified). Errors: 502 `generation_failed`, 500 `unexpected_error`.
- Save route (`index.ts` L25-32, L16-23, L18, L29): city 1..100, `day_count` 1..14, `days` 1..14, points per day 1..20, name 1..200, description ≤2000, lat/lng ranges, day-count cross-check (L62). The saved `city` is client-controlled and not bound to a generated plan.
- Prompt (`src/lib/services/gemini.ts` L62-79): `city.slice(0,100)` re-cap, interpolated inside `"""…"""` with an "untrusted" label; delimiter not escaped, so a `"""` in city closes the block. Impact bounded by `responseSchema` plus zod revalidation (L157-170): injection can mostly shape point name/description text, which has no length cap on the `/generate` response (caps apply only at save).
- Calls per request: only 503 retried, 5 retries → at most 6 fetches, 20 s attempt timeout, 60 s deadline (`gemini.ts` L26-27, L31, L119-126; matches test-plan §6.6).
- **Rate limit: none found.** Searched code, `wrangler.jsonc` (assets + observability only), `astro.config.mjs`, middleware, DB (no counter table). Only Supabase auth rate limits (`config.toml` L180) exist. Outside-repo controls (Cloudflare WAF/rate rules) not inspected.
- Client side is no defence: city `<Input>` has no `maxLength`, form is `noValidate` (`GeneratorForm.tsx` L75-87; `useTripGenerationForm.ts` L19-31).
- Existing coverage (`tests/api/trips-generate.test.ts`): 401, invalid JSON, empty/whitespace city, 101-char city, `day_count` 0/15/2.5/"2", each asserting 0 Gemini fetches; six 503 → 6 calls → 502 (L171). Gaps: exactly-100-char boundary accepted; city as number/null/array/object/missing; body null/array/primitive; control chars/newlines/`"""` and what reaches the Gemini request body (`scriptFetch` records only URLs, so needs a small helper extension); save-route validation has no route-level test in `npm test` (db tests need Supabase); rate limit.

## Code References

- `supabase/migrations/20260926141148_create_trips_schema.sql:36-51,53-93` — trigger and RLS policies
- `src/middleware.ts:4,11-13,15-24,27-44` — protected list, dev rewrite, user resolution, matching, 401/redirect
- `src/pages/api/trips/index.ts:25-32,35,82,98,134,149-153` — save schema, auth, user_id from session, GET filter
- `src/pages/api/trips/generate.ts:8-37` — guard and input schema
- `src/lib/services/gemini.ts:26-31,62-79,119-126` — limits, prompt, retries
- `tests/helpers/supabase-db.ts:23-76` — reusable DB helpers
- `tests/helpers/gemini-stub.ts` — `scriptFetch` (URLs only)
- `scripts/smoke.mjs:38-82` — smoke steps (worker-reported lines)

## Architecture Insights

- Defence is layered for API routes (middleware + in-route check + RLS) but single-layer for the `/trips` page (middleware only; its data still comes via the protected API + RLS).
- Protection is an allow-list; a new top-level page is public until added to `PROTECTED_ROUTES`.
- Phase 1/2 conventions (cookbook §6.1–6.2): Vitest plain Node, literals from the contract, independent service-role oracle.

## Historical Context (from prior changes)

- `context/archive/2026-09-26-generate-and-save-trip-plan/reviews/impl-review.md:58-75` (F4) — per-user generate limit accepted as MVP risk; `follow-ups/review-fixes.md:5-8` queues it (N/min via KV or Supabase counter). Current verdict: **still not implemented** (inspected files above).
- `context/archive/2026-11-18-testing-gemini-boundary/plan.md:33` — input-abuse and rate-limit tests deferred to Phase 3. Supported.
- Archived note claims a "SESSION" KV binding exists: **not found** in `wrangler.jsonc` (possibly adapter-provisioned; unconfirmed).
- `test-plan.md:63` Risk #5 expects "any call-rate limit" in scope; with none existing, the test either documents the gap (like Phase 2's KNOWN GAP) or waits for a limiter.

## Related Research

- `context/archive/2026-11-18-testing-gemini-boundary/` and `context/changes/testing-plan-persistence/` (db-test harness origin).

## Open Questions

1. **Decided (user, 2026-11-26): pin "no limit" as a KNOWN GAP test; the limiter is queued separately, not part of this change.** (Candidate limiters for later: Supabase counter table with RLS, or Cloudflare rate-limit binding; KV is eventually consistent.)
2. Do encoded/odd paths (`/%74rips`, `//trips`, `/trips/.`, `/api/%74rips/generate`) bypass the middleware in the built server? Resolve with smoke probes.
3. Does an RLS-rejected foreign insert return an error (42501) or an empty result via PostgREST? Confirm in the first test; also confirm anon denial and trigger/WITH CHECK ordering at runtime.
4. Should `/generate` city be tightened (control chars, `"""`)? Today only length is enforced; product call.
5. Is `import.meta.env.DEV` controllable in plain Vitest for a middleware unit test?
6. Cloudflare-side body-size limits and WAF rules: not inspected.
