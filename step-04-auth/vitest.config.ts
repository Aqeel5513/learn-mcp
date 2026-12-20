// vitest.config.ts: tells Vitest to run our tests INSIDE the real Workers runtime,
// using the same settings as wrangler.jsonc, so the test sees what Cloudflare sees.
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // Test-only values. They replace .dev.vars, so tests never use your real secret.
        bindings: {
          BETTER_AUTH_URL: "http://localhost",
          BETTER_AUTH_SECRET: "test-only-secret-not-used-anywhere-else-0123456789",
          // The migration files, read here in Node, applied by test/setup.ts.
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    })),
  ],
  test: {
    setupFiles: ["./test/setup.ts"],
    // Give each test 30 seconds instead of the default 5.
    // Starting the Workers runtime on Windows can take a while, more so with Better Auth.
    testTimeout: 30000,
  },
});
