// Runs between `npm run build` and `npm run preview` in the E2E webServer command.
// The Cloudflare preview (workerd) ignores the process environment and reads the built copy
// dist/server/.dev.vars, so the E2E build alone gets GEMINI_BASE_URL. Dev and deploys keep the real API.
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

const port = process.env.GEMINI_MOCK_PORT;
if (!port) throw new Error("GEMINI_MOCK_PORT is not set");

const file = "dist/server/.dev.vars";
const kept = readFileSync(file, "utf8")
  .split("\n")
  .filter((line) => !line.startsWith("GEMINI_BASE_URL="));
writeFileSync(
  file,
  [...kept.filter((l, i) => l !== "" || i < kept.length - 1), `GEMINI_BASE_URL=http://localhost:${port}`, ""].join(
    "\n",
  ),
);
