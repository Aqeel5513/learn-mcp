// test/setup.ts: runs before the tests. Creates Better Auth's tables in the test's own
// pretend D1 database, using the same migration files as `npm run db:migrate:local`.
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

await applyD1Migrations(env.AUTH_DB, env.TEST_MIGRATIONS);
