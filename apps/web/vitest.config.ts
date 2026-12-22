import { defineConfig } from "vitest/config";

// Test-only config: the WASM study-core tests do not need the React plugin,
// so they run against this config even when apps/web dev deps are absent.
export default defineConfig({
  // The tests import no CSS; skip the app's Tailwind postcss pipeline so they
  // run even when apps/web dev deps are not installed.
  css: { postcss: { plugins: [] } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
