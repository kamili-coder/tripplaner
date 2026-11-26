// risk: #4 (context/foundation/test-plan.md) - an unauthenticated user reaches protected
// routes, or a signed-in user is wrongly logged out.
// Seed pattern for every generated E2E test: role-based locators, a self-contained
// setup -> action -> assertion -> cleanup, waiting for state (never time), and a test
// name bound to the risk. See .claude/skills/10x-e2e-setup/references/seed-test-pattern.md.
import { test, expect } from "@playwright/test";
import { waitForHydration } from "./helpers";

// This risk IS the signed-out path, so opt out of the saved session.
test.use({ storageState: { cookies: [], origins: [] } });

test("auth gate: anonymous /trips redirects to sign-in, and a signed-in session survives a reload", async ({
  page,
}) => {
  const username = process.env.E2E_USERNAME;
  const password = process.env.E2E_PASSWORD;
  if (!username || !password) {
    throw new Error("Set E2E_USERNAME and E2E_PASSWORD (see context/foundation/test-stack.md, ## E2E)");
  }

  // Anonymous: the protected page must not render, the sign-in page must.
  await page.goto("/trips");
  await expect(page).toHaveURL(/\/auth\/signin$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();

  // Sign in through the real UI. Wait for hydration first: the form drops input typed before it.
  await waitForHydration(page);
  await page.getByRole("textbox", { name: "Email" }).fill(username);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/trips\/new$/);
  await expect(page.getByRole("heading", { name: "Plan a trip" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  // The session lives in a cookie read by SSR middleware: a real reload must not log the user out.
  await page.reload();
  await expect(page).toHaveURL(/\/trips\/new$/);
  await expect(page.getByRole("heading", { name: "Plan a trip" })).toBeVisible();

  // Cleanup: nothing to clean up (no data is created). Deliberately no sign-out: it would
  // revoke the shared test user's session that the other specs load from storageState.
});
