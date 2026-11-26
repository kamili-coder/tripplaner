# Test Plan

> Phased test rollout for this project. Strategy is frozen at the top
> (§1–§5); cookbook patterns at the bottom (§6) fill in as phases ship.
> Read before writing any new test.
>
> Refresh: re-run `/10x-test-plan --refresh` when stale (see §8).
>
> Last updated: 2026-11-26 (Phase 4 shipped)

## 1. Strategy

Tests follow three non-negotiable principles for this project:

1. **Cost × signal.** The cheapest test that gives a real signal for the
   risk wins. Do not promote to e2e because e2e "feels safer." Do not put a
   vision model on top of a deterministic check that already catches the
   regression.
2. **User concerns are first-class evidence.** Risks anchored in "the team
   is worried about X, and the failure would surface somewhere in <area>"
   carry the same weight as PRD lines or hot-spot data.
3. **Risks are scenarios, not code locations.** This plan documents _what
   could fail_ and _why we believe it's likely_ — drawn from documents,
   interview, and codebase _signal_ (churn, structure, test base). It does
   NOT claim to know which line owns the failure. That knowledge is
   produced by `/10x-research` during each rollout phase. If the plan and
   research disagree about where the failure lives, research is the
   ground truth.

Hot-spot scope used for likelihood weighting: `src/`, `scripts/`,
`supabase/migrations/` (excluded: dist, coverage, fixtures, package-lock.json,
`src/db/database.types.ts`, `context/`, `.claude/`). Only 6 commits in scope
over 30 days — git signal is weak; likelihood ratings rely mainly on the
interview and the PRD.

## 2. Risk Map

The top failure scenarios this project must protect against, ordered by
risk = impact × likelihood. The Source column cites the evidence that
surfaced each risk, never a code location.

| #   | Risk (failure scenario)                                                                                                                | Impact | Likelihood | Source (evidence — not anchor)                                                                                                                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Gemini is unavailable, returns "busy", an empty or malformed JSON, and the user sees a silent failure or an empty plan                 | High   | High       | interview Q1, interview Q2 (early "busy" responses), PRD FR-003, PRD guardrail "visible feedback while waiting"                                                                               |
| 2   | An accepted plan is not saved to the database, is saved partially, or is overwritten                                                   | High   | Medium     | interview Q1, PRD guardrail "never silently lost or overwritten", PRD US-01                                                                                                                   |
| 3   | A user sees or modifies another user's trips (ownership not enforced)                                                                  | High   | Medium     | interview Q1, PRD guardrail "data isolation", hot-spot dir `src/pages/api` (5 commits/30d)                                                                                                    |
| 4   | An unauthenticated user reaches protected routes, or a signed-in user is wrongly logged out                                            | High   | Medium     | PRD FR-001, hot-spot `src/middleware.ts` (3 commits/30d), hot-spot dir `src/components/auth` (18 commits/30d — churn caused by returning to the project, not by a problem area; interview Q3) |
| 5   | Free-text city input reaches the AI prompt without server-side validation, and the number of Gemini calls is not limited (abuse, cost) | Medium | Medium     | PRD FR-002 (free text), tech-stack `has_ai: true`                                                                                                                                             |
| 6   | Secrets (Gemini key, Supabase keys) or personal data leak into logs, error bodies or the frontend bundle                               | High   | Low        | tech-stack (server-only secrets), PRD FR-001                                                                                                                                                  |

Interview Q3 also shows a general lack of confidence on every change, verified
today only by manual checks — a project-wide absence of a safety net, not a
single area.

### Risk Response Guidance

