// src/env.d.ts: settings that `wrangler types` can't see in wrangler.jsonc.
// DATABASE_URL is a secret (.dev.vars locally, `wrangler secret put` online).
declare global {
  namespace Cloudflare {
    interface Env {
      DATABASE_URL: string;
      DB_SCHEMA?: string;
    }
  }
}
export {};
