// scripts/seed-my-company.mjs: copies the demo company's sales data into YOUR company,
// so the tools show data when you sign in.
//
//   npm run neon:seed -- <your-org-id>
//
// Find your company id with the `whoami` tool (in the MCP Inspector, Claude or ChatGPT).
// It's safe to run twice: if your company already has customers, it stops and changes nothing.
import pg from "pg";
import { DEMO_ORG as DEMO, copyDemoInto } from "./copy-demo.mjs";

const orgId = process.argv[2];
if (!orgId || orgId === DEMO) {
  console.error("Usage: npm run neon:seed -- <your-org-id>   (see the whoami tool)");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Add it to .dev.vars (see .dev.vars.example).");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
client.on("error", (err) => console.error("Postgres connection error:", err.message));
await client.connect();
try {
  await client.query("BEGIN");
  const { rows } = await client.query("SELECT count(*)::int AS n FROM customers WHERE org_id = $1", [orgId]);
  if (rows[0].n > 0) {
    console.log(`Company ${orgId} already has ${rows[0].n} customers: nothing copied.`);
    await client.query("ROLLBACK");
  } else {
    const copied = await copyDemoInto(client, orgId);
    for (const [table, n] of Object.entries(copied)) console.log(`${table}: copied ${n} rows`);
    await client.query("COMMIT");
    console.log(`Done. Company ${orgId} now has Stockroom's sample sales.`);
  }
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Nothing was copied: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