| Risk | What would prove protection                                                                                                           | Must challenge                                                           | Context `/10x-research` must ground                                                            | Likely cheapest layer                                | Anti-pattern to avoid                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| #1   | On "busy", empty and malformed Gemini responses the user gets a clear error or a valid plan after retry, and nothing is persisted     | "It works after a few retries" does not mean retry exhaustion is handled | Gemini call boundary, retry policy, response-shape validation, error translation to the client | integration with a stubbed Gemini client             | A stub that always returns valid JSON (happy path only)      |
| #2   | After acceptance the plan is in the database with the right number of days and points, and a mid-write failure leaves no partial data | "HTTP 200" does not mean rows exist                                      | Save path, transactionality, Supabase error handling, what "overwrite" means here              | integration against local Supabase                   | Expected values copied from production code (oracle problem) |
| #3   | User B cannot read, change or delete user A's plan, even knowing its identifier                                                       | "Signed in" does not mean "owner"                                        | RLS policies, API routes touching trips, how the user id reaches queries                       | integration against local Supabase with two accounts | A test with only one account                                 |
| #4   | No session means redirect from protected routes; a valid session is not rejected                                                      | A green sign-in smoke does not prove route protection                    | Protected-route list, session handling in middleware                                           | extend existing `smoke`; integration if cheaper      | A test that mirrors the route list from code                 |
| #5   | Oversized or odd city input is rejected server-side; excess Gemini calls are limited                                                  | Client-side form validation does not replace server validation           | Server input schema, any call-rate limit                                                       | unit/integration on the route                        | Testing client-side validation only                          |
| #6   | The built bundle and error responses contain no secrets                                                                               | "Secrets live in server-only env" does not prove they never leak         | Env configuration, error body content, bundle output                                           | bundle scan in CI                                    | Manual "I looked, there's nothing"                           |

## 3. Phased Rollout

Each row is a discrete rollout phase that will open its own change folder
via `/10x-new`. Status moves left-to-right through the values below; the
orchestrator updates Status as artifacts appear on disk.

| #   | Phase name                     | Goal (one line)                                                                          | Risks covered           | Test types                          | Status   | Change folder                                      |
| --- | ------------------------------ | ---------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------- | -------- | -------------------------------------------------- |
| 1   | Test runner + Gemini boundary  | Set up the test runner; prove Gemini failures end in a clear error, not a silent break   | #1                      | integration (stubbed Gemini client) | complete | context/changes/testing-gemini-boundary/           |
| 2   | Plan persistence               | Prove an accepted plan lands in the database whole and is never overwritten              | #2                      | integration (local Supabase)        | complete | context/changes/testing-plan-persistence/          |
| 3   | Data isolation, auth and abuse | Prove account B cannot touch account A's plans, routes are protected, input is validated | #3, #4, #5              | integration, extended smoke         | complete | context/changes/testing-data-isolation-auth-abuse/ |
| 4   | Quality-gates wiring           | Lock the floor: tests in CI and pre-commit, secret check on the bundle                   | #6 + hardening of #1–#5 | gates                               | complete | context/changes/testing-quality-gates-wiring/      |
| 5   | Browser-level (E2E)            | Prove the auth gate, the visible Gemini failure and plan persistence through the real UI | #4, #1, #2              | e2e (Playwright, mocked Gemini)     | complete | PR #7, #8 (no change folder)                       |

An AI-native layer is deliberately not included: deterministic tests give
enough signal for these risks, and a vision model would add none.

## 4. Stack

Detected state: Vitest suite in `tests/` (rollout Phase 1) plus `npm run smoke`
(sign-in flow, `scripts/smoke.mjs`). The `.claude/skills/*` tests do not cover
the application.

| Layer                | Tool                                                        | Version | Notes                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit + integration   | Vitest (`npm test`)                                         | 5.1.1   | Plain Node, `vitest.config.ts`, files in `tests/**/*.test.ts`. No workerd pool: logic under test does not need it                                                    |
| API mocking          | `vi.stubGlobal("fetch")` via `tests/helpers/gemini-stub.ts` | —       | Only at the Gemini network edge; no msw                                                                                                                              |
| database integration | Vitest + local Supabase (`npm run test:db`)                 | 5.1.1   | Needs Docker and `npx supabase start`. `vitest.db.config.ts`, files in `tests/db/**`, excluded from `npm test`. Runs in the CI `smoke` job                           |
| e2e                  | Playwright (`npx playwright test`)                          | 1.65.1  | `tests/e2e/*.spec.ts`, config `playwright.config.ts`, setup in `context/foundation/test-stack.md`. Only browser-level risks: #4 (seed), #1, #2, unsaved-plan warning |
| smoke                | `scripts/smoke.mjs` (`npm run smoke`)                       | —       | Auth flow plus route protection: anonymous denial across the API surface, encoded/odd path variants, garbage session cookie, dev-only route 404                      |
| lint                 | ESLint + `lint:ui`                                          | —       | Pre-commit via husky + lint-staged. Also bans `.only`/`.skip`/`.todo` in `tests/**` and makes `no-console` an error in `src/`                                        |

