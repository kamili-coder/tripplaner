// risk: S-02 - a place the user adds or edits is not stored (or lands in the wrong day or position), or a
// cancelled form changes data anyway. Pattern: accepted-plan-persists.spec.ts (see .claude/skills/10x-e2e).
// Real boundaries: auth (storageState), the React island, POST /api/trips/:id/points and
// PATCH /points/:pointId, Supabase (RLS, user_id trigger). Mocked boundary: Gemini (a "happy" city gets a
// 2-points-per-day plan named "<city> day <d> stop <p>"). Rows are asserted through the independent PostgREST
// oracle in helpers.ts.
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

function pointResponse(page: Page, method: "POST" | "PATCH") {
  return page.waitForResponse((res) => {
    const path = new URL(res.url()).pathname;
    return path.startsWith("/api/trips/") && path.includes("/points") && res.request().method() === method;
  });
}

test.describe("add and edit a place", () => {
  let city: string;

  test.beforeEach(() => {
    const testInfo = test.info();
    // Unique per test and per retry, so parallel runs and reruns never share rows.
    // The mock builds a plan only for a city containing "happy".
    city = `E2E happy add ${Date.now()}-${testInfo.parallelIndex}-${testInfo.retry}`;
    testInfo.annotations.push({ type: "test-data", description: city });
  });

  test.afterEach(async ({ request }) => {
    await deleteTripsByCity(request, city);
  });

  test("a place added to day 1 shows last, can be renamed, and survives a reload", async ({ page, request }) => {
    const trip = await saveTrip(page, city);
    const stop1 = `${city} day 1 stop 1`;
    const stop2 = `${city} day 1 stop 2`;
    const added = `${city} added place`;
    const renamed = `${city} renamed place`;
    const day1 = trip.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Day 1" }) });

    // Add: the footer button swaps for the inline form.
    await trip.getByRole("button", { name: "Add place to day 1" }).click();
    await trip.getByRole("textbox", { name: "Name" }).fill(added);
    await trip.getByRole("textbox", { name: "Description (optional)" }).fill("Added by the user");
    const created = pointResponse(page, "POST");
    await trip.getByRole("button", { name: "Add place", exact: true }).click();
    expect((await created).status()).toBe(201);

    await expect(day1.getByRole("list").getByRole("listitem")).toContainText([stop1, stop2, added]);
    await expect(trip.getByText("Added by the user")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Place added" })).toBeVisible();
    await expect(trip.getByText("5 places")).toBeVisible();
    // The form closed and the footer button is back.
    await expect(trip.getByRole("textbox", { name: "Name" })).toHaveCount(0);
    await expect(trip.getByRole("button", { name: "Add place to day 1" })).toBeVisible();
    // Independent oracle: the new row is on day 1, after the two generated points.
    const afterAdd = await readTripsByCity(request, city);
    expect(afterAdd).toHaveLength(1);
    expect(
      afterAdd[0].trip_points.filter((point) => point.day_number === 1).sort((x, y) => x.order_index - y.order_index),
    ).toEqual([
      { name: stop1, day_number: 1, order_index: 0 },
      { name: stop2, day_number: 1, order_index: 1 },
      { name: added, day_number: 1, order_index: 2 },
    ]);

    // Edit: the row swaps for the form prefilled with its values.
    await trip.getByRole("button", { name: `Edit ${added}`, exact: true }).click();
    await expect(trip.getByRole("textbox", { name: "Name" })).toHaveValue(added);
    await expect(trip.getByRole("textbox", { name: "Description (optional)" })).toHaveValue("Added by the user");
    await trip.getByRole("textbox", { name: "Name" }).fill(renamed);
    const updated = pointResponse(page, "PATCH");
    await trip.getByRole("button", { name: "Save", exact: true }).click();
    expect((await updated).status()).toBe(200);

    await expect(trip.getByText(renamed, { exact: true })).toBeVisible();
    await expect(trip.getByText(added, { exact: true })).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Place updated" })).toBeVisible();

    // A real reload re-renders from the server: the edit is persisted, in the same position.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your trips" })).toBeVisible();
    const reloaded = page.getByRole("article", { name: city });
    await tripToggle(reloaded, city).click();
    await expect(reloaded.getByText(renamed, { exact: true })).toBeVisible();
    await expect(reloaded.getByText(added, { exact: true })).toHaveCount(0);
    const afterEdit = await readTripsByCity(request, city);
    expect(
      afterEdit[0].trip_points.filter((point) => point.day_number === 1).sort((x, y) => x.order_index - y.order_index),
    ).toEqual([
      { name: stop1, day_number: 1, order_index: 0 },
      { name: stop2, day_number: 1, order_index: 1 },
      { name: renamed, day_number: 1, order_index: 2 },
    ]);
  });

  test("cancelling or pressing Escape closes the form and changes nothing", async ({ page, request }) => {
    const trip = await saveTrip(page, city);
    const stop = `${city} day 2 stop 1`;

    // Cancel an add.
    await trip.getByRole("button", { name: "Add place to day 2" }).click();
    await trip.getByRole("textbox", { name: "Name" }).fill("Never saved");
    await trip.getByRole("button", { name: "Cancel" }).click();
    await expect(trip.getByRole("textbox", { name: "Name" })).toHaveCount(0);
    await expect(trip.getByRole("button", { name: "Add place to day 2" })).toBeVisible();
    await expect(trip.getByText("Never saved")).toHaveCount(0);

    // Escape closes an edit and restores the original row.
    await trip.getByRole("button", { name: `Edit ${stop}`, exact: true }).click();
    await trip.getByRole("textbox", { name: "Name" }).fill("Changed but not saved");
    await page.keyboard.press("Escape");
    await expect(trip.getByRole("textbox", { name: "Name" })).toHaveCount(0);
    await expect(trip.getByText(stop, { exact: true })).toBeVisible();
    await expect(trip.getByText("Changed but not saved")).toHaveCount(0);

    // An empty name is refused in the form, without a request.
    await trip.getByRole("button", { name: "Add place to day 1" }).click();
    await trip.getByRole("button", { name: "Add place", exact: true }).click();
    await expect(trip.getByText("Enter a name for the place.")).toBeVisible();

    // Nothing reached the database.
    const rows = await readTripsByCity(request, city);
    expect(rows[0].trip_points).toHaveLength(4);
    expect(rows[0].trip_points.map((point) => point.name)).not.toContain("Never saved");
  });
});
