# Testing Quality-Gates Wiring Implementation Plan

## Overview

Rollout Phase 4 of `context/foundation/test-plan.md`: lock the floor under the tests that already exist and close risk #6. Four phases: (1) a floor so existing tests cannot silently stop running, (2) a route-level test that error bodies never echo the Gemini key, (3) a CI bundle secret scan driven by a canary key, (4) `vitest related` in pre-commit plus test-plan documentation.

## Current State Analysis

- CI already runs `npm test` (job `ci`) and `npm run test:db` (job `smoke`); `deploy` needs both (`.github/workflows/ci.yml:14-24, 27-66, 68-71`). "Tests in CI" is already true.
- `.husky/pre-commit` is `npx lint-staged` only; lint-staged has eslint, prettier and `lint:ui` entries, no tests (`package.json` `lint-staged`).
- No bundle secret scan exists anywhere. CI builds have no Gemini key (`ci.yml:20-24, 54-58`), so a scan for "the real key" would pass vacuously.
- The Cloudflare adapter copies root `.dev.vars` into `dist/server/.dev.vars` in plaintext; `dist/` is gitignored. Whether `wrangler deploy` uploads it is unverified. Server chunks reference secret names, not values (research).
- Error bodies of `POST /api/trips/generate` are fixed codes (`src/pages/api/trips/generate.ts:15-56`); `src/` has no `console.*`, but `no-console` is only `"warn"` (`eslint.config.js`), and `eslint .` does not fail on warnings.
- Nothing is skipped today (no `.skip`/`.only`/`.todo` in `tests/`), but nothing prevents it, and no test-count floor exists. Vitest: 2 unit files / 57 tests; 4 files in `tests/db/`.
- `scripts/run-db-tests.mjs` forwards extra argv to Vitest, so reporter flags can be passed through `npm run test:db -- ...`.

## Desired End State

- A `.only`/`.skip`/`.todo` in `tests/`, a deleted test file or a suite that runs fewer tests than the committed floor fails CI (`ci` for unit, `smoke` for DB).
- `src/` cannot gain a `console.*` call without failing lint.
- A test proves that no Gemini failure mode puts the key or upstream error text into a response body.
- The `smoke` job builds with a random canary `GEMINI_API_KEY`, and a scan fails if the canary (or `service_role` material) is in `dist/client` or in server modules; a positive control proves the scanner can find a planted value. The `deploy` job fails if a `.dev.vars` file is in `dist/`.
- Every commit that touches `*.{ts,tsx,astro}` runs `vitest related --run` on the staged files.
- `test-plan.md` §3/§5/§6/§8 reflect the shipped state.

### Key Discoveries:

- Two builds matter: `smoke`'s build has `.dev.vars` (the leak vector) and is production-shaped; `deploy`'s build is clean (fresh checkout has no root `.dev.vars`), so it only needs an absence assertion.
- `preview` needs `dist/server/.dev.vars`, so it cannot be deleted before smoke; the scan excludes exactly that one file with a stated reason.
- Secrets are `access: "secret", context: "server"` in `astro.config.mjs` `env.schema`; they are read at runtime, so a canary in `.env` must not be inlined into any bundle file.
- `tests/api/trips-generate.test.ts:12-31` (`loadRoute`) already supports an `apiKey` option and a Gemini fetch stub; reuse it for the canary test.
- Expected values in tests are literals from the contract, never imported from production code (test-plan §6.1).

## What We're NOT Doing

- No coverage thresholds (deliberately dropped: invites percentage gaming; a count floor is the chosen mechanism).
- No scan of the `deploy` job's own build for the canary (it only asserts no `.dev.vars`); no pattern/key-shape scan (`AIza...`) — canary only.
- No error-body tests for auth routes (they reflect non-secret upstream Supabase text).
- No `test:db` in pre-commit (needs Docker); no pre-commit run of the floor script.
- No change to GitHub branch protection (unverifiable from here); no removal of dev-only kitchen-sink chunks from the production bundle (separate concern).
- No change to application behavior in `src/`.

## Implementation Approach

Cheapest signal first: lint and a Node script (Phase 1), a Vitest route test (Phase 2), then the CI-touching scan (Phase 3), then local ergonomics and docs (Phase 4). The scan is a standalone Node script with a `--self-test` positive control so it is testable locally without CI; the workflow only wires it. Floor numbers are read from a committed JSON file; the implementer fills in the real counts from an actual run.

## Phase 1: Test floor

### Overview

Make it impossible for existing tests to silently stop running or be skipped.

### Changes Required:

#### 1. ESLint ban on skipped/focused tests and `no-console` as error

**File**: `eslint.config.js`

