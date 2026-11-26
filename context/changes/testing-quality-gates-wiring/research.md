---
date: 2026-11-26T15:35:00+01:00
researcher: kismail
git_commit: 26a28a5e7788fab7c1c2983d095e20d50603c52e
branch: main
repository: tripplanner
topic: "Quality-gates wiring: what is already gated, what is missing for risk #6 (secrets in bundle/error bodies) and for 'tests cannot silently stop running' (#1-#5)"
tags: [research, codebase, ci, husky, lint-staged, vitest, bundle-scan, secrets, cloudflare]
status: complete
last_updated: 2026-11-26
last_updated_by: kismail
---

# Research: Quality-gates wiring (test-plan Phase 4)

**Date**: 2026-11-26T15:35:00+01:00
**Researcher**: kismail
**Git Commit**: 26a28a5e7788fab7c1c2983d095e20d50603c52e (working tree has unrelated uncommitted `.claude/skills/*` changes)
**Branch**: main
**Repository**: tripplanner

## Research Question

Phase 4 of `context/foundation/test-plan.md` §3: "tests in CI and pre-commit, secret check on the bundle". Risk #6: the built bundle and error responses contain no secrets; hardening of #1–#5: existing tests run as a floor so they cannot silently stop running. What is already wired, what is missing, and what must the plan decide?

Scope: this research was done locally in the main context (single area: CI workflow, hooks, build output, secret-handling code). No sub-agents; no CI run, no `supabase start`. Local checks run: `npx vitest run` (2 files, 57 tests passed) and inspection of an existing local `dist/` built 2026-11-26 15:23.

## Summary

1. **CI already runs the suites.** On the inspected `.github/workflows/ci.yml`: job `ci` runs lint, `lint:ui`, `npm test`, `astro check`, `build`; job `smoke` runs `supabase start`, `npm run test:db`, build, preview and `npm run smoke`; `deploy` has `needs: [ci, smoke]` (`ci.yml:14-24, 27-66, 68-71`). So the "tests in CI" half of the Phase 4 goal is **already true** for `npm test` and `npm run test:db`; test-plan §5 lists both as wired.
2. **Pre-commit does not run tests.** `.husky/pre-commit` is the single line `npx lint-staged` (checked). `lint-staged` (in `package.json`) runs `eslint --fix` on `*.{ts,tsx,astro}`, `prettier --write` on `*.{json,css,md}`, and `check-ui-literals.mjs` on a view-file glob. No Vitest hook. §5 marks this "recommended after §3 Phase 4" (not required).
3. **There is no bundle secret scan anywhere** (searched `.github/`, `scripts/`, `package.json` for scan/secret/bundle logic: none). This is the required gate of Phase 4.
4. **Concrete leak surface found on the local build.** The Cloudflare adapter copies `.dev.vars` into the build output: `dist/server/.dev.vars` contains `GEMINI_API_KEY` and the Supabase keys (and local `SCREENSHOT_*` credentials) in plain text. `dist/` is gitignored (`.gitignore:6`, `git check-ignore` confirms for that file). `dist/server/wrangler.json` has `no_bundle: true` and `rules` for `**/*.js`/`**/*.mjs` only, so `.dev.vars` is not a module; whether `wrangler deploy` uploads it was **not verified** (see Open Questions). A byte scan of the real key values found the Gemini value in exactly 1 file under `dist/` (`dist/server/.dev.vars`), 0 files under `dist/client`, and the local `SUPABASE_URL`/`SUPABASE_KEY` values in 0 files under `dist/`.
5. **A CI scan needs a canary, not a real secret.** The CI builds never have a Gemini key: `ci` build gets only `SUPABASE_URL`/`SUPABASE_KEY` secrets; `smoke` builds from a `.env` containing only local Supabase `API_URL`/`ANON_KEY` (`ci.yml:20-24, 54-58`). A scan for "the Gemini key" would therefore pass vacuously. To mean anything the job must inject a known sentinel (e.g. `GEMINI_API_KEY=<random canary>`) before `npm run build` and assert the canary is absent from client assets and from server modules, plus a positive control proving the scanner can find a planted value.
6. **Error bodies in the inspected API routes carry no secret material.** `POST /api/trips/generate` returns only the literal codes `unauthorized`, `invalid_json`, `invalid_input`, `generation_failed`, `unexpected_error` (`src/pages/api/trips/generate.ts:15-56`). The internal `ItineraryGenerationError` messages (e.g. "Gemini API returned HTTP …") are not forwarded to the client (same file `:46-51`). No `console.*` call exists in `src/` (grep over `*.ts|*.astro|*.tsx`: no matches). The sign-in/sign-up routes redirect with `?error=<Supabase error.message>` (`src/pages/api/auth/signin.ts:23-25`): upstream auth text reflected in a URL, not a configured secret. Whether any error path can ever carry a key was not exhaustively fuzzed.

## Detailed Findings

### CI workflow (what is gated today)

