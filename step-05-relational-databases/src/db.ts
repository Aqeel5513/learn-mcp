// src/db.ts: how the Worker talks to Neon Postgres (the business database).
//
// We use node-postgres ("pg"), the driver Neon recommends together with Cloudflare
// Hyperdrive (Step 06 adds Hyperdrive). Each call opens ONE connection, runs your
// queries inside ONE transaction, and always closes the connection again.
//
// Why a transaction every time? Neon's pooled address ("-pooler" in the URL) hands
// the connection to someone else after each transaction. Anything we set with
// SET LOCAL (like the search_path below) lasts exactly one transaction, so it can
// never leak to another request. Step 06 uses the same trick for row-level security.
import { Client } from "pg";

/** The database settings the Worker needs (from .dev.vars locally, a Wrangler secret online). */
export interface DbEnv {
  DATABASE_URL: string;
  /** Which Postgres schema (folder of tables) to use. Only tests set it; normally "public". */
  DB_SCHEMA?: string;
}

/** A schema name must be plain letters, digits and _, because it goes into SQL text. */
export function safeSchemaName(name: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) {
    throw new Error(`Unsafe schema name: ${JSON.stringify(name)}`);
  }
  return name;
}

/**
 * Run `work` with a connected client, inside a transaction.
 *
 *   const rows = await withDb(env, async (db) => (await db.query("SELECT 1 AS one")).rows);
 *
 * If `work` throws, the transaction is rolled back, so nothing half-done is saved.
 * Pass { readOnly: true } for tools that only read: Postgres then refuses any write.
 */
export async function withDb<T>(
  env: DbEnv,
  work: (db: Client) => Promise<T>,
  options: { readOnly?: boolean } = {},
): Promise<T> {
  const client = new Client({ connectionString: env.DATABASE_URL });

  // Without this listener, a connection that drops while idle becomes an
  // "unhandled error" and crashes the whole request. With it, we just log it.
  // Once WE close the connection (client.end below), the Workers runtime reports
  // "This socket has been closed". That's expected, so we don't log it.
  let closing = false;
  client.on("error", (err) => {
    if (!closing) console.error("Postgres connection error:", err.message);
  });

  await client.connect();
  try {
    await client.query(options.readOnly ? "BEGIN READ ONLY" : "BEGIN");
    // Tell Postgres which schema to look in, for this transaction only.
    await client.query(`SET LOCAL search_path TO ${safeSchemaName(env.DB_SCHEMA ?? "public")}`);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {}); // the connection may already be gone
    throw err;
  } finally {
    closing = true;
    await client.end().catch(() => {});
  }
}