**Intent**: Forbid `.only`, `.skip`, `.todo` (and `skipIf`/`runIf`) on `it`/`test`/`describe`, plus `xit`/`xdescribe`/`fit`/`fdescribe`, in `tests/**`; and raise `no-console` from `warn` to `error` for `src/**` so an added `console.*` (possible log leak) fails lint.

**Contract**: A new config block scoped to `tests/**/*.ts` using core `no-restricted-syntax` selectors (no new dependency). The existing `scripts/**/*.mjs` override keeps `no-console: off`. Verify the new block does not break type-checked linting of `tests/`.

#### 2. Test-count floor script

**File**: `scripts/check-test-floor.mjs` (new)

**Intent**: Read a Vitest JSON report and fail when the number of test files or passed tests is below the committed floor for that suite, so a deleted file or a run of zero tests cannot go green.

**Contract**: `node scripts/check-test-floor.mjs <unit|db> <report.json>`; exit 1 with a message naming the suite, actual and floor. Also fails on any skipped/todo/pending test in the report (defense in depth beyond lint). Floors live in `tests/floor.json` as `{ "unit": { "files": N, "tests": N }, "db": { "files": N, "tests": N } }`, set to the actual current counts at implementation time (unit is 2 files / 57 tests today; DB counts to be taken from a real `test:db` run). Raising the floor is a deliberate edit in the same commit that adds tests.

#### 3. Wire the floor into CI

**File**: `.github/workflows/ci.yml`

**Intent**: In job `ci`, run `npm test` with the JSON reporter then the floor check (unit); in job `smoke`, run `npm run test:db` with the JSON reporter then the floor check (db).

**Contract**: Keep the default reporter alongside JSON (`--reporter=default --reporter=json --outputFile=<path>`); the report path is a runner temp file, not committed. The `npm test` step must still fail the job on test failure before the floor step runs.

### Success Criteria:

#### Automated Verification:

- Lint passes on the real tree: `npm run lint`
- A temporary `it.only(...)` in a `tests/` file makes `npm run lint` fail (verified, then reverted)
- A temporary `console.log` in a `src/` file makes `npm run lint` fail (verified, then reverted)
- Unit floor check passes on a real report: `npx vitest run --reporter=json --outputFile=<tmp> && node scripts/check-test-floor.mjs unit <tmp>`
- Floor check fails when a test file is temporarily removed or `tests/floor.json` is raised above the actual count (verified, then reverted)
- Unit suite still passes: `npm test`

#### Manual Verification:

- `npm run test:db` locally with Supabase up passes, and its floor check passes with the recorded DB counts
- CI `ci` and `smoke` jobs show the floor step green on the PR

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: Error-body leak test

### Overview

Prove the second half of risk #6: error responses carry no secret material, for every Gemini failure mode.

### Changes Required:

#### 1. Canary-key route test

**File**: `tests/api/trips-generate.test.ts` (new `describe` block) — or a sibling file `tests/api/trips-generate-secrets.test.ts` if the existing file is already unwieldy (340 lines)

**Intent**: Load the route with `GEMINI_API_KEY` set to a distinctive literal canary, script Gemini failures, and assert the canary and the upstream error text are absent from the response body and headers of the user-visible reply.

**Contract**: Use the existing `loadRoute({ apiKey })`, `scriptFetch` steps and `settle()`. Failure modes: retries exhausted on 503, non-503 HTTP error whose upstream body contains the canary, malformed JSON envelope, network throw whose message contains the canary. Assert status 502 `generation_failed` and `JSON.stringify(await response.text())` does not contain the canary or the planted upstream marker text. Include a positive control: the same canary string IS present in the outgoing `x-goog-api-key` request header (proves the canary is really in play). Expected strings are literals in the test.

### Success Criteria:

#### Automated Verification:

- New tests pass: `npm test`
- Lint and typecheck pass: `npm run lint` and `npx astro check`
- Mutation check: temporarily forwarding the upstream error message into the 502 body makes the new test fail (verified, then reverted)
- Floor in `tests/floor.json` raised to the new counts and `check-test-floor.mjs unit` passes

#### Manual Verification:

- Read the test: each failure mode embeds the canary in the upstream error, not only in the key config

---

## Phase 3: Bundle secret scan in CI

### Overview

A scanner that proves, against a production-shaped build, that no secret value reaches client assets or server modules.

### Changes Required:

#### 1. Scan script with positive control

**File**: `scripts/scan-bundle.mjs` (new)

**Intent**: Walk a `dist/` directory and fail if a forbidden value or marker appears where it must not; ship its own positive control so a green result cannot be vacuous.

