// risk: S-03 - a place or a trip the user deletes is still stored, the wrong rows go, or a cancelled delete
// goes through anyway. Pattern: accepted-plan-persists.spec.ts (see .claude/skills/10x-e2e).
// Real boundaries: auth (storageState), the React island, DELETE /api/trips/:id and /points/:pointId,
// Supabase (RLS, FK cascade). Mocked boundary: Gemini (a "happy" city gets a 2-points-per-day plan named
// "<city> day <d> stop <p>"). Rows are asserted through the independent PostgREST oracle in helpers.ts.
import { test, expect, type Page } from "@playwright/test";
import { deleteTripsByCity, readTripsByCity, submitGeneration, tripToggle } from "./helpers";

/** Generates and accepts a 2-day plan; resolves once the saved trip is shown (expanded) on /trips. */
async function saveTrip(page: Page, city: string) {
  await submitGeneration(page, city, 2);
  await expect(page.getByRole("heading", { name: `2-day plan for ${city}` })).toBeVisible();
  const saved = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/api/trips" && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Accept" }).click();
  expect((await saved).status()).toBe(201);
  await page.waitForURL((url) => url.pathname === "/trips");
  const trip = page.getByRole("article", { name: city });
  await expect(tripToggle(trip, city)).toHaveAttribute("aria-expanded", "true");
  return trip;
}

function deleteResponse(page: Page, method = "DELETE") {
  return page.waitForResponse(
    (res) => new URL(res.url()).pathname.startsWith("/api/trips/") && res.request().method() === method,
  );
}

