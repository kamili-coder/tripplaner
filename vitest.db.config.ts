import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// DB-backed tests: need a running local Supabase, so they are kept out of `npm test`.
// Run through `npm run test:db`, which derives the connection env from `supabase status`.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    unstubGlobals: true,
    restoreMocks: true,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