**Contract**: `node scripts/scan-bundle.mjs --dist dist --canary-env GEMINI_CANARY` scans every file (text and binary-safe, as bytes) in `dist/client` and `dist/server` for the canary value, and `dist/client` additionally for `SUPABASE_SERVICE_ROLE_KEY` and `service_role`. The single allowed exception is `dist/server/.dev.vars`, listed in the script with a comment: needed by `astro preview`, absent from the deployed artifact. `--self-test` creates a temp directory with a planted canary and exits 0 only if the scanner reports it. `--forbid-file .dev.vars` fails when a file with that name exists anywhere under `dist/` (used by deploy). Nonzero exit prints file path and which rule fired, never the secret value.

#### 2. Wire scan into `smoke`

**File**: `.github/workflows/ci.yml`

**Intent**: In job `smoke`, generate a random canary, add it as `GEMINI_API_KEY` to `.env` and `.dev.vars` before `npm run build`, then run the self-test and the scan right after the build (before `npm run preview`).

**Contract**: Canary is created per run (e.g. `canary_gem_<random hex>`) and exported through `$GITHUB_ENV`; it is never printed. The new step order is: configure secrets (with canary) → build → `scan-bundle.mjs --self-test` → `scan-bundle.mjs` → preview → smoke.

#### 3. Assert no `.dev.vars` in the deploy artifact

**File**: `.github/workflows/ci.yml`

**Intent**: In job `deploy`, after `npm run build` and before `wrangler-action`, fail if `dist/` contains a `.dev.vars`.

**Contract**: `node scripts/scan-bundle.mjs --dist dist --forbid-file .dev.vars` with no canary rules; runs only in the `deploy` job.

### Success Criteria:

#### Automated Verification:

- Self-test passes: `node scripts/scan-bundle.mjs --self-test`
- Locally, after `GEMINI_API_KEY=<canary>` in `.env`/`.dev.vars` and `npm run build`, the scan passes with `.dev.vars` excepted: `node scripts/scan-bundle.mjs --dist dist --canary-env GEMINI_CANARY`
- Negative check: planting the canary in a `dist/client/_astro/*.js` file makes the scan fail (verified, then rebuilt/cleaned)
- `--forbid-file .dev.vars` fails against the local `dist/` (which has `dist/server/.dev.vars`) and passes against a build made without a root `.dev.vars`
- Lint passes on the new script: `npm run lint`
- Workflow YAML parses and Prettier passes: `npx prettier --check .github/workflows/ci.yml`

#### Manual Verification:

- CI `smoke` job shows self-test and scan steps green on the PR
- The PR log never prints the canary value
- Decide (and note in test-plan §6.6) whether to also run `wrangler deploy --dry-run --outdir` to answer whether `.dev.vars` is uploaded; not required by this plan

---

## Phase 4: Pre-commit tests and documentation

### Overview

Fast local feedback and an accurate test-plan.

### Changes Required:

#### 1. Pre-commit `vitest related`

**File**: `package.json` (`lint-staged`)

**Intent**: Run only the unit tests affected by staged source/test files before each commit.

**Contract**: Append `vitest related --run` to the existing `*.{ts,tsx,astro}` entry (after `eslint --fix`); lint-staged passes the staged files as arguments. `tests/db/**` is excluded through the default Vitest config, so no Docker is needed. Verify behavior when staged files have no related tests (must not fail the commit; add `--passWithNoTests` to that command only).

#### 2. test-plan updates

**File**: `context/foundation/test-plan.md`

**Intent**: Record the shipped state.

**Contract**: §3 row 4 Status → `complete`; §5 rows "tests in pre-commit" and "bundle secret scan" → wired in §3 Phase 4, add rows for the test floor (`lint`, `check-test-floor`) and the error-body canary test; §4 lint row mentions the test-file ban; §6 new cookbook entries (adding a test now means bumping `tests/floor.json`; how the scan and its self-test work; `vitest related` limitation: indirect/mocked-module deps are not caught, CI is the real floor); §6.6 Phase 4 notes (including the unverified `wrangler deploy` `.dev.vars` question and the `ci`/`smoke` branch-protection recommendation); §8 ledger date. Also set `Last updated`.

### Success Criteria:

#### Automated Verification:

- A commit staging only a `src/lib/services/gemini.ts` edit runs the related Gemini tests (observe in hook output), then is reverted
- A commit staging a docs-only change still succeeds (no related tests)
- Prettier passes on edited markdown/JSON: `npx prettier --check context/foundation/test-plan.md package.json`
- Full unit suite still passes: `npm test`

#### Manual Verification:

- Hook latency on a normal commit is acceptable (a few seconds)
- test-plan §3, §5, §6 read correctly and match what shipped

**Implementation Note**: After completing this phase, pause for manual confirmation before archiving the change.

---

## Testing Strategy

### Unit Tests:

- Error-body canary test (Phase 2), all four Gemini failure modes, with a positive control on the outgoing header.

### Integration Tests:

- No new DB tests. The floor script guards the existing `tests/db/**` suite through the `smoke` job.

### Manual Testing Steps:

