// risk: #2 (context/foundation/test-plan.md) - an accepted plan is not saved to the database, is saved
// partially, or is lost. Pattern: seed.spec.ts (see .claude/skills/10x-e2e).
// Real boundaries: auth (storageState), routing, the React island, /api/trips/generate, POST /api/trips,
// Supabase (RLS, user_id trigger). Mocked boundary: Gemini (tests/e2e/mocks/gemini-mock.mjs, a "happy" city
// gets a 2-points-per-day plan named "<city> day <d> stop <p>").
// Facet: the UI -> API -> DB path and a real SSR reload. Mid-write failures (non-transactional save) are
// covered by tests/db/trips-save-failure.test.ts, not here.
import { test, expect } from "@playwright/test";
import { deleteTripsByCity, readTripsByCity, submitGeneration } from "./helpers";

test.describe("accepted plan persists", () => {
  const city = `E2E happy ${Date.now()}`;

  test.afterEach(async ({ request }) => {
    // Cleanup, asserted: the app has no delete route, so remove the rows directly (points cascade).
    await deleteTripsByCity(request, city);
  });

  test("an accepted 2-day plan is saved with all its days and points and is still there after a reload", async ({
    page,
    request,
  }) => {
    test.info().annotations.push({ type: "test-data", description: city });

    await submitGeneration(page, city, 2);
    await expect(page.getByRole("heading", { name: `2-day plan for ${city}` })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Day 1" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Day 2" })).toBeVisible();

    // Accept saves the plan. A 201 alone does not prove rows exist, so the database is read below.
    const saved = page.waitForResponse(
      (res) => new URL(res.url()).pathname === "/api/trips" && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Accept" }).click();
    expect((await saved).status()).toBe(201);
    // Accept navigates to the list; /trips/new also starts with /trips, so wait for the exact path.
    await page.waitForURL((url) => url.pathname === "/trips");

    // The saved trip arrives expanded and announced; the one-shot `saved` parameter is removed from the address bar.
    const trip = page.getByRole("article", { name: city });
    await expect(trip).toBeVisible();
    await expect(trip.getByRole("button", { name: city })).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByRole("status").filter({ hasText: `Your 2-day trip to ${city} has been saved.` }),
    ).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.has("saved")).toBe(false);

    // A real reload re-renders the list from the server, not from client state: the trip stays, the message does not.
    await page.reload();
    await expect(trip).toBeVisible();
    await expect(trip.getByRole("button", { name: city })).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText(`Your 2-day trip to ${city} has been saved.`)).toHaveCount(0);
    await trip.getByRole("button", { name: city }).click();
    for (const day of [1, 2]) {
      for (const stop of [1, 2]) {
        await expect(trip.getByText(`${city} day ${day} stop ${stop}`)).toBeVisible();
      }
    }

    // Independent oracle: one trip, 2 days, and exactly the 4 points the mock offered, in order.
    const trips = await readTripsByCity(request, city);
    expect(trips).toHaveLength(1);
    expect(trips[0].day_count).toBe(2);
    const points = [...trips[0].trip_points].sort(
      (a, b) => a.day_number - b.day_number || a.order_index - b.order_index,
    );
    expect(points.map((point) => [point.day_number, point.name])).toEqual([
      [1, `${city} day 1 stop 1`],
      [1, `${city} day 1 stop 2`],
      [2, `${city} day 2 stop 1`],
      [2, `${city} day 2 stop 2`],
    ]);
  });
});
