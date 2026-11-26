# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — start dev server (Cloudflare workerd runtime)
- `npm run build` — production build (SSR via `@astrojs/cloudflare`)
- `npm run preview` — preview production build
- `npm run lint` / `npm run lint:fix` — ESLint (type-checked rules)
- `npm run format` — Prettier (includes prettier-plugin-astro + prettier-plugin-tailwindcss)
- `npm test` — Vitest suite in `tests/` (plain Node; `astro:env/server` mocked, global `fetch` stubbed at the Gemini edge). Test files go in `tests/`, never `src/pages/`; see `context/foundation/test-plan.md` §6.
- `npm run smoke` — dependency-free auth-flow smoke test (`scripts/smoke.mjs`) against a running server, `BASE_URL` env (default `http://localhost:4321`). Run after dependency upgrades; CI runs it against the production preview with a local Supabase.

Pre-commit hooks: husky + lint-staged runs `eslint --fix` on `*.{ts,tsx,astro}` and `prettier --write` on `*.{json,css,md}`, plus the UI literal scan (`lint:ui`) on the `/trips` and `/trips/new` view files (`src/pages/trips/*.astro`), the auth screens and the kitchen sink (`src/pages/dev/*.astro`).

`npm test` runs the application tests; `smoke` remains the sanity check of the auth flow.

## Architecture

**Astro 7 SSR app** with React 19 islands, Tailwind 4, Supabase auth, and shadcn/ui components. Deployed to Cloudflare Workers.

### Rendering mode

Full server-side rendering (`output: "server"` in `astro.config.mjs`). All pages are server-rendered by default. API routes must export `const prerender = false`.

### Auth flow

- `src/lib/supabase.ts` — creates a Supabase SSR client using `@supabase/ssr` with cookie-based sessions. Uses `astro:env/server` for `SUPABASE_URL` and `SUPABASE_KEY` (server-only secrets declared in `astro.config.mjs` `env.schema`).
- `src/middleware.ts` — runs on every request, resolves the current user, attaches to `context.locals.user`. Redirects unauthenticated users away from routes listed in `PROTECTED_ROUTES`.
- API endpoints: `src/pages/api/auth/{signin,signup,signout}.ts`
- Auth pages: `src/pages/auth/{signin,signup,confirm-email}.astro`
- Auth layout: signed-out pages render in `src/layouts/AuthLayout.astro` (card: `src/components/auth/AuthCard.astro`)
- Protected page examples: `src/pages/trips/index.astro` (list), `src/pages/trips/new.astro` (generator)

### Key conventions

- **Path alias**: `@/*` maps to `./src/*` (tsconfig paths).
- **Astro components** for static content/layout; **React components** only when interactivity is needed.
- **Tailwind class merging**: use the `cn()` helper from `@/lib/utils` (clsx + tailwind-merge) for conditional/merged class names. Do not concatenate class strings manually.
- **shadcn/ui**: components live in `src/components/ui/`, "new-york" style variant. Install new ones with `npx shadcn@latest add [name]`.
- **API routes**: use uppercase `GET`, `POST` exports; validate input with zod.
- **Supabase migrations**: `supabase/migrations/` using naming format `YYYYMMDDHHmmss_short_description.sql`. Always enable RLS on new tables with granular per-operation, per-role policies.
- **React**: no Next.js directives (`"use client"` etc.). Extract hooks to `src/components/hooks/`.
- **Services/helpers** go in `src/lib/` (or `src/lib/services/` for extracted business logic).
- **Shared types** (entities, DTOs) go in `src/types.ts`.

### Environment

- Node.js v22.14.0 (see `.nvmrc`)
- Env vars: `SUPABASE_URL`, `SUPABASE_KEY`, `GEMINI_API_KEY` (optional at build time; trip generation fails without it) (copy `.env.example` to `.env` for Node, or `.dev.vars` for Cloudflare local dev)
- Local Supabase: `npx supabase start` (requires Docker)
- Cloudflare local dev: secrets go in `.dev.vars` (gitignored)
- Deploy: `npx wrangler deploy` (requires Cloudflare account + `wrangler` auth)

## CI

GitHub Actions workflow (`.github/workflows/ci.yml`) runs lint, tests + build on every push and PR to main. Requires `SUPABASE_URL` and `SUPABASE_KEY` repository secrets for the build step. The `e2e` job runs the Playwright suite (`tests/e2e/`) against a production-like build and a local Supabase with Gemini mocked; it needs no secrets and gates `deploy` together with `ci` and `smoke`. Run it locally with `npx playwright test` (setup: `context/foundation/test-stack.md`).

## UI

