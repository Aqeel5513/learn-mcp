// test/db.test.ts: the Worker can reach Postgres, and src/db.ts behaves safely.
// These run against this test run's own schema on your Neon dev branch (see vitest.config.ts).
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { safeSchemaName, withDb } from "../src/db";

describe("Neon connection (src/db.ts)", () => {
  it("connects and uses this test run's own schema", async () => {
    const schema = await withDb(env, async (db) => {
      const { rows } = await db.query<{ schema: string }>("SELECT current_schema() AS schema");
      return rows[0].schema;
    });
    expect(schema).toBe(env.DB_SCHEMA);
    expect(schema).toMatch(/^test_/);
  });

  it("finds the migration runner's list table", async () => {
    const count = await withDb(env, async (db) => {
      const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM schema_migrations");
      return Number(rows[0].n);
    });
    expect(count).toBeGreaterThanOrEqual(0);
  });

  it("refuses writes in a read-only transaction", async () => {
    await expect(
      withDb(env, (db) => db.query("CREATE TABLE should_not_exist (id int)"), { readOnly: true }),
    ).rejects.toThrow(/read-only/);
  });

  it("rolls back everything if the work fails halfway", async () => {
    await expect(
      withDb(env, async (db) => {
        await db.query("CREATE TABLE half_done (id int)");
        throw new Error("something went wrong");
      }),
    ).rejects.toThrow("something went wrong");

    const exists = await withDb(env, async (db) => {
      const { rows } = await db.query("SELECT to_regclass('half_done') AS t");
      return rows[0].t !== null;
    });
    expect(exists).toBe(false);
  });

  it("refuses a schema name that could smuggle in SQL", () => {
    expect(() => safeSchemaName("public; DROP TABLE x")).toThrow(/Unsafe/);
    expect(safeSchemaName("test_123_ab")).toBe("test_123_ab");
  });
});
