// Shared helpers for the Claude Code hooks (Node: this machine has no jq).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ENV = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" };
// Respect a test override; otherwise the OS temp dir.
export const REGISTRY_DIR = path.join(process.env.CLAUDE_HOOKS_TMP || os.tmpdir(), "claude-hooks");

export function readPayload() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8");
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function git(cwd, args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export function repoRoot(dir) {
  return git(dir, ["rev-parse", "--show-toplevel"]);
}

export function commonDir(dir) {
  const out = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return out ? path.resolve(out) : "";
}

// Runs a locally installed binary through npx without installing: a missing tool fails loudly.
export function run(root, bin, args) {
  const r = spawnSync("npx", ["--no-install", bin, ...args], {
    cwd: root,
    env: ENV,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  return { ok: r.status === 0, status: r.status, out, error: r.error };
}

export function sanitizeSid(sid) {
  return String(sid ?? "").replace(/[^A-Za-z0-9_-]/g, "");
}

// Exit 2 + stderr is the only combination Claude Code shows the agent.
export function block(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}
