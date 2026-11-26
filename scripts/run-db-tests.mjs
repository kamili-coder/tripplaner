// Runs the DB-backed Vitest suite (tests/db) against the local Supabase stack.
// Connection details come from `supabase status -o env`, so local and CI runs are identical.
// There is deliberately no skip path: if Supabase is down the run fails loudly.
import { spawnSync } from "node:child_process";

const npx = process.platform === "win32" ? "npx.cmd" : "npx";

function fail(message) {
  console.error(`test:db — ${message}`);
  process.exit(1);
}

const status = spawnSync(npx, ["supabase", "status", "-o", "env"], {
  encoding: "utf8",
  shell: process.platform === "win32",
  timeout: 60_000,
});

if (status.error || status.status !== 0) {
  fail(
    `could not read local Supabase status. Run \`npx supabase start\` (requires Docker) and try again.\n${status.stderr ?? ""}`,
  );
}

const values = {};
for (const line of status.stdout.split(/\r?\n/)) {
  const match = /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim());
  if (match) values[match[1]] = match[2];
}

const missing = ["API_URL", "ANON_KEY", "SERVICE_ROLE_KEY"].filter((key) => !values[key]);
if (missing.length > 0) {
  fail(`\`supabase status\` did not report ${missing.join(", ")}. Run \`npx supabase start\` and try again.`);
}

const run = spawnSync(npx, ["vitest", "run", "--config", "vitest.db.config.ts", ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    SUPABASE_URL: values.API_URL,
    SUPABASE_KEY: values.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: values.SERVICE_ROLE_KEY,
  },
});

process.exit(run.status ?? 1);
