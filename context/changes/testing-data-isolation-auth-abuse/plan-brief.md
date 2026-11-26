# Data isolation, auth and abuse tests — Plan Brief

> Full plan: `context/changes/testing-data-isolation-auth-abuse/plan.md`
> Research: `context/changes/testing-data-isolation-auth-abuse/research.md`

## What & Why

Add tests proving test-plan Phase 3 risks: #3 account B cannot read, change or delete account A's plans; #4 protected routes deny anonymous users while a valid session works; #5 `city` input is validated server-side and the (missing) Gemini call limit is documented. The project has no safety net on these today; nothing has been observed at runtime.

## Starting Point

Isolation rests on Postgres RLS plus cookie session; protection is a hand-maintained allow-list in `src/middleware.ts`; `/generate` validates `city` (trim, 1..100) but no call limit exists. Phase 1/2 left Vitest, a local-Supabase DB harness and a smoke script to build on.

## Desired End State

`npm run test:db` fails if an RLS policy is dropped; `npm test` pins the `city` contract and the "no limit" gap; `npm run smoke` asserts anonymous denial and signed-in access including odd path variants. `test-plan.md` shows Phase 3 complete.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Rate limit | Pin "no limit" as KNOWN GAP test; limiter out of scope | A limiter is a product/infra change queued separately | Research (user) |
| Encoded-path bypass | If a smoke probe shows a bypass, fix middleware in this change | Risk #4 should end truly protected | Plan (user) |
| `city` strictness | Pin current rules; odd chars pinned as accepted-today | Avoids a product call on allowed characters | Plan (user) |
| Test layout | Existing runners: `tests/db`, `tests/api`, `scripts/smoke.mjs` | Each risk on its cheapest layer; CI already runs all three | Plan (user) |
| RLS test client | User B's own Supabase client, not the GET route | The route's `.eq("user_id")` would mask a missing policy | Research |
| Oracle | Service-role reads and Gemini fetch counts | Independent of the code under test | Research |

## Scope

**In scope:** two-account + anon RLS tests; `city`/body validation tests; KNOWN GAP test; smoke probes; conditional minimal middleware fix; test-plan docs.

**Out of scope:** rate limiter; tightening `city`; middleware unit test; new migrations/policies; WAF or body-size checks; bundle secret scan and pre-commit (Phase 4).

## Architecture / Approach

Each test sits on the cheapest layer that can see the failure: RLS against local Supabase, route validation in plain Node with stubbed Gemini, route protection against the built server. Expected values are literals from the contract; probes do not import `PROTECTED_ROUTES`. Helpers get small additive extensions (anon client, GET caller, request-body capture).

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. RLS isolation | Two-account + anon tests in `tests/db` | Foreign-insert error shape unobserved; may differ from reasoning |
| 2. City + limit gap | Boundary/type tests and KNOWN GAP in `tests/api` | Accepted-today tests may be read as endorsement |
| 3. Route protection | Extra smoke steps; conditional middleware fix | A real bypass would add a production edit |
| 4. Docs | `test-plan.md` updated | Low |

**Prerequisites:** Docker and `npx supabase start` for Phase 1 and 3; Phase 1/2 harness already in repo.
**Estimated effort:** ~3-4 sessions across 4 phases.

## Open Risks & Assumptions

- Foreign-insert may return 42501 or an empty result; tests assert what PostgREST really returns.
- Path variants may or may not bypass the middleware; unknown until smoke runs.
- Outside-repo controls (Cloudflare rate/WAF rules) were not inspected, so the KNOWN GAP is about the repo only.

## Success Criteria (Summary)

- Dropping a `trips` RLS policy locally makes a new DB test fail.
- Anonymous and variant-path requests never reach protected content in smoke; signed-in requests succeed.
- The `city` contract and the missing call limit are written down as tests, not assumptions.
