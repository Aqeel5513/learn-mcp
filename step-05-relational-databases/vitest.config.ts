// vitest.config.ts: tells Vitest to run our tests INSIDE the real Workers runtime,
// using the same settings as wrangler.jsonc, so the test sees what Cloudflare sees.
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { testDatabase } from "./test/pg-global-setup.ts";

// The tests use a REAL Postgres (your Neon dev branch), not a fake one, because a fake
// can't catch a wrong SQL statement. Each run gets its own throwaway schema (a separate
// folder of tables, like test_1766000000000_ab12) that test/pg-global-setup.ts creates,
// migrates and deletes again, so tests never touch the tables you work with.
const pg = testDatabase();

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
          // Neon: the same dev branch, but only this run's own schema.
          DATABASE_URL: pg.connectionString,
          DB_SCHEMA: pg.schema,
        },
      },
    })),
  ],
  test: {
    setupFiles: ["./test/setup.ts"],
    // Runs once in Node: migrates this run's schema before the tests, drops it after.
    globalSetup: ["./test/pg-global-setup.ts"],
    // Give each test 30 seconds instead of the default 5.
    // Starting the Workers runtime on Windows can take a while, more so with Better Auth.
    testTimeout: 30000,
  },
});
