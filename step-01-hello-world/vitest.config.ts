// vitest.config.ts: tells Vitest to run our tests INSIDE the real Workers runtime,
// using the same settings as wrangler.jsonc, so the test sees what Cloudflare sees.
import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
});
