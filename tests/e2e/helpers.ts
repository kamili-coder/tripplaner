import type { Page } from "@playwright/test";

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
 * Opens /trips and submits the generator form. Not idempotent-safe to retry, so it waits for
 * hydration once instead. The mock picks the failure mode from the city name ("busy", "malformed").
 */
export async function submitGeneration(page: Page, city: string, days: number): Promise<void> {
  await page.goto("/trips");
  await waitForHydration(page);
  await page.getByRole("textbox", { name: "City" }).fill(city);
  await page.getByRole("spinbutton", { name: "Number of days" }).fill(String(days));
  await page.getByRole("button", { name: "Generate plan" }).click();
}