1. Introduce each mutation named in the phases (skip, console, deleted file, leaked message, planted canary), watch the matching gate fail, revert.
2. Open the PR and confirm `ci` and `smoke` are green with the new steps.

## Performance Considerations

`vitest related` adds a second or two to commits touching code. The scan reads `dist/` once (a few hundred KB of files); negligible against the build. The `smoke` job grows by seconds; its 15-minute timeout is unaffected.

## Migration Notes

None. No data or runtime behavior changes. Anyone adding or removing tests must adjust `tests/floor.json`; documented in test-plan §6.

## References

- Related research: `context/changes/testing-quality-gates-wiring/research.md`
- Test plan: `context/foundation/test-plan.md` (§2 risk #6, §3 Phase 4, §5)
- Route test pattern: `tests/api/trips-generate.test.ts:12-31`
- CI workflow: `.github/workflows/ci.yml:14-76`
- DB runner argv pass-through: `scripts/run-db-tests.mjs:35`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Test floor

#### Automated

- [x] 1.1 Lint passes on the real tree: `npm run lint` — af96955
- [x] 1.2 A temporary `it.only(...)` in a `tests/` file makes `npm run lint` fail (verified, then reverted) — af96955
- [x] 1.3 A temporary `console.log` in a `src/` file makes `npm run lint` fail (verified, then reverted) — af96955
- [x] 1.4 Unit floor check passes on a real report: `npx vitest run --reporter=json --outputFile=<tmp> && node scripts/check-test-floor.mjs unit <tmp>` — af96955
- [x] 1.5 Floor check fails when a test file is temporarily removed or `tests/floor.json` is raised above the actual count (verified, then reverted) — af96955
- [x] 1.6 Unit suite still passes: `npm test` — af96955

#### Manual

- [x] 1.7 `npm run test:db` locally with Supabase up passes, and its floor check passes with the recorded DB counts — af96955
- [x] 1.8 CI `ci` and `smoke` jobs show the floor step green on the PR — af96955

### Phase 2: Error-body leak test

#### Automated

- [x] 2.1 New tests pass: `npm test` — 34243fb
- [x] 2.2 Lint and typecheck pass: `npm run lint` and `npx astro check` — 34243fb
- [x] 2.3 Mutation check: temporarily forwarding the upstream error message into the 502 body makes the new test fail (verified, then reverted) — 34243fb
- [x] 2.4 Floor in `tests/floor.json` raised to the new counts and `check-test-floor.mjs unit` passes — 34243fb

#### Manual

- [x] 2.5 Read the test: each failure mode embeds the canary in the upstream error, not only in the key config — 34243fb

### Phase 3: Bundle secret scan in CI

#### Automated

- [x] 3.1 Self-test passes: `node scripts/scan-bundle.mjs --self-test` — c7ebc46
- [x] 3.2 Locally, after `GEMINI_API_KEY=<canary>` in `.env`/`.dev.vars` and `npm run build`, the scan passes with `.dev.vars` excepted: `node scripts/scan-bundle.mjs --dist dist --canary-env GEMINI_CANARY` — c7ebc46
- [x] 3.3 Negative check: planting the canary in a `dist/client/_astro/*.js` file makes the scan fail (verified, then rebuilt/cleaned) — c7ebc46
- [x] 3.4 `--forbid-file .dev.vars` fails against the local `dist/` (which has `dist/server/.dev.vars`) and passes against a build made without a root `.dev.vars` — c7ebc46
- [x] 3.5 Lint passes on the new script: `npm run lint` — c7ebc46
- [x] 3.6 Workflow YAML parses and Prettier passes: `npx prettier --check .github/workflows/ci.yml` — c7ebc46

#### Manual

- [x] 3.7 CI `smoke` job shows self-test and scan steps green on the PR — c7ebc46
- [x] 3.8 The PR log never prints the canary value — c7ebc46
- [x] 3.9 Decide (and note in test-plan §6.6) whether to also run `wrangler deploy --dry-run --outdir` to answer whether `.dev.vars` is uploaded; not required by this plan — c7ebc46

### Phase 4: Pre-commit tests and documentation

#### Automated

- [x] 4.1 A commit staging only a `src/lib/services/gemini.ts` edit runs the related Gemini tests (observe in hook output), then is reverted — dc01177
- [x] 4.2 A commit staging a docs-only change still succeeds (no related tests) — dc01177
- [x] 4.3 Prettier passes on edited markdown/JSON: `npx prettier --check context/foundation/test-plan.md package.json` — dc01177
- [x] 4.4 Full unit suite still passes: `npm test` — dc01177

#### Manual

- [x] 4.5 Hook latency on a normal commit is acceptable (a few seconds) — dc01177
- [x] 4.6 test-plan §3, §5, §6 read correctly and match what shipped — dc01177
