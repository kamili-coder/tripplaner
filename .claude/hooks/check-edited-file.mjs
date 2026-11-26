// PostToolUse (Write|Edit): lint + related tests for the one file the agent just edited.
import fs from "node:fs";
import path from "node:path";
import { block, commonDir, readPayload, repoRoot, REGISTRY_DIR, run, sanitizeSid } from "./lib.mjs";

const LINTED = /\.(ts|tsx|js|jsx|mjs|cjs|astro)$/;
const TESTED = /\.(ts|tsx)$/;

const payload = readPayload();
const input = payload.tool_input ?? {};
let file = input.file_path ?? input.notebook_path ?? "";
const cwd = payload.cwd || process.cwd();
if (typeof file !== "string" || !file) process.exit(0);
if (!path.isAbsolute(file)) file = path.resolve(cwd, file);
if (!LINTED.test(file) || !fs.existsSync(file)) process.exit(0);

// Checkout of the edited file; files of other repositories are not ours to check.
const root = repoRoot(path.dirname(file));
if (!root) process.exit(0);
const sessionCommon = commonDir(cwd);
if (!sessionCommon || commonDir(root) !== sessionCommon) process.exit(0);

// Register the checkout so the Stop hook sweeps it too.
const sid = sanitizeSid(payload.session_id);
if (sid) {
  try {
    fs.mkdirSync(REGISTRY_DIR, { recursive: true });
    fs.appendFileSync(path.join(REGISTRY_DIR, `${sid}.roots`), `${root}\n`);
  } catch {
    /* registry is best effort; the Stop hook still sweeps cwd */
  }
}

const rel = path.relative(root, file).split(path.sep).join("/");

const lint = run(root, "eslint", ["--quiet", rel]);
if (!lint.ok) block(`ESLint reported errors in ${rel}:\n${lint.out || lint.error?.message || "eslint did not run"}`);

if (TESTED.test(rel) && !rel.startsWith("tests/db/")) {
  const tests = run(root, "vitest", ["related", rel, "--run"]);
  if (!tests.ok) block(`Tests related to ${rel} fail:\n${tests.out || tests.error?.message || "vitest did not run"}`);
}
process.exit(0);
