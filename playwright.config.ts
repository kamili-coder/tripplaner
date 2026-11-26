import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Local secrets (E2E_USERNAME, E2E_PASSWORD, app env) come from the gitignored
// `.dev.vars` (the file the Cloudflare preview reads, and it points at the LOCAL
// Supabase). Never load `.env` here: it may point at a remote backend.
// In CI the file is written by the job, or the variables come from the job env.
if (existsSync(".dev.vars")) process.loadEnvFile(".dev.vars");

// 4321 is the Astro default for `astro preview` (no `server.port` in astro.config.mjs).
// E2E_PORT overrides it when that port is taken on this machine.
const PORT = Number(process.env.E2E_PORT ?? 4321);
const baseURL = `http://localhost:${PORT}`;
// Local Gemini mock (tests/e2e/mocks/gemini-mock.mjs); E2E_GEMINI_MOCK_PORT overrides the port.
const MOCK_PORT = Number(process.env.E2E_GEMINI_MOCK_PORT ?? 3199);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup"],
    },
  ],
  webServer: [
    {
      // Gemini is called server-side (workerd), so page.route() can't catch it: the app calls this mock.
      command: "node tests/e2e/mocks/gemini-mock.mjs",
      env: { GEMINI_MOCK_PORT: String(MOCK_PORT) },
      url: `http://localhost:${MOCK_PORT}`,
      // A stranger on this port would silently answer as Gemini, so fail instead of reusing it.
      reuseExistingServer: false,
    },
    {
      // Production-like build + preview, on the port above. The step between them points ONLY this
      // build at the mock (it edits the built copy of .dev.vars), so dev and deploys keep the real API.
      command: `npm run build && node tests/e2e/mocks/point-build-at-mock.mjs && npm run preview -- --port ${PORT}`,
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      // Astro 7 moves `astro preview` into a background daemon when it detects an agent;
      // keep it in the foreground so Playwright owns (and stops) the server.
      env: { ASTRO_PREVIEW_BACKGROUND: "1", GEMINI_MOCK_PORT: String(MOCK_PORT) },
    },
  ],
});
