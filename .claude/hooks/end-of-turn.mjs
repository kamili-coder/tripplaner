// Stop: sweep everything this turn changed before the agent finishes. One retry only.
import fs from "node:fs";
import path from "node:path";
import { block, git, readPayload, repoRoot, REGISTRY_DIR, run, sanitizeSid } from "./lib.mjs";

const LINTED = /\.(ts|tsx|js|jsx|mjs|cjs|astro)$/;

const payload = readPayload();

// Already sent back once by this hook: let the agent finish; the commit gate catches the rest.
if (payload.stop_hook_active === true || (Number(payload.loop_count) || 0) !== 0) process.exit(0);

const cwd = payload.cwd || process.cwd();
const sid = sanitizeSid(payload.session_id);
const registry = path.join(REGISTRY_DIR, `${sid || "none"}.roots`);

const roots = new Set();
const own = repoRoot(cwd);
if (own) roots.add(path.resolve(own));
if (sid) {
  try {
    for (const line of fs.readFileSync(registry, "utf8").split("\n")) {
      if (line.trim() && fs.existsSync(line.trim())) roots.add(path.resolve(line.trim()));
    }
  } catch {
    /* no registry: nothing was edited through Write|Edit */
  }
}
if (roots.size === 0) {
  process.stdout.write(JSON.stringify({ systemMessage: `end-of-turn: no git checkout at ${cwd}, nothing checked.` }));
  process.exit(0);
}

let report = "";
for (const root of roots) {
  const changed = [
    ...new Set(
      [git(root, ["diff", "--name-only", "HEAD"]), git(root, ["ls-files", "-o", "--exclude-standard"])]
        .join("\n")
        .split("\n")
        .filter(Boolean),
    ),
  ];
  // Nothing changed (a Q&A turn): nothing to check here.
  if (changed.length === 0) continue;

  // Also catches files rewritten through a shell command, which never reach the per-edit hook.
  const files = changed.filter((f) => LINTED.test(f) && fs.existsSync(path.join(root, f)));
  if (files.length > 0) {
    const lint = run(root, "eslint", ["--quiet", ...files]);
    if (!lint.ok)
      report += `\nESLint errors in changed files (${root}):\n${lint.out || lint.error?.message || "eslint did not run"}\n`;
  }

  // Whole unit suite runs in under a second: run it all, it also catches a red test in a module only imported.
  const tests = run(root, "vitest", ["run"]);
  if (!tests.ok)
    report += `\nUnit tests fail (${root}):\n${tests.out || tests.error?.message || "vitest did not run"}\n`;

  // Generated types are gitignored: regenerate them instead of failing on astro:* imports.
  if (!fs.existsSync(path.join(root, ".astro", "types.d.ts"))) run(root, "astro", ["sync"]);
  const tsc = run(root, "tsc", ["--noEmit", "--pretty", "false"]);
  if (!tsc.ok) report += `\nTypecheck fails (${root}):\n${tsc.out || tsc.error?.message || "tsc did not run"}\n`;
}

if (report) block(`Fix these before you finish:${report}`);
// Green: start the next turn with an empty registry.
if (sid) {
  try {
    fs.writeFileSync(registry, "");
  } catch {
    /* ignore */
  }
}
process.exit(0);
