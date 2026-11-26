// Proof for the Claude Code hooks in .claude/hooks/. Runs the real scripts against a throwaway git repo
// with stub linter/typechecker/test runner binaries (marker words in a file make a stub fail),
// so the exit code and channel (exit 2 + stderr) are asserted, not assumed.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Each case spawns node + npx several times; that is slow on Windows.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

const HOOKS = path.resolve(import.meta.dirname, "../../.claude/hooks");
const PER_EDIT = path.join(HOOKS, "check-edited-file.mjs");
const END_OF_TURN = path.join(HOOKS, "end-of-turn.mjs");

const STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const name = path.basename(process.argv[1]);
const marker = { eslint: "LINT_ERROR", vitest: "TEST_FAIL", tsc: "TYPE_ERROR", astro: "NEVER" }[name];
const files = process.argv.slice(2).filter((a) => !a.startsWith("-") && fs.existsSync(a) && fs.statSync(a).isFile());
const all = name === "tsc" || (name === "vitest" && process.argv.includes("run") && files.length === 0);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.name === "node_modules" || e.name === ".git" ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const targets = all ? walk(process.cwd()) : files;
for (const f of targets) {
  if (fs.readFileSync(f, "utf8").includes(marker)) {
    const rel = path.relative(process.cwd(), f).split(path.sep).join("/");
    console.log(name === "tsc" ? rel + "(1,1): error TS9999: stub type error" : name + " stub failure in " + rel);
    process.exit(1);
  }
}
`;

let tmp = "";
let repo = "";
let other = "";

function sh(cwd: string, cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed: ${r.stderr}`);
}

function makeRepo(dir: string, tools: string[]) {
  fs.mkdirSync(path.join(dir, "node_modules", ".bin"), { recursive: true });
  for (const tool of tools) {
    const bin = path.join(dir, "node_modules", ".bin", tool);
    fs.writeFileSync(bin, STUB, { mode: 0o755 });
    fs.writeFileSync(`${bin}.cmd`, `@node "%~dp0\\${tool}" %*\r\n`);
  }
  fs.mkdirSync(path.join(dir, ".astro"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".astro", "types.d.ts"), "");
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "ok.ts"), "export const ok = 1;\n");
  fs.writeFileSync(path.join(dir, "README.md"), "# readme\n");
  fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules\n.astro\n");
  sh(dir, "git", ["init", "-q"]);
  sh(dir, "git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"]);
  sh(dir, "git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]);
}

function runHook(script: string, payload: unknown, env: Record<string, string> = {}) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  const r = spawnSync("node", [script], {
    input,
    cwd: tmp,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_HOOKS_TMP: path.join(tmp, "registry"), ...env },
    timeout: 60_000,
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const edit = (file: string, cwd = repo, extra: object = {}) => ({
  session_id: "s1",
  cwd,
  tool_name: "Edit",
  tool_input: { file_path: file },
  ...extra,
});

function write(rel: string, content: string) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), content);
}

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-hooks-")));
  repo = path.join(tmp, "repo");
  other = path.join(tmp, "other");
  fs.mkdirSync(repo);
  fs.mkdirSync(other);
  makeRepo(repo, ["eslint", "vitest", "tsc", "astro"]);
  makeRepo(other, ["eslint", "vitest", "tsc", "astro"]);
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  sh(repo, "git", ["reset", "-q", "--hard"]);
  sh(repo, "git", ["clean", "-fdq"]);
  fs.rmSync(path.join(tmp, "registry"), { recursive: true, force: true });
});