test.describe("delete a place and a trip", () => {
  let city: string;

  test.beforeEach(() => {
    const testInfo = test.info();
    // Unique per test and per retry, so parallel runs and reruns never share rows.
    // The mock builds a plan only for a city containing "happy".
    city = `E2E happy delete ${Date.now()}-${testInfo.parallelIndex}-${testInfo.retry}`;
    testInfo.annotations.push({ type: "test-data", description: city });
  });

  test.afterEach(async ({ request }) => {
    // Cleanup, asserted: also covers the tests that fail before the trip is deleted through the UI.
    await deleteTripsByCity(request, city);
  });

  test("deleting a place removes only that place, and an emptied day stays visible", async ({ page, request }) => {
    const trip = await saveTrip(page, city);
    const stop1 = `${city} day 1 stop 1`;
    const stop2 = `${city} day 1 stop 2`;

    // Delete is a two-step control: the first click only asks "Are you sure?".
    await trip.getByRole("button", { name: `Delete ${stop1}`, exact: true }).click();
    const confirm = trip.getByRole("group", { name: `Confirm: Delete ${stop1}` });
    await expect(confirm.getByText("Are you sure?")).toBeVisible();
    const deleted = deleteResponse(page);
    await confirm.getByRole("button", { name: `Delete ${stop1}`, exact: true }).click();
    expect((await deleted).status()).toBe(204);

    await expect(trip.getByText(stop1)).toHaveCount(0);
    await expect(trip.getByText(stop2)).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Place deleted" })).toBeVisible();
    await expect(trip.getByText("3 places")).toBeVisible();
    // Independent oracle: exactly the other three points are left.
    const afterFirst = await readTripsByCity(request, city);
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0].trip_points.map((point) => point.name).sort()).toEqual([
      stop2,
      `${city} day 2 stop 1`,
      `${city} day 2 stop 2`,
    ]);

    // Deleting the last point of day 1 leaves the day on screen, empty.
    await trip.getByRole("button", { name: `Delete ${stop2}`, exact: true }).click();
    await trip
      .getByRole("group", { name: `Confirm: Delete ${stop2}` })
      .getByRole("button", { name: `Delete ${stop2}`, exact: true })
      .click();
    await expect(trip.getByText(stop2)).toHaveCount(0);
    await expect(trip.getByRole("heading", { name: "Day 1" })).toBeVisible();
    await expect(trip.getByText("No places yet")).toBeVisible();
    await expect(trip.getByText("2 places")).toBeVisible();
    expect((await readTripsByCity(request, city))[0].trip_points).toHaveLength(2);
  });

  test("cancelling a delete keeps the place", async ({ page, request }) => {
    const trip = await saveTrip(page, city);
    const stop = `${city} day 2 stop 1`;

    await trip.getByRole("button", { name: `Delete ${stop}`, exact: true }).click();
    const confirm = trip.getByRole("group", { name: `Confirm: Delete ${stop}` });
    await confirm.getByRole("button", { name: "Cancel" }).click();

    // The control collapses back to a single Delete button and nothing was sent.
    await expect(confirm).toHaveCount(0);
    await expect(trip.getByRole("button", { name: `Delete ${stop}`, exact: true })).toBeVisible();
    await expect(trip.getByText(stop)).toBeVisible();
    await expect(trip.getByText("4 places")).toBeVisible();
    expect((await readTripsByCity(request, city))[0].trip_points).toHaveLength(4);

    // Escape cancels too.
    await trip.getByRole("button", { name: `Delete ${stop}`, exact: true }).click();
    await expect(confirm).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    expect((await readTripsByCity(request, city))[0].trip_points).toHaveLength(4);
  });

  test("while a delete is in flight every other edit control of the trip is disabled", async ({ page, request }) => {
    const trip = await saveTrip(page, city);
    const stop1 = `${city} day 1 stop 1`;
    const stop2 = `${city} day 1 stop 2`;

    // Hold the DELETE response so the pending state can be observed.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname.startsWith("/api/trips/") && url.pathname.includes("/points/"),
      async (route) => {
        if (route.request().method() !== "DELETE") return route.fallback();
        await gate;
        await route.fallback();
      },
    );

    await trip.getByRole("button", { name: `Delete ${stop1}`, exact: true }).click();
    const deleted = deleteResponse(page);
    await trip
      .getByRole("group", { name: `Confirm: Delete ${stop1}` })
      .getByRole("button", { name: `Delete ${stop1}`, exact: true })
      .click();

    await expect(trip.getByRole("button", { name: `Edit ${stop2}`, exact: true })).toBeDisabled();
    await expect(trip.getByRole("button", { name: "Add place to day 1" })).toBeDisabled();
    await expect(trip.getByRole("button", { name: `Delete ${stop2}`, exact: true })).toBeDisabled();
    await expect(trip.getByRole("button", { name: `Delete trip ${city}`, exact: true })).toBeDisabled();

    release();
    expect((await deleted).status()).toBe(204);
    await expect(trip.getByText(stop1)).toHaveCount(0);
    await expect(trip.getByRole("button", { name: `Edit ${stop2}`, exact: true })).toBeEnabled();
    expect((await readTripsByCity(request, city))[0].trip_points).toHaveLength(3);
  });

  test("deleting a trip removes it and all its places", async ({ page, request }) => {
    const trip = await saveTrip(page, city);
    expect(await readTripsByCity(request, city)).toHaveLength(1);

    await trip.getByRole("button", { name: `Delete trip ${city}`, exact: true }).click();
    const confirm = trip.getByRole("group", { name: `Confirm: Delete trip ${city}` });
    const deleted = deleteResponse(page);
    await confirm.getByRole("button", { name: `Delete trip ${city}`, exact: true }).click();
    expect((await deleted).status()).toBe(204);

    await expect(page.getByRole("article", { name: city })).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Trip deleted" })).toBeVisible();
    // Independent oracle: the trip row is gone (its points cascade with it).
    expect(await readTripsByCity(request, city)).toEqual([]);

    // A real reload re-renders from the server: the trip does not come back.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your trips" })).toBeVisible();
    await expect(page.getByRole("article", { name: city })).toHaveCount(0);
  });
});
