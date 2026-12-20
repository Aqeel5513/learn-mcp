// auth.config.ts: used ONLY by Better Auth's CLI to generate the D1 tables:
//   npx auth generate --config auth.config.ts --output migrations/0001_better_auth.sql
// The Worker never imports this file. The CLI compares our plugins with an EMPTY
// in-memory SQLite database (D1 is SQLite too), so it writes every table we need.
// The URL and secret are placeholders: the CLI only reads which plugins we use.
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./src/auth";

export const auth = createAuth({
  database: new DatabaseSync(":memory:"),
  baseURL: "http://127.0.0.1:8787",
  secret: "placeholder-only-used-to-generate-the-schema",
});