**Stack grounding tools (current session):**

- Docs: none (Context7 / framework docs MCP not available in current session); checked: 2026-11-18
- Search: none (Exa.ai not available in current session); checked: 2026-11-18
- Runtime/browser: built-in browser pane (Claude_Browser) — not used; checked: 2026-11-18
- Provider/platform: none relevant exposed (Supabase/Cloudflare MCP not available in current session); checked: 2026-11-18

## 5. Quality Gates

| Gate                                                                                                                                                                                           | Where                  | Required?                         | Catches                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------- | ------------------------------------------------------------- |
| lint + typecheck                                                                                                                                                                               | local + CI             | required (already wired)          | syntactic / type drift                                        |
| UI literal scan (`lint:ui`)                                                                                                                                                                    | pre-commit             | required (already wired)          | design-token violations                                       |
| auth + route-protection smoke (`npm run smoke`)                                                                                                                                                | CI                     | required (already wired)          | broken sign-in flow, anonymous access to protected routes     |
| unit + integration (`npm test`)                                                                                                                                                                | local + CI (`ci` job)  | required (wired in §3 Phase 1)    | logic regressions                                             |
| persistence tests (`npm run test:db`)                                                                                                                                                          | CI (`smoke` job)       | required (wired in §3 Phase 2)    | lost or partial plans, overwrite                              |
| data isolation tests (`npm run test:db`, `tests/db/trips-isolation.test.ts`; `trips-delete.test.ts` and `trips-points-write.test.ts` add cross-user UPDATE/DELETE/INSERT for points and trips) | CI (`smoke` job)       | required (wired in §3 Phase 3)    | cross-user access, loosened RLS policy                        |
| tests in pre-commit (`vitest related --run`)                                                                                                                                                   | local                  | recommended (wired in §3 Phase 4) | regressions before commit                                     |
| test floor (`lint` ban on skips + `scripts/check-test-floor.mjs`)                                                                                                                              | CI (`ci`, `smoke`)     | required (wired in §3 Phase 4)    | deleted, skipped or zero-test suites                          |
| error-body canary test (`tests/api/trips-generate.test.ts`)                                                                                                                                    | CI (`ci` job)          | required (wired in §3 Phase 4)    | Gemini key or upstream text in error bodies                   |
| bundle secret scan (`scripts/scan-bundle.mjs`)                                                                                                                                                 | CI (`smoke`, `deploy`) | required (wired in §3 Phase 4)    | secret leakage into the bundle, `.dev.vars` in the artifact   |
| browser-level tests (`npx playwright test`, `tests/e2e/`)                                                                                                                                      | CI (`e2e` job)         | required (gates `deploy`)         | auth gate, Gemini failure shown to the user, plan persistence |

## 6. Cookbook Patterns

How to add new tests in this project. Each sub-section is filled in once
the relevant rollout phase ships; before that, it reads "TBD".

### 6.1 Adding a unit test

- Runner: Vitest, plain Node (`vitest.config.ts`: `@` → `src`, `include: tests/**/*.test.ts`). Run `npm test`.
- Location: top-level `tests/` mirroring the code (`tests/services/`, `tests/api/`, `tests/helpers/`). Never under `src/pages/` — every file there becomes a route.
- `astro:env/server` does not exist outside Astro: mock it per file. Use `vi.resetModules()` + `vi.doMock("astro:env/server", () => ({ GEMINI_API_KEY: ... }))` before a dynamic `import("@/...")`, so each test controls the value (including `undefined`).
- Expected values are literals written from the contract, never imported from production constants or schemas (oracle problem).

### 6.2 Adding an integration test

