// Scans a production build (dist/) for secret material that must never ship.
//   node scripts/scan-bundle.mjs --dist dist --canary-env GEMINI_CANARY
//     canary value (read from that env var) must not appear in dist/client or dist/server;
//     dist/client must not contain SUPABASE_SERVICE_ROLE_KEY or "service_role".
//   node scripts/scan-bundle.mjs --self-test
//     positive control: plants a canary in a temp dir and exits 0 only if the scanner finds it.
//   node scripts/scan-bundle.mjs --dist dist --forbid-file .dev.vars
//     fails if a file with that name exists anywhere under dist/ (used by the deploy job).
// Output names the file and the rule that fired, never the secret value.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// The one allowed exception: the Cloudflare adapter copies root .dev.vars here and `astro preview`
// needs it. It is absent from the deployed artifact (the deploy job asserts that via --forbid-file).
const ALLOWED = new Set([path.join("server", ".dev.vars")]);

const CLIENT_FORBIDDEN = ["SUPABASE_SERVICE_ROLE_KEY", "service_role"];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function safeWalk(dir) {
  try {
    return walk(dir);
  } catch {
    return [];
  }
}

/** Returns violations as `{ file, rule }` (relative to dist). */
function scan(dist, canary) {
  const violations = [];
  for (const area of ["client", "server"]) {
    const files = safeWalk(path.join(dist, area));
    for (const file of files) {
      const rel = path.relative(dist, file);
      if (ALLOWED.has(rel)) continue;
      const bytes = readFileSync(file);
      if (canary && bytes.includes(Buffer.from(canary))) {
        violations.push({ file: rel, rule: "canary GEMINI_API_KEY value present" });
      }
      if (area === "client") {
        for (const needle of CLIENT_FORBIDDEN) {
          if (bytes.includes(Buffer.from(needle))) {
            violations.push({ file: rel, rule: `client bundle contains "${needle}"` });
          }
        }
      }
    }
  }
  return violations;
}

function selfTest() {
  const canary = `selftest_canary_${Math.random().toString(16).slice(2)}`;
  const dir = mkdtempSync(path.join(tmpdir(), "scan-bundle-"));
  try {
    mkdirSync(path.join(dir, "client", "_astro"), { recursive: true });
    mkdirSync(path.join(dir, "server"), { recursive: true });
    writeFileSync(path.join(dir, "client", "_astro", "planted.js"), `const k="${canary}";`);
    writeFileSync(path.join(dir, "server", ".dev.vars"), `GEMINI_API_KEY=${canary}\n`);
    const found = scan(dir, canary);
    const plantedFound = found.some((v) => v.file === path.join("client", "_astro", "planted.js"));
    const exceptionHeld = !found.some((v) => v.file === path.join("server", ".dev.vars"));
    const clean = scan(dir, "a_value_that_is_not_planted").length === 0;
    if (!plantedFound || !exceptionHeld || !clean) {
      console.error("scan-bundle self-test FAILED: scanner did not behave as expected");
      process.exit(1);
    }
    console.log("scan-bundle self-test OK (planted canary found, .dev.vars exception held)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function forbidFile(dist, name) {
  const hits = safeWalk(dist).filter((f) => path.basename(f) === name);
  if (hits.length > 0) {
    for (const hit of hits) console.error(`scan-bundle: forbidden file ${path.relative(dist, hit)}`);
    process.exit(1);
  }
  console.log(`scan-bundle: no ${name} under ${dist}`);
}

function main() {
  const args = process.argv.slice(2);
  const get = (flag) => {
    const i = args.indexOf(flag);
    return i === -1 ? undefined : args[i + 1];
  };

  if (args.includes("--self-test")) return selfTest();

  const dist = get("--dist");
  if (!dist) {
    console.error("usage: scan-bundle.mjs --dist <dir> [--canary-env <VAR>] [--forbid-file <name>] | --self-test");
    process.exit(2);
  }

  const forbid = get("--forbid-file");
  if (forbid) return forbidFile(dist, forbid);

  const canaryEnv = get("--canary-env");
  const canary = canaryEnv ? process.env[canaryEnv] : undefined;
  if (!canary) {
    console.error(`scan-bundle: --canary-env ${canaryEnv ?? "<missing>"} is not set; refusing a vacuous scan`);
    process.exit(2);
  }

  const violations = scan(dist, canary);
  for (const v of violations) console.error(`scan-bundle: ${v.file} — ${v.rule}`);
  if (violations.length > 0) process.exit(1);
  console.log(`scan-bundle: OK (dist/client and dist/server clean; ${[...ALLOWED].join(", ")} excepted)`);
}

main();
