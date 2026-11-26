// risk: #1 (context/foundation/test-plan.md) - Gemini is unavailable ("busy") and the user sees a
// silent failure or an empty plan. Pattern: seed.spec.ts (see .claude/skills/10x-e2e).
// Real boundaries: auth (storageState), routing, the React island, /api/trips/generate, Supabase.
// Mocked boundary: Gemini (tests/e2e/mocks/gemini-mock.mjs, answers 503 for a "busy" city).
// Cleanup: nothing to clean up - a failed generation must persist nothing, which is asserted below.
import { test, expect } from "@playwright/test";
import { GEMINI_MOCK_URL, submitGeneration } from "./helpers";

test("Gemini busy: the user sees a clear error with a way to retry, no plan, and nothing is saved", async ({
  page,
  request,
}) => {
  const city = `E2E busy ${Date.now()}`;
  test.info().annotations.push({ type: "test-data", description: city });

  // Gemini answers 503 on every attempt: the app retries, then gives up (a few seconds).
  await submitGeneration(page, city, 2);

  await expect(page.getByRole("alert")).toContainText("We couldn't generate a plan", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  // Not an empty plan: the review step (Accept) must never appear.
  await expect(page.getByRole("button", { name: "Accept" })).toBeHidden();

  // The failure really came from the mock, so this is not a vacuous pass (e.g. a missing API key).
  const calls = await request.get(`${GEMINI_MOCK_URL}/__calls`, { params: { city } });
  await expect(calls).toBeOK();
  expect(((await calls.json()) as { count: number }).count).toBeGreaterThan(0);

  // Nothing persisted: an independent read of the user's saved trips, after a real reload.
  await page.reload();
  const trips = await page.request.get("/api/trips");
  await expect(trips).toBeOK();
  expect(((await trips.json()) as { city: string }[]).map((trip) => trip.city)).not.toContain(city);
});
