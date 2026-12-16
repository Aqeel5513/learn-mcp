// vitest.config.ts: tells Vitest to run our tests INSIDE the real Workers runtime,
// using the same settings as wrangler.jsonc, so the test sees what Cloudflare sees.
import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
  test: {
    // Give each test 15 seconds instead of the default 5.
    // Starting the Workers runtime on Windows can take a few seconds by itself.
    testTimeout: 15000,
  },
});
