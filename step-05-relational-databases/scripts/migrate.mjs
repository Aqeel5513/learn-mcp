// scripts/migrate.mjs: applies the numbered SQL files in db/migrations/ to Neon.
//
//   npm run neon:migrate            (uses DATABASE_URL from .dev.vars)
//
// How it works:
//   1. It keeps a list table, schema_migrations, of files that already ran.
//   2. It reads db/migrations/*.sql, sorted by name (0001_..., 0002_..., ...).
//   3. It runs each NEW file inside a transaction and adds it to the list.
//      If a file fails, its transaction is rolled back and the runner stops,
//      so the database is never left half-changed.
// Never edit a file that already ran somewhere: add a new numbered file instead.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import pg from "pg";

const MIGRATIONS_DIR = fileURLToPath(new URL("../db/migrations/", import.meta.url));

/** Same rule as src/db.ts: the schema name goes into SQL text, so keep it plain. */
function safeSchemaName(name) {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) throw new Error(`Unsafe schema name: ${name}`);
  return name;
}

/**
 * Apply every new migration. Exported so the tests can migrate their own schema.
 * @param {{ connectionString: string, schema?: string, log?: (msg: string) => void }} options
 * @returns {Promise<string[]>} the names of the files that ran this time
 */
export async function migrate({ connectionString, schema = "public", log = console.log }) {
  const target = safeSchemaName(schema);
  const client = new pg.Client({ connectionString });
  client.on("error", (err) => console.error("Postgres connection error:", err.message));
  await client.connect();

  try {
    // The list of migrations that already ran, created the first time.
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${target}`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${target}.schema_migrations (
        name       text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const done = new Set(
      (await client.query(`SELECT name FROM ${target}.schema_migrations`)).rows.map((r) => r.name),
    );

    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    const ran = [];
    for (const file of files) {
      if (done.has(file)) continue; // already applied: skip it
      const sql = await readFile(join(MIGRATIONS_DIR, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(`SET LOCAL search_path TO ${target}`);
        await client.query(sql);
        await client.query(`INSERT INTO ${target}.schema_migrations (name) VALUES ($1)`, [file]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed, nothing from it was saved: ${err.message}`);
      }
      log(`applied ${file}`);
      ran.push(file);
    }
    if (ran.length === 0) log("nothing to do: every migration has already run");
    return ran;
  } finally {
    await client.end();
  }
}

// Run from the command line (npm run neon:migrate), not when the tests import it.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is missing. Add it to .dev.vars (see .dev.vars.example).");
    process.exit(1);
  }
  migrate({ connectionString }).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
