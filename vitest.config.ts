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
    // DB tests need local Supabase (`npm run test:db`); hook tests are slow (`npm run test:hooks`).
    exclude: [...configDefaults.exclude, "tests/db/**", "tests/hooks/**"],
    unstubGlobals: true,
    restoreMocks: true,
  },
});
