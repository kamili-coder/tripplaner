// risk: a generated plan that was not accepted is lost without a warning (context/changes/trips-new-split/plan.md,
// Phase 3). Pattern: seed.spec.ts (see .claude/skills/10x-e2e).
// Real boundaries: auth (storageState), routing, the React island, /api/trips/generate, the header navigation.
// Mocked boundary: Gemini (tests/e2e/mocks/gemini-mock.mjs, a "happy" city gets a plan).
// Facet: the native beforeunload confirmation while a plan is under review, and its absence after Discard.
// Accept's no-dialog path is covered by accepted-plan-persists.spec.ts (an undismissed dialog would block it).
import { test, expect, type Dialog } from "@playwright/test";
import { deleteTripsByCity, submitGeneration } from "./helpers";

test.describe("unsaved plan warning", () => {
  const city = `E2E happy warning ${Date.now()}`;

  test.afterEach(async ({ request }) => {
    // Nothing should have been saved; the cleanup also asserts that no trip for this city exists.
    await deleteTripsByCity(request, city);
  });

  test("leaving during review asks for confirmation and Stay keeps the plan; after Discard leaving is silent", async ({
    page,
  }) => {
    test.info().annotations.push({ type: "test-data", description: city });

    const dialogs: Dialog[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog);
      // Dismissing a beforeunload dialog means "Stay".
      void dialog.dismiss();
    });

    await submitGeneration(page, city, 2);
    const planHeading = page.getByRole("heading", { name: `2-day plan for ${city}` });
    await expect(planHeading).toBeVisible();

    // Header link while reviewing: the browser asks, Stay cancels the navigation.
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My trips" }).click();
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0].type()).toBe("beforeunload");
    await expect(page).toHaveURL(/\/trips\/new$/);
    await expect(planHeading).toBeVisible();

    // Discard drops the plan and with it the guard: header navigation proceeds without a dialog.
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByRole("button", { name: "Generate plan" })).toBeVisible();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My trips" }).click();
    await page.waitForURL((url) => url.pathname === "/trips");
    expect(dialogs).toHaveLength(1);
  });
});