- `ci` job: `npm ci`, `npx astro sync`, `npm run lint`, `npm run lint:ui`, `npm test`, `npx astro check`, `npm run build` with `SUPABASE_URL`/`SUPABASE_KEY` secrets (`.github/workflows/ci.yml:14-24`).
- `smoke` job (timeout 15 min): pinned Supabase CLI 2.117.0, `supabase start -x …`, writes `supabase.env`, `npm run test:db`, writes `.env` + `.dev.vars` from local Supabase values, `npm run build`, `npm run preview` in background, `npm run smoke` against `http://localhost:4321` (`ci.yml:27-66`). The smoke build is therefore the closest thing to a production-shaped bundle in CI and is the natural place to scan.
- `deploy` runs only on push to main and `needs: [ci, smoke]`; it does its own `npm run build` with repo secrets (`ci.yml:68-76`). The deployed artifact is a *third* build, not the one that was scanned/tested. Whether branch protection makes `ci`/`smoke` required checks on PRs is **unknown** (no `gh`/API access in this session).

### "Tests cannot silently stop running" (hardening #1–#5)

- Vitest default config excludes `tests/db/**` from `npm test`; `vitest.db.config.ts` includes only `tests/db/**` (`vitest.config.ts`, `vitest.db.config.ts`). `scripts/run-db-tests.mjs` has "deliberately no skip path" and fails if Supabase is down (`scripts/run-db-tests.mjs:2-3, 19-29`).
- Search of `tests/` and both vitest configs for `.skip`, `.only`, `.todo`, `skipIf`, `passWithNoTests`, `allowOnly`: no matches (this path only). So today nothing is skipped; nothing *prevents* a future `.skip`/`.only` or a deleted file from going green, and there is no coverage/test-count floor (Phase 1 plan explicitly deferred coverage thresholds to Phase 4: `context/archive/2026-11-18-testing-gemini-boundary/plan.md:35`).
- Local run: `npx vitest run` → 2 test files, 57 tests passed (the 4 `tests/db/*` files are not part of this count).
- `.github/` contains one workflow; the DB suite runs only inside the `smoke` job, after `supabase start`.

### Pre-commit

- `.husky/pre-commit`: `npx lint-staged` only. `lint-staged` config in `package.json` has three entries (see Summary 2). A test hook would be `vitest related --run` (or `vitest run`) added to the `*.{ts,tsx,astro}` entry; `npm test` took ~0.6 s of test time locally (57 tests), so the full suite is affordable in pre-commit. `test:db` needs Docker and `supabase start`, so it is unsuitable for a hook (consistent with §4 and the Phase 2 research note that only `smoke` has Supabase).

### Bundle / build output (risk #6)

- Secrets are declared in `astro.config.mjs` `env.schema` as `context: "server", access: "secret", optional: true` for `SUPABASE_URL`, `SUPABASE_KEY`, `GEMINI_API_KEY`. They are consumed via `astro:env/server` in `src/lib/supabase.ts:3`, `src/lib/config-status.ts:1`, `src/lib/services/gemini.ts:2` (the key is sent in the `x-goog-api-key` header, `gemini.ts:108`).
- Build layout: `dist/client` (static assets: `_astro/*.js|css`, `favicon.png`, `template.png`, `_headers`) and `dist/server` (`entry.mjs`, `chunks/*.mjs` (37 files), `virtual_astro_middleware.mjs`, `wrangler.json`, `.dev.vars`). No `*.map` files found in `dist` (checked with `find dist -name "*.map"`).
- Real-value scan of the local build (values from the local `.env`/`.dev.vars`, not printed): Gemini key in 1 file (`dist/server/.dev.vars`), none in `dist/client`; Supabase URL/key in 0 files of `dist/`. `grep -rlE "SUPABASE_KEY|sb_secret|service_role" dist/client` → no matches. Server chunks reference the **name** `GEMINI_API_KEY` / header name (`generate_*.mjs`, `server_*.mjs`), i.e. they read the value at runtime, not inline it, on this build. The Supabase anon key being absent from the client bundle is expected here; note it is a public-by-design key in Supabase's model, so "no Supabase key in the bundle" is a stricter-than-necessary but cheap rule; the **service-role key** must never appear (it exists only in tests, via `SUPABASE_SERVICE_ROLE_KEY` in `scripts/run-db-tests.mjs`).
- Side finding (not a secret): production builds still ship client chunks for the dev-only kitchen sink (`dist/client/_astro/KitchenSink.*.js`, `AuthKitchenSink.*.js`); only the `/dev/*` page route is 404'd by middleware (`src/middleware.ts:10-13`; test-plan §6.6 Phase 3). Out of scope for #6 unless the plan decides otherwise.

### Observability / logs (risk #6 "logs")

- `wrangler.jsonc` has `observability.enabled: true`, so Workers logs are retained by Cloudflare. `src/` contains no `console.*` calls (grep), so the app itself writes no logs on the inspected code; framework/adapter logging was not inspected. A CI check for "no secret in logs" would have to be a source-level rule (e.g. lint `no-console`) rather than a runtime log scan. Whether `no-console` is already enforced in `eslint.config.js` was not checked.

## Code References

