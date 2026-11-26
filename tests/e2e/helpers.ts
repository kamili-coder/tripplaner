import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/**
 * Astro React islands drop input typed before they hydrate. Every island has
 * hydrated once no `astro-island[ssr]` placeholder is left in the DOM.
 * Keep the DOM query here, not in every spec.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector("astro-island[ssr]"));
}

/** Base URL of the local Gemini mock (same default port as playwright.config.ts). */
export const GEMINI_MOCK_URL = `http://localhost:${process.env.E2E_GEMINI_MOCK_PORT ?? 3199}`;

/**
 * Opens /trips/new and submits the generator form. Not idempotent-safe to retry, so it waits for
 * hydration once instead. The mock picks the failure mode from the city name ("busy", "malformed").
 */
export async function submitGeneration(page: Page, city: string, days: number): Promise<void> {
  await page.goto("/trips/new");
  await waitForHydration(page);
  await page.getByRole("textbox", { name: "City" }).fill(city);
  await page.getByRole("spinbutton", { name: "Number of days" }).fill(String(days));
  await page.getByRole("button", { name: "Generate plan" }).click();
}

export interface SavedTrip {
  id: string;
  city: string;
  day_count: number;
  trip_points: { name: string; day_number: number; order_index: number }[];
}

/**
 * Direct, independent access to the LOCAL Supabase as the E2E user (password grant with the anon
 * key; RLS applies). Used as the oracle for "what is really in the database" and for cleanup, which
 * deletes through PostgREST so it is independent of the UI under test. Refuses to run against anything
 * but a local backend.
 */
async function supabaseAsE2EUser(request: APIRequestContext) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  const email = process.env.E2E_USERNAME;
  const password = process.env.E2E_PASSWORD;
  if (!url || !key || !email || !password) throw new Error("SUPABASE_URL/KEY and E2E_USERNAME/PASSWORD must be set");
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
    throw new Error("Refusing to touch a non-local Supabase from the E2E run");
  }
  const login = await request.post(`${url}/auth/v1/token?grant_type=password`, {
    headers: { apikey: key },
    data: { email, password },
  });
  await expect(login).toBeOK();
  const { access_token } = (await login.json()) as { access_token: string };
  return { rest: `${url}/rest/v1`, headers: { apikey: key, Authorization: `Bearer ${access_token}` } };
}

/** The user's saved trips for this exact city, with their points (an independent database read). */
export async function readTripsByCity(request: APIRequestContext, city: string): Promise<SavedTrip[]> {
  const db = await supabaseAsE2EUser(request);
  const res = await request.get(`${db.rest}/trips`, {
    headers: db.headers,
    params: { select: "id,city,day_count,trip_points(name,day_number,order_index)", city: `eq.${city}` },
  });
  await expect(res).toBeOK();
  return (await res.json()) as SavedTrip[];
}

/** Deletes the user's trips for this city (points cascade) and asserts nothing is left behind. */
export async function deleteTripsByCity(request: APIRequestContext, city: string): Promise<void> {
  const db = await supabaseAsE2EUser(request);
  const res = await request.delete(`${db.rest}/trips`, { headers: db.headers, params: { city: `eq.${city}` } });
  await expect(res).toBeOK();
  expect(await readTripsByCity(request, city)).toEqual([]);
}

/**
 * The expand/collapse button in a saved trip's header. Its accessible name is the city plus a summary, so it is
 * matched by the start of the name; the per-point and per-trip Delete buttons all start with "Delete".
 */
export function tripToggle(trip: Locator, city: string): Locator {
  const escaped = city.replace(/\W/g, (char) => `\\${char}`);
  return trip.getByRole("button", { name: new RegExp(`^${escaped}`) });
}
