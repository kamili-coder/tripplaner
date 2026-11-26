// Creates the E2E test user on the LOCAL Supabase and appends E2E_USERNAME / E2E_PASSWORD to an env file.
// Used by CI (the `e2e` job) and for local setup. Never prints the password.
//
//   node scripts/create-e2e-user.mjs <env-file> [email]
//
// The env file must already hold SUPABASE_URL and SUPABASE_KEY (the anon key). It is refused unless the
// URL is local, so a test user can never be created in a shared or production backend.
// Idempotent: if E2E_USERNAME and E2E_PASSWORD are already in the file, nothing happens.
import { appendFileSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

function fail(message) {
  console.error(`create-e2e-user — ${message}`);
  process.exit(1);
}

const file = process.argv[2];
if (!file) fail("usage: node scripts/create-e2e-user.mjs <env-file> [email]");
const email = process.argv[3] ?? "e2e-user@tripplaner.test";

const text = readFileSync(file, "utf8");
const get = (name) =>
  new RegExp(`^${name}=(.*)$`, "m")
    .exec(text)?.[1]
    ?.trim()
    .replace(/^['"]|['"]$/g, "");

if (get("E2E_USERNAME") && get("E2E_PASSWORD")) {
  console.log("create-e2e-user — E2E_USERNAME / E2E_PASSWORD already set, nothing to do");
  process.exit(0);
}

const url = get("SUPABASE_URL");
const key = get("SUPABASE_KEY");
if (!url || !key) fail(`${file} must define SUPABASE_URL and SUPABASE_KEY`);
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  fail(`SUPABASE_URL in ${file} is not local; refusing to create a test user there`);
}

const password = randomBytes(18).toString("base64url");
const response = await fetch(`${url}/auth/v1/signup`, {
  method: "POST",
  headers: { apikey: key, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});
const body = await response.json();
if (!response.ok) {
  fail(
    `sign-up failed (HTTP ${response.status}: ${body.msg ?? body.error_code ?? "unknown"}). ` +
      `If ${email} already exists, put its E2E_USERNAME / E2E_PASSWORD in ${file} instead.`,
  );
}
// Local config has email confirmations off, so the sign-up returns a session; without it the user could not sign in.
if (!body.access_token) fail("sign-up returned no session: enable auto-confirm in supabase/config.toml");

appendFileSync(
  file,
  `\n# Local-only E2E user (Playwright auth.setup.ts)\nE2E_USERNAME=${email}\nE2E_PASSWORD=${password}\n`,
);
console.log(`create-e2e-user — created ${email}, credentials written to ${file}`);
