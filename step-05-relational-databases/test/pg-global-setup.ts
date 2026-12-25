// test/pg-global-setup.ts: gives each test run its own throwaway Postgres schema.
//
// Before the tests: create schema test_<time>_<random> on the database in DATABASE_URL
// (your Neon dev branch) and apply db/migrations/ to it with the real migration runner.
// After the tests: drop that schema and everything in it.
// This file runs in Node (not in the Workers runtime), once per `npm test`.
import pg from "pg";
import { migrate } from "../scripts/migrate.mjs";

/** The connection string and schema name for this run (the same values every time it's asked). */
export function testDatabase(): { connectionString: string; schema: string } {
  // Read DATABASE_URL from .dev.vars, the same file `npm run dev` uses.
  if (!process.env.DATABASE_URL) {
    try {
      process.loadEnvFile(".dev.vars");
    } catch {
      // no .dev.vars: the check below explains what to do
    }
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is missing. Put your Neon dev branch's connection string in .dev.vars " +
        "(see .dev.vars.example). The tests need a real Postgres.",
    );
  }
  // Pick the name once, and share it with vitest.config.ts through process.env.
  process.env.TEST_PG_SCHEMA ??= `test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return { connectionString, schema: process.env.TEST_PG_SCHEMA };
}

export default async function setup() {
  const { connectionString, schema } = testDatabase();
  await migrate({ connectionString, schema, log: () => {} });

  // Vitest calls this function after all tests have finished.
  return async () => {
    const client = new pg.Client({ connectionString });
    client.on("error", () => {});
    await client.connect();
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client.end();
  };
}
