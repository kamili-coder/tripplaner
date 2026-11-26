// risk: #1 (context/foundation/test-plan.md) - Gemini returns malformed JSON with HTTP 200 and the
// user sees a silent failure or an empty plan. Pattern: seed.spec.ts (see .claude/skills/10x-e2e).
// Real boundaries: auth (storageState), routing, the React island, /api/trips/generate, Supabase.
// Mocked boundary: Gemini (tests/e2e/mocks/gemini-mock.mjs, answers 200 with non-JSON text for a "malformed" city).
// Cleanup: nothing to clean up - a failed generation must persist nothing, which is asserted below.
import { test, expect } from "@playwright/test";
import { GEMINI_MOCK_URL, submitGeneration } from "./helpers";

test("Gemini malformed JSON: the user sees a clear error with a way to retry, no plan, and nothing is saved", async ({
  page,
  request,
}) => {
  const city = `E2E malformed ${Date.now()}`;
  test.info().annotations.push({ type: "test-data", description: city });

  await submitGeneration(page, city, 2);

  await expect(page.getByRole("alert")).toContainText("We couldn't generate a plan");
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
