import { defineConfig } from "vitest/config";

// Proof tests for the Claude Code hooks (.claude/hooks/). Slow (spawns node + npx per case),
// so they stay out of `npm test`, which the end-of-turn hook itself runs.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/hooks/**/*.test.ts"],
  },
});