- `.github/workflows/ci.yml:14-24` - `ci` job (lint, lint:ui, test, astro check, build)
- `.github/workflows/ci.yml:27-66` - `smoke` job (test:db, build, preview, smoke)
- `.github/workflows/ci.yml:54-58` - smoke `.env`/`.dev.vars` written from local Supabase only (no Gemini key)
- `.github/workflows/ci.yml:68-76` - `deploy` needs `[ci, smoke]`, rebuilds
- `.husky/pre-commit` - `npx lint-staged`
- `package.json` (`lint-staged`, `scripts`) - eslint/prettier/lint:ui hooks; `test`, `test:db`, `smoke`
- `vitest.config.ts` / `vitest.db.config.ts` - split of unit vs DB suites
- `scripts/run-db-tests.mjs:2-3,19-29` - no skip path, loud failure
- `astro.config.mjs` (`env.schema`) - three secrets, server/secret/optional
- `src/lib/services/gemini.ts:82-83,108` - key presence check and header use
- `src/pages/api/trips/generate.ts:15-56` - fixed-code error bodies
- `src/pages/api/auth/signin.ts:23-25` - upstream error message reflected in redirect URL
- `src/middleware.ts:10-13` - `/dev/` 404 in non-DEV
- `dist/server/.dev.vars` (local build output, gitignored) - plaintext secrets copied by the adapter
- `dist/server/wrangler.json` - `no_bundle: true`, rules for js/mjs only

## Architecture Insights

- Gates are already split by dependency: no-Docker checks in `ci`, Docker/Supabase checks in `smoke`. Phase 4 additions should keep that split: a bundle scan belongs after a build (both jobs build; `smoke`'s build is the one that has a `.dev.vars` file, the exact leak vector found).
- The scan must treat server and client differently: client assets (`dist/client`) must contain none of the three secret names' *values*; server modules may contain the *names* (they read env) but not values; `.dev.vars` in `dist/server` is the one expected hit and should either be deleted before deploy / excluded in the scan with a stated reason, or fail the scan.
- A scan that passes vacuously (no real secret in CI env) is the oracle problem of §2 #6 ("Manual 'I looked, there's nothing'"). The canary + positive control addresses it.

## Historical Context (from prior changes)

- `context/archive/2026-11-18-testing-gemini-boundary/plan.md:35` - "No pre-commit test hook and no coverage thresholds (rollout Phase 4)" — supported: confirmed by `.husky/pre-commit` and `vitest.config.ts` (no `coverage`).
- `context/archive/2026-11-26-testing-plan-persistence/plan.md:39` and `plan-brief.md:34` - "No pre-commit hook for DB tests and no standalone CI job (rollout Phase 4)" — partial: `test:db` was in fact wired into the `smoke` job (test-plan §5 row), only a *standalone* job and a hook remain absent.
- `context/archive/2026-11-26-testing-plan-persistence/research.md:61` - `ci` job has no Supabase, so DB tests cannot live in `npm test` — supported by `ci.yml:14-24` (no Supabase step in `ci`).
- `context/archive/2026-11-26-testing-data-isolation-auth-abuse/plan.md:35` - bundle secret scan and pre-commit deferred to Phase 4 — supported (no scan exists).

## Related Research

- `context/archive/2026-11-26-testing-plan-persistence/research.md`
- `context/archive/2026-11-26-testing-data-isolation-auth-abuse/` (research/plan)
- `context/archive/2026-11-18-testing-gemini-boundary/`

## Open Questions

1. **Does `wrangler deploy` upload `dist/server/.dev.vars`?** Not verified (needs a `wrangler deploy --dry-run --outdir` check). Even if it does not, a CI check that `.dev.vars` is not in the deployed artifact is cheap. Decision for the plan: delete it post-build, or assert absence.
2. **Pre-commit scope:** `vitest related --run` on staged files vs full `npm test` (0.6 s of test time locally, plus Vitest startup). Product/dev-ergonomics choice; also whether to run it on every commit or only when `src/` or `tests/` files change.
3. **Floor mechanisms for "cannot silently stop running":** options not yet chosen — (a) ESLint rule forbidding `.only`/`.skip` in `tests/`, (b) minimum test-count/file-count assertion in CI, (c) coverage thresholds (Phase 1 deferred), (d) merging `ci`/`smoke` as required branch checks. (d) is a GitHub setting, unverifiable here.
4. **Scan target for #6 beyond values:** also scan for patterns (e.g. `AIza…` Google key shape, JWT `service_role` claim) in addition to the canary? Tradeoff: false positives vs coverage of keys not present in CI env.
5. **Which build to scan:** `smoke` build (has `.dev.vars`, runs before deploy) vs the `deploy` job's own build (the shipped artifact). Scanning only `smoke`'s build does not cover the deploy build.
6. **Error-body leakage test (second half of #6):** an HTTP-level probe could force upstream failure with a canary key and assert the canary is absent from the response body. Whether to do it at route level in Vitest (cheap, stubbed Gemini, `tests/api/trips-generate.test.ts` pattern) or only the bundle scan is a plan decision; the Vitest route-level option was not prototyped.
7. `no-console` enforcement in `eslint.config.js` and framework-level logging of errors were not inspected (log leakage half of #6).