- Gemini-failure pattern (route level): `tests/api/trips-generate.test.ts`. Import the exported `POST` and call it with a minimal fake context (`{ locals: { user }, request }` cast to `APIRoute`'s argument). Mock `@/lib/supabase` and assert `createClient` is never called; assert every `fetch` URL is the Gemini endpoint ("nothing persisted").
- Persistence pattern against local Supabase: `tests/db/trips-save.test.ts`, run with `npm run test:db` (needs `npx supabase start`; fails loudly, never skips, if Supabase is down).
  - Config split: `vitest.db.config.ts` includes only `tests/db/**`; `vitest.config.ts` excludes it, so `npm test` needs no Docker.
  - `scripts/run-db-tests.mjs` reads `API_URL`, `ANON_KEY`, `SERVICE_ROLE_KEY` from `supabase status -o env` and passes them to Vitest as `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
  - Helpers in `tests/helpers/supabase-db.ts`: `createTestUser()` (fresh user per test via `signUp`; `cleanup()` deletes the auth user and cascades), `loadSaveRoute()` (mocks `@/lib/supabase` to return the real signed-in client, so RLS and the user_id trigger are exercised), `callSave()`, `readTrips`/`readPoints`.
  - The oracle is an independent service-role read (`adminClient()`), never the route's 201 body.

### 6.3 Adding an e2e test

- Only for risks that need a browser (cross auth/routing/API/DB or exist only in the rendered UI). Chosen: #4 auth gate + session survives reload (seed, `tests/e2e/seed.spec.ts`, no mocks), #1 Gemini failure shown to the user as a visible error (needs a server-side Gemini mock), #2 accepted plan saved whole and visible after a real reload (`tests/e2e/accepted-plan-persists.spec.ts`, same mock; cleanup through PostgREST as the E2E user, local Supabase only). #3, #5, #6 stay in integration/smoke/bundle scan.
- Conventions: see "Project conventions (tripplaner)" in `.claude/skills/10x-e2e/references/e2e-quality-rules.md`; setup facts in `context/foundation/test-stack.md`.

### 6.4 Adding a test for a new API endpoint

- Ownership/authorization pattern: `tests/db/trips-isolation.test.ts` (run with `npm run test:db`).
  - Create user A and user B once in `beforeAll` with `createTestUser()` (keeps sign-ups under the local auth rate limit); seed A's rows with `adminClient()` in `beforeEach`; clear with `deleteTripsOf()` in `afterEach`; `cleanup()` both in `afterAll`.
  - Test RLS with the user's OWN client (`b.client.from("trips")...`), never through the route: `GET /api/trips` also filters `.eq("user_id")` and would pass with RLS dropped. Use `anonClient()` for the no-session case.
  - Do not chain `.select()` on foreign insert/update tests: RETURNING also runs the select policy and masks a loosened insert/update policy.
  - Oracle: an independent service-role read (`readTrips`/`readPoints`) proving A's rows are unchanged. Always keep a positive control (A can read/update own row) so negative results are not a broken harness.
  - For route-level checks use `loadTripsRoutes(() => user.client)`, `callSave()` and `callList()`.
  - Route protection (middleware) is probed in `scripts/smoke.mjs` against the real server, from the product contract (`/trips`, `/trips/new`, `/api/trips`, `/api/trips/generate`), not by mirroring `PROTECTED_ROUTES`.

### 6.5 Adding a test for AI-response handling

- Stub only global `fetch`, with `scriptFetch(steps)` from `tests/helpers/gemini-stub.ts`: an ordered list of `{ status, body }` / `{ throws }` steps. A call beyond the script rejects and still counts, so always assert the exact `calls` count. Never use an always-valid stub; each test scripts its own sequence.
- Fixtures: `validGeminiBody(days)` and `geminiEnvelope(text)` are hand-written, not built from `itinerarySchema`.
- Retry/deadline logic: `vi.useFakeTimers()` and drive the call with `settle()` from `tests/helpers/timers.ts` (steps the fake clock through retry delays). A step's `onCall` can advance the fake clock (`vi.setSystemTime(Date.now() + 25_000)`) to test the shared deadline. Do not rely on `AbortSignal.timeout`.
- Cause (`upstream` vs `invalid_response`) and retry counts are observable only at service level (`tests/services/gemini.test.ts`); route tests pin the user-visible contract (502 `generation_failed`, no `days`).

### 6.5a Quality gates (floor, scan, pre-commit)

- Adding or removing tests means editing `tests/floor.json` in the same commit (`unit` and `db`: files + passed tests). CI fails if a suite runs fewer than the floor, or has any skipped/todo test. Raising it is deliberate; lowering it needs a reason in the commit.
- Check locally: `npx vitest run --reporter=json --outputFile=<tmp> && node scripts/check-test-floor.mjs unit <tmp>` (for DB: `npm run test:db -- --reporter=json --outputFile=<tmp>`, then `db`).
- Bundle scan: `smoke` builds with a random canary as `GEMINI_API_KEY` (in `.env` and `.dev.vars`), then `scripts/scan-bundle.mjs --self-test` (planted canary must be found, so a green scan is not vacuous) and `scripts/scan-bundle.mjs --dist dist --canary-env GEMINI_CANARY`. The only excepted file is `dist/server/.dev.vars` (needed by `astro preview`). `deploy` asserts `--forbid-file .dev.vars`.
- Pre-commit runs `vitest related --run --passWithNoTests` on staged `*.{ts,tsx,astro}`. Limitation: it selects tests through the module graph (checked: a `gemini.ts` edit selects both Gemini test files, a route edit only the route test); dependencies reached only through mocked modules or runtime `import()` may not be selected, so a green hook is not proof. CI is the real floor.

### 6.6 Per-rollout-phase notes

(Optional. Appended after each phase lands.)

**Phase 1 — Test runner + Gemini boundary** (`context/changes/testing-gemini-boundary/`)

- Plain Vitest imports `src/lib/services/gemini.ts` fine; no `getViteConfig()` fallback was needed.
- Pinned behavior: only HTTP 503 is retried (max 6 calls, shared 60 s deadline); network error, 429 and 500 are not retried.
- The empty-candidate guard in `gemini.ts` is behaviorally redundant: without it `JSON.parse(undefined)` throws and is mapped to the same `invalid_response`. Do not expect a test to catch its removal.
- `finishReason` is still unread by production code (product question, undecided).
- On Windows with `core.autocrlf=true`, `npm run lint` reports CRLF (`Delete ␍`) on every file; CI (LF) is unaffected.

**Phase 2 — Plan persistence** (`context/changes/testing-plan-persistence/`)

- The save (`POST /api/trips`) is not transactional. Two paths leave a trip with zero points and are pinned as KNOWN GAP in `tests/db/trips-save-failure.test.ts`: an exception after the trip insert (the `catch` has no cleanup) and a failed cleanup `delete`. After a single-RPC/transaction fix, flip both tests to expect 0 trips.
- A real database rejection (NUL character in a point name, accepted by zod, rejected by Postgres `text`) is cleaned up: 0 trips, 0 points.
- `postgrest-js` turns a rejected `fetch` into an `{ error }` result instead of throwing, so a failing `fetch` reaches the error branch, not `catch`. To reach `catch`, wrap the client in a Proxy whose `from("trip_points")` throws.
- There is no overwrite path in code: a second accept creates a second independent trip. The test pins that, so a future upsert/replace semantics fails it.

**Phase 3 — Data isolation, auth and abuse** (`context/changes/testing-data-isolation-auth-abuse/`)

- RLS error shape (local Supabase): a foreign INSERT (point under A's trip, trip owned by A, update of `user_id`/`trip_id`) is rejected with Postgres code 42501; foreign SELECT/UPDATE/DELETE return an empty result, not an error. Anon insert is rejected; anon select returns no rows or a permission error.
- Policies overlap: for UPDATE, Postgres also applies the SELECT policy to the new row. Loosening `trip_points_update_own` alone changes no test result (`trip_points_select_own` still blocks); loosening select + update together fails 3 tests. Loosening `trips_select_own` fails the read test.
- Path probes (production preview, anonymous): `/trips/`, `/%74rips`, `//trips` → 302 `/auth/signin`; `/api/trips/`, `/api/%74rips`, `/api/trips//generate` → 401; `/dev/kitchen-sink` and `/%64ev/kitchen-sink` → 404; malformed `/%E0%A4%A` → 404 (never 500). No bypass found, so `src/middleware.ts` was not changed. `/trips/.` is not probed (fetch normalizes it to `/trips/`).
- A garbage `sb-*-auth-token` cookie is treated as anonymous (302 on `/trips`, 401 on `/api/trips`).
- `/api/*` protection is two layers: middleware and an in-route `locals.user` check. Removing `/api/trips` from `PROTECTED_ROUTES` fails no smoke step (the route still answers 401); removing `/trips` fails 5.
- `city` contract pinned on `/api/trips/generate`: trim, 1..100 chars, string only; bad body shapes → 400 `invalid_input`. ACCEPTED TODAY (current behavior, not endorsement): newline and `"""` in `city` reach Gemini inside the prompt. Tightening validation should flip those two tests.
- KNOWN GAP: no Gemini call-rate limit. `tests/api/trips-generate.test.ts` pins 10 sequential requests → 10 × 200 and 10 Gemini fetches. When the limiter lands (archived F4, `context/archive/2026-09-26-generate-and-save-trip-plan/follow-ups/review-fixes.md`), flip it to assert 429 and fewer fetches.

**Phase 4 — Quality-gates wiring** (`context/changes/testing-quality-gates-wiring/`)

- Floors at ship: unit 2 files / 62 tests, db 4 files / 24 tests.
- The error-body test uses a canary key and plants it (plus a marker) in each upstream failure; mutation check (forwarding upstream text into the 502 body) fails all 4 cases.
- The Cloudflare adapter writes `dist/server/.dev.vars` from root `.dev.vars` **or `.env`**; a build with neither (env passed via process env, as in `deploy`) has none. Deleting only `.dev.vars` is not enough.
- UNVERIFIED: whether `wrangler deploy` uploads `dist/server/.dev.vars`. `deploy` has a clean build so the assertion passes; a `wrangler deploy --dry-run --outdir` check was not added (optional).
- Recommendation: make `ci` and `smoke` required status checks in GitHub branch protection (not verifiable from here).
- Gotchas: no coverage thresholds by design (count floor instead); `vitest related` does not see mocked/dynamic dependencies.

**Route split `/trips` + `/trips/new`** (`context/changes/trips-new-split/`)

- Smoke: sign-in, sign-up and `/` now expect `Location: /trips/new`; signed-in `GET /trips/new` → 200; anonymous `/trips/new` and `/trips/new/` are denied (302 `/auth/signin`) like `/trips`.
- E2E: `tests/e2e/unsaved-plan-warning.spec.ts` (risk: a generated, unaccepted plan is lost without warning). With a mocked "happy" city it reaches review, clicks a header link while dismissing the `beforeunload` dialog (URL and plan stay), then Discards and asserts navigation proceeds with no dialog. Accept's no-dialog path is covered by `accepted-plan-persists.spec.ts`, which would block on an undismissed dialog.

**Manage trip points** (`context/changes/manage-trip-points/`)

- `tests/db/trips-delete.test.ts` and `tests/db/trips-points-write.test.ts` extend the isolation pattern to points and trips: cross-user UPDATE/DELETE/INSERT is blocked by RLS and the owner's own writes work (positive control).
- E2E cleanup (`deleteTripsByCity`) still goes through PostgREST as the E2E user: it is independent of the UI under test, so it stays even though the app now has delete routes.

## 7. What We Deliberately Don't Test

- **UI appearance and styling** — visual state is already guarded by
  `lint:ui` and `/dev/kitchen-sink`. Re-evaluate if the design-token
  contract is dropped. (Source: Phase 2 interview Q5.)
- **shadcn/ui components in `src/components/ui`** — third-party library
  code; the library is its own test. Re-evaluate if components are
  heavily customized. (Source: Phase 2 interview Q5.)

## 8. Freshness Ledger

- Strategy (§1–§5) last reviewed: 2026-11-26 (Phase 4 shipped: row 4 and §4/§5/§6 updated)
- Stack versions last verified: 2026-11-18
- AI-native tool references last verified: 2026-11-18 (none used)

Refresh (`/10x-test-plan --refresh`) when:

- a new top-3 risk surfaces from the roadmap or archive,
- a recommended tool's `checked:` date is older than three months,
- the project's tech stack changes (new framework, new test runner),
- §7 negative-space no longer matches what the team believes.