- Tokeny: src/styles/global.css (:root, .dark, @theme inline). Nowy kolor = nowy token, nigdy literał.
- Komponenty: src/components/ui. Zanim napiszesz nowy, sprawdź ten katalog; brakujący dodaj z rejestru shadcn.
- Wartości tokenów (`:root` w `global.css`) i ich uzasadnienie: `context/archive/2026-09-28-app-layout-redesign/theme-values.md`. Zmiana wartości = aktualizacja tej tabeli (z kontrastem AA).
- Nowy komponent shadcn: `npx shadcn@latest add <name>`, nigdy `shadcn init` (nadpisałby tokeny i `components.json`).
- W widokach zakaz literałów: hex/`rgb()`/`hsl()`/`oklch()`, klas palety Tailwind (`text-purple-300`, `bg-white`…) i wartości arbitralnych (`p-[12px]`, `ring-[3px]`). Tylko klasy tokenów (`bg-card`, `text-muted-foreground`, `ring-ring`) i warianty komponentów.
- Strony dla zalogowanych renderuj w `src/layouts/AppLayout.astro` (nagłówek z nawigacją i wylogowaniem), strony dla niezalogowanych (`/auth/*`) w `src/layouts/AuthLayout.astro`.
- Bramka wizualna: `/dev/kitchen-sink` (tylko `npm run dev`, w produkcji 404) pokazuje stany widoków `/trips` i `/trips/new` oraz ekranów auth (formularze logowania i rejestracji, potwierdzenie e-maila, Banner). Nowy stan lub komponent widoku = nowa sekcja tam.
- `npm run lint:ui` (`scripts/check-ui-literals.mjs`) skanuje widoki pod kątem literałów; pre-commit uruchamia go na zmienionych plikach `src/pages/trips/*.astro`, `AppLayout`, `AppHeader`, `src/components/trips/*.tsx` oraz ekranów auth (`src/pages/index.ts`, `src/pages/auth/*.astro`, `AuthLayout`, `Layout`, `Banner`, `ConfigBanner`, `src/components/auth/*`), a także kitchen sink (`src/pages/dev/*.astro`).

<!-- BEGIN @przeprogramowani/10x-cli -->

## Zestaw narzędzi AI 10xDevs — Moduł 3, Lekcja 4 (testy E2E)

**W przypadku testów E2E używaj dwóch umiejętności M3L4 w tej kolejności:**

1. **`/10x-e2e-setup`** — jednorazowa konfiguracja: konfiguracja Playwright (`webServer`,
   projekt uwierzytelniania `setup`, `storageState`), zielony test seed oraz `context/foundation/test-stack.md`.
2. **`/10x-e2e`** — pętla dla każdego ryzyka: ryzyko → eksploracja uruchomionej aplikacji za pomocą
   `playwright-cli` → generowanie → przegląd względem pięciu antywzorców → ponowne zapytanie po nazwie → weryfikacja poprzez celowe wprowadzenie błędu.

Katalogi `references/` umiejętności zawierają pełne reguły, antywzorce, wzorzec seed oraz
szablon promptu.

Kilka twardych zasad obowiązujących jeszcze przed wywołaniem umiejętności:

- **Lokatory:** najpierw `getByRole` / `getByLabel` / `getByText`; `getByTestId`
  tylko wtedy, gdy atrybuty dostępności są niejednoznaczne. Nigdy selektory CSS, XPath
  ani struktura DOM.
- **Nigdy `page.waitForTimeout()`.** Czekaj na stan: `toBeVisible()`,
  `waitForURL()`, `waitForResponse()`.
- **Niezależność testów + czyszczenie.** Każdy test uruchamia się samodzielnie — własna konfiguracja,
  akcja, asercja i czyszczenie; unikalne identyfikatory (sufiks timestamp), aby równoległe uruchomienia
  i ponowne uruchomienia nie kolidowały.

Dwie granice, które należy jasno rozróżniać:

- **DOM (snapshot) jest domyślny.** Vision (`--caps=vision`) stanowi uzupełnienie dla
  ryzyk wyłącznie wizualnych (układ, z-index, animacja); do regresji pikselowych preferuj
  deterministyczne narzędzia (`toHaveScreenshot`, Argos, Lost Pixel). Wybór/koszt modelu VLM
  to temat debugowania (Lekcja 5), a nie testowania.
- **Czerwony test jest sygnałem, a nie obowiązkiem.** Zmieniony selektor → zaktualizuj
  lokator w sprawdzonym diffie. Zmienione zachowanie biznesowe → test wykrył
  błąd; nigdy nie edytuj asercji, aby je dopasować. Naprawianie nieudanych testów to Lekcja 5.

<!-- END @przeprogramowani/10x-cli -->
