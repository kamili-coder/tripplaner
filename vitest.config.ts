import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // DB tests need local Supabase; they run via `npm run test:db`.
    exclude: [...configDefaults.exclude, "tests/db/**"],
    unstubGlobals: true,
    restoreMocks: true,
  },
});
