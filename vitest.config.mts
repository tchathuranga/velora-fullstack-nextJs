import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    // One shared throwaway schema, so test files run one at a time.
    fileParallelism: false,
    // The database is remote (hundreds of milliseconds per query), so long flows legitimately take a minute or two.
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
