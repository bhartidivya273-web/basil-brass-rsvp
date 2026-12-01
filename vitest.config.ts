import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // PGlite (in-memory Postgres) can take >5 s to start when every test file runs in parallel.
    testTimeout: 20_000,
  },
});
