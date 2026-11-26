---
date: 2026-11-26
mode: audit
areas: [trip-generation]
runtime_evidence: none (static only)
previous_report: none
---

# Audyt obserwowalności: generowanie i zapis wycieczki

Audyt wykonany bezpośrednio, bez podagentów i sond runtime (mały obszar: 4 pliki).

## Model przechwytywania

- Środowisko: Cloudflare Workers, SSR Astro (`wrangler.jsonc`, `observability.enabled: true`), czyli `console.*` trafia do Workers Logs (założone, ustawienie poza repo).
- Tracker błędów: brak SDK w repo. Logger: brak (przed zmianą zero wywołań `console.*` w `src/`).
- Granice przechwytywania: brak. `src/middleware.ts` nie ma `try/catch`, trasy API same mapują błędy na odpowiedzi.

## Ustalenia

| # | Miejsce | Kategoria | Ważność | Co dzieje się na produkcji |
|---|---------|-----------|---------|----------------------------|
| 1 | `src/pages/api/trips/index.ts` (`tripError`, `pointsError`) | błąd zamieniony w odpowiedź bez śladu | high | Awaria zapisu (RLS, constraint, DB down) zwraca `save_failed`; kod/message PostgREST znika. On-call nie wie dlaczego. |
| 2 | `index.ts` cleanup `delete().eq("id", trip.id)` | zignorowany wynik błędu | high | Nieudany cleanup zostawia wycieczkę bez punktów; nikt się nie dowie, UI nie umie usuwać. |
| 3 | `index.ts` `catch {}` (POST), `GET` `fetch_failed` | połknięty wyjątek | high | `unexpected_error`/`fetch_failed` bez stack trace i bez użytkownika. |
| 4 | `src/pages/api/trips/generate.ts` `catch` | utracona przyczyna | high | `generation_failed` (502) i `unexpected_error` (500) bez logu; nie da się odróżnić timeoutu od safety-blocka. |
| 5 | `src/lib/services/gemini.ts` (`catch {}` x3, zod `result.error`) | utracona przyczyna | medium | Błąd sieci/JSON.parse/zod odrzucany przy pierwszym catch. Pole `cause` klasy błędu było zajęte przez kategorię, więc natywny `cause` nie działał. |

## Przyczyny źródłowe

1. Brak jednego punktu raportowania błędów: każda trasa sama buduje odpowiedź i gubi obiekt błędu.
2. `ItineraryGenerationError` nie przenosił oryginalnego błędu.
3. Wyniki `{ error }` z Supabase obsługiwane tylko jako flaga.

## Poprawki wykonane 2026-11-26 (ustalenia 1-5)

- Nowy `src/lib/logger.ts` (`reportError`: strukturalny JSON w `console.error`, name/message/stack/cause, kontekst bez PII: tylko `user_id`, `trip_id`, liczby).
- `ItineraryGenerationError.originalError` zachowuje przyczynę; `generate.ts` i `index.ts` logują każdą ścieżkę błędu, w tym osobno nieudany cleanup.
- Odpowiedzi API bez zmian (stałe kody błędów, brak wycieku szczegółów, testy Risk #6 nadal zielone).
- Testy regresyjne: `tests/api/trips-generate.test.ts` > "failures reach the log".

## Założenia / nieznane

- Workers Logs zbiera `console.error` na produkcji (ustawienie platformy).
- Brak trackera (Sentry) i alertów: poza zakresem tego audytu; `reportError` jest miejscem na podpięcie SDK.

## Poza zakresem tej poprawki

- Klient (`TripGeneratorFlow.tsx`, `useTrips.ts`) ma `catch {}` zamieniające wyjątek na komunikat; brak globalnego handlera po stronie przeglądarki.
- `src/middleware.ts`: `supabase.auth.getUser()` ignoruje `error`.
