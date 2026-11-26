# Testing Quality-Gates Wiring — Plan Brief

> Full plan: `context/changes/testing-quality-gates-wiring/plan.md`
> Research: `context/changes/testing-quality-gates-wiring/research.md`

## What & Why

Rollout Phase 4 of the test plan: lock the floor under the existing tests and close risk #6 (secrets leaking into the bundle or error bodies). The suites already run in CI; what is missing is protection against them silently stopping, any secret scan, and tests in pre-commit.

## Starting Point

CI job `ci` runs `npm test`, job `smoke` runs `npm run test:db` and the auth/route smoke, and `deploy` needs both. Pre-commit runs only lint-staged (eslint, prettier, `lint:ui`). No bundle scan exists, and the Cloudflare adapter copies `.dev.vars` (plaintext secrets) into `dist/server/`.

## Desired End State

A skipped/deleted/emptied test suite, a `console.*` in `src/`, a leaked Gemini key in an error body, or a secret in the built bundle each fail a gate. Commits touching code run the related unit tests locally. `test-plan.md` documents all of it.

## Key Decisions Made

| Decision          | Choice                                                         | Why (1 sentence)                                                              | Source   |
| ----------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------- |
| Scan target       | `smoke` build with a random canary `GEMINI_API_KEY`            | CI has no real key, so only a known canary makes the scan non-vacuous.        | Plan     |
| Scan oracle       | Self-test positive control built into the scanner              | A green scan must be proven able to fail.                                     | Research |
| `.dev.vars`       | Excepted in `smoke` scan; `deploy` fails if present in `dist/` | `preview` needs it, but the shipped artifact must not contain it.             | Plan     |
| Deploy build      | Absence check only, no canary scan                             | Fresh checkout has no root `.dev.vars`; a second scan adds little.            | Plan     |
| Pre-commit        | `vitest related --run` on staged files                         | Fast and scales; CI stays the real floor.                                     | Plan     |
| Floor mechanism   | ESLint ban on skip/only/todo + committed count floor           | Catches skips, deleted files and zero-test runs; coverage % rejected.         | Plan     |
| `no-console`      | Raised to `error` in `src/`                                    | Only source-level way to keep secrets out of Workers logs.                    | Research |
| Error-body test   | Vitest route test with canary key, four failure modes          | Cheap, reuses existing Gemini stub; auth routes out of scope.                 | Plan     |

## Scope

**In scope:** lint rules, floor script and JSON, canary error-body test, scan script, CI wiring in `smoke` and `deploy`, lint-staged hook, test-plan updates.

**Out of scope:** coverage thresholds, key-shape pattern scan, auth-route leak tests, branch protection settings, kitchen-sink chunks in prod bundle, `test:db` in pre-commit.

## Architecture / Approach

Cheapest signal first: lint plus a small Node script, then a Vitest test, then a standalone scan script (with `--self-test`) that CI merely invokes, then the local hook and docs. All gates are plain Node/ESLint/Vitest, no new dependencies.

## Phases at a Glance

| Phase                    | What it delivers                                            | Key risk                                                      |
| ------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------- |
| 1. Test floor            | Lint ban, `no-console` error, count-floor script in CI      | Floor numbers must be maintained by hand                      |
| 2. Error-body leak test  | Canary key never appears in any error response              | Test must embed canary in the upstream error to mean anything |
| 3. Bundle scan in CI     | `scan-bundle.mjs` + `smoke` canary + `deploy` `.dev.vars` check | CI-only behavior; verify local first, then on the PR       |
| 4. Pre-commit + docs     | `vitest related` hook; test-plan updated                    | `related` misses indirect/mocked dependencies                 |

**Prerequisites:** Docker + `npx supabase start` for the DB floor check; working tree changes under `.claude/` are unrelated.
**Estimated effort:** ~2–3 sessions across 4 phases.

## Open Risks & Assumptions

- Assumes secrets are not inlined by Astro at build time (true on the inspected build); the scan would reveal otherwise.
- Whether `wrangler deploy` uploads `.dev.vars` stays unverified; the deploy assertion makes it moot.
- `ci`/`smoke` being required branch checks is a GitHub setting that cannot be verified here.

## Success Criteria (Summary)

- Each introduced mutation (skip, `console`, deleted test file, leaked upstream message, planted canary) is caught by its gate.
- `smoke` scan and floor steps are green on the PR and never print the canary.
- A normal commit with code changes runs related tests in a few seconds.