describe("per-edit hook (check-edited-file.mjs)", () => {
  it("blocks a lint error with exit 2 and names the file on stderr", () => {
    write("src/bad.ts", "export const x = LINT_ERROR;\n");
    const r = runHook(PER_EDIT, edit(path.join(repo, "src", "bad.ts")));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("src/bad.ts");
    expect(r.stderr).toContain("eslint stub failure");
  });

  it("blocks a failing related test with exit 2", () => {
    write("src/bad.ts", "export const x = TEST_FAIL;\n");
    const r = runHook(PER_EDIT, edit(path.join(repo, "src", "bad.ts")));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Tests related to src/bad.ts fail");
  });

  it("passes on a clean file, with no output", () => {
    const r = runHook(PER_EDIT, edit(path.join(repo, "src", "ok.ts")));
    expect(r.code).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("resolves a relative path against cwd", () => {
    write("src/bad.ts", "export const x = LINT_ERROR;\n");
    expect(runHook(PER_EDIT, edit("src/bad.ts")).code).toBe(2);
  });

  it("skips a file type the linter does not cover", () => {
    write("README.md", "LINT_ERROR\n");
    expect(runHook(PER_EDIT, edit(path.join(repo, "README.md"))).code).toBe(0);
  });

  it("passes when the file does not exist", () => {
    expect(runHook(PER_EDIT, edit(path.join(repo, "src", "missing.ts"))).code).toBe(0);
  });

  it.each(["{}", "not json", "", JSON.stringify({ tool_name: "Edit", tool_input: {} })])(
    "passes on an empty or unparsable payload (%j)",
    (payload) => {
      expect(runHook(PER_EDIT, payload).code).toBe(0);
    },
  );

  it("skips a file that belongs to another repository", () => {
    fs.writeFileSync(path.join(other, "src", "bad.ts"), "export const x = LINT_ERROR;\n");
    expect(runHook(PER_EDIT, edit(path.join(other, "src", "bad.ts"), repo)).code).toBe(0);
  });

  it("ignores CLAUDE_PROJECT_DIR and checks the checkout of the edited file", () => {
    write("src/bad.ts", "export const x = LINT_ERROR;\n");
    const r = runHook(PER_EDIT, edit(path.join(repo, "src", "bad.ts")), { CLAUDE_PROJECT_DIR: other });
    expect(r.code).toBe(2);
  });

  it("fails loudly (exit 2) when the linter is not installed", () => {
    fs.rmSync(path.join(repo, "node_modules", ".bin", "eslint"));
    fs.rmSync(path.join(repo, "node_modules", ".bin", "eslint.cmd"));
    const r = runHook(PER_EDIT, edit(path.join(repo, "src", "ok.ts")));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("src/ok.ts");
    // restore for the other cases
    const bin = path.join(repo, "node_modules", ".bin", "eslint");
    fs.writeFileSync(bin, STUB, { mode: 0o755 });
    fs.writeFileSync(`${bin}.cmd`, `@node "%~dp0\\eslint" %*\r\n`);
  });
});

describe("end-of-turn hook (end-of-turn.mjs)", () => {
  const stop = (extra: object = {}) => ({ session_id: "s1", cwd: repo, hook_event_name: "Stop", ...extra });

  it("passes with nothing changed, without running any check", () => {
    // A TYPE_ERROR committed in HEAD would fail tsc; with a clean tree the hook must not even look.
    expect(runHook(END_OF_TURN, stop()).code).toBe(0);
  });

  it("blocks a lint error written without a per-edit payload (shell bypass)", () => {
    write("src/shell.ts", "export const x = LINT_ERROR;\n");
    const r = runHook(END_OF_TURN, stop());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("src/shell.ts");
  });

  it("blocks a type error", () => {
    write("src/types.ts", "export const x: number = TYPE_ERROR;\n");
    const r = runHook(END_OF_TURN, stop());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Typecheck fails");
    expect(r.stderr).toContain("src/types.ts(1,1)");
  });

  it("blocks a failing unit test", () => {
    write("src/t.ts", "export const x = TEST_FAIL;\n");
    const r = runHook(END_OF_TURN, stop());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Unit tests fail");
  });

  it("lets the agent finish when stop_hook_active is set, even though the error remains", () => {
    write("src/shell.ts", "export const x = LINT_ERROR;\n");
    expect(runHook(END_OF_TURN, stop({ stop_hook_active: true })).code).toBe(0);
  });

  it("honours Cursor's loop_count as the retry flag", () => {
    write("src/shell.ts", "export const x = LINT_ERROR;\n");
    expect(runHook(END_OF_TURN, stop({ loop_count: 1 })).code).toBe(0);
  });

  it("passes when changed files are clean", () => {
    write("src/fine.ts", "export const y = 2;\n");
    expect(runHook(END_OF_TURN, stop()).code).toBe(0);
  });

  it("sweeps a checkout registered by the per-edit hook even when cwd is elsewhere", () => {
    write("src/bad.ts", "export const x = LINT_ERROR;\n");
    runHook(PER_EDIT, edit(path.join(repo, "src", "bad.ts"))); // registers `repo` for s1
    const r = runHook(END_OF_TURN, stop({ cwd: other }));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`ESLint errors in changed files (${repo}`);
  });

  it("reports a missing typechecker instead of passing", () => {
    write("src/fine.ts", "export const y = 2;\n");
    fs.rmSync(path.join(repo, "node_modules", ".bin", "tsc"));
    fs.rmSync(path.join(repo, "node_modules", ".bin", "tsc.cmd"));
    const r = runHook(END_OF_TURN, stop());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Typecheck fails");
    const bin = path.join(repo, "node_modules", ".bin", "tsc");
    fs.writeFileSync(bin, STUB, { mode: 0o755 });
    fs.writeFileSync(`${bin}.cmd`, `@node "%~dp0\\tsc" %*\r\n`);
  });

  it("does not crash on an empty or unparsable payload", () => {
    expect(runHook(END_OF_TURN, "not json").code).toBe(0);
    expect(runHook(END_OF_TURN, "{}").code).toBe(0);
  });
});
