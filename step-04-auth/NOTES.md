**Live MCP URL:** https://learn-mcp-step-04.aqeel-mcp.workers.dev/mcp

# Step 04 notes: Sign-in with Better Auth and D1

My notes server from Step 03, now behind sign-in. Everyone signs in with an email and a password, belongs to a company (a *tenant*) with a role (`admin` or `member`), and sees only their own notes. A first sign-in creates a personal company, with that person as its admin.

- Notes stay in their own Workers KV namespace, `learn-mcp-step-04-notes` (bound as `NOTES`).
- Users, sessions, companies, members and registered apps live in Cloudflare D1, `learn-mcp-step-04-auth` (bound as `AUTH_DB`). D1 holds sign-in data only.

## How signing in works

The Worker plays two roles: the **resource server** (`/mcp`, which needs a token) and the **authorization server** (Better Auth at `/api/auth`, which signs people in and hands out tokens).

1. Claude or ChatGPT calls `/mcp` with no token. The server answers **401** with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`.
2. The client reads that **protected-resource metadata**. `resource` is our `/mcp` address, and `authorization_servers` points to Better Auth.
3. It reads the **authorization server metadata** (`/.well-known/oauth-authorization-server/api/auth`) to find the sign-in and token addresses.
4. The client identifies itself. Claude and ChatGPT use a **Client ID Metadata Document (CIMD)**: their client ID is a URL to a JSON file describing them (ChatGPT's is `https://chatgpt.com/oauth/client.json`). Dynamic Client Registration is on only as the older fallback.
5. My `/login` page opens. I sign in or create an account, then allow access on `/consent`.
6. The client swaps the code for an **access token** (a JWT, with PKCE) and sends it with every `/mcp` request.

## Who is calling, on every /mcp request

| Value | Where it comes from | Why |
| --- | --- | --- |
| `userId` | The token's `sub` claim | Better Auth signed the token, and the guard checked the signature |
| `orgId` | The token's `org_id` claim, the company chosen when connecting | Never from a tool argument: the model could be tricked into sending another company |
| `role` | The `member` table in D1, looked up on **every** request | A removed or demoted person loses access on their next call, not when the token expires |

`requireMcpAuth` (from `@better-auth/mcp`) checks the token's signature, issuer, expiry and **audience**. The audience must be our own `/mcp` URL, so a token made for another server is refused.

## What this server offers

| Feature | Kind | Who may use it |
| --- | --- | --- |
| `create_note`, `list_notes`, `get_note`, `delete_note` | Tools | Any signed-in person, on **their own** notes only |
| `note://{id}` | Resource template | Any signed-in person, their own notes only |
| `summarize_notes` | Prompt | Any signed-in person |
| `whoami` | Tool (read-only) | Anyone: shows user id, company id and role |
| `list_company_members` | Tool (read-only) | **Admins only.** A member gets `403 Forbidden ... your role is "member"` |

**Tenant isolation:** every KV key is `org:<orgId>:user:<userId>:note:<noteId>`, built from the token. Lists only read that prefix, so another person's note isn't hidden behind a check: it's unreachable.

**Why the role check is inside the tool:** hiding a tool changes what the server shows, not what it accepts. Anyone who knows the tool's name can call it directly, so the check runs on every call.

## Better Auth setup (`src/auth.ts`)

| Plugin | What it does here |
| --- | --- |
| `jwt()` | Signs access tokens and publishes the public keys at `/api/auth/jwks` |
| `organization()` | Companies, members and roles. Whoever creates a company becomes its `admin` |
| `mcp()` | Makes Better Auth the OAuth server for MCP clients, and binds tokens to our `/mcp` resource. It is built on `oauthProvider()`, so that isn't added separately |
| `cimd()` | Client ID Metadata Documents, with my own strict downloader in `src/cimd-fetch.ts` |

The D1 tables were generated with Better Auth's CLI (`npm run auth:generate`, which runs `npx auth generate`) into `migrations/0001_better_auth.sql`.

## Security review

| Area | Result |
| --- | --- |
| Token validation | A forged token and a token without our audience both get 401 (tested) |
| Redirect URIs | Matched exactly. Web apps need https. The MCP Inspector exception (`http://localhost:6274`) only applies while running on my PC (tested) |
| Secrets | `BETTER_AUTH_SECRET` lives in `.dev.vars` (git-ignored) locally and in `wrangler secret` online, a different value in each. Tests use their own fake secret |
| CSRF and cookies | The session cookie is `HttpOnly` and `SameSite=Lax`. A sign-in posted from another website gets 403 (tested) |
| CORS | **Fixed:** the browser preflight (`OPTIONS /mcp`) used to hit the token guard and get 401. Now allowed pages get a yes and other sites get 403 (tested) |
| CIMD fetcher | HTTPS only, refuses 301, 302, 303, 307 and 308, lets 304 Not Modified through, 5-second limit (a test for each) |
| Consent page | **Fixed:** it now shows where you'll be sent (for example `claude.ai`), because anyone can register an app with any name |

Known and accepted: open Dynamic Client Registration (the spec's fallback, with the consent page as the protection), and the "resources changed" notification reaching all listeners (it carries no note data).

## Problems I hit

- `ZodLazy is not a constructor` at startup: two copies of Zod (`zod` and `zod/v4`). Fixed with `"alias": { "zod/v4": "zod" }` in `wrangler.jsonc`.
- The first test timed out on Windows, because the Worker with Better Auth starts slower. I raised `testTimeout` to 30 seconds.
- My first `wrangler secret put` only uploaded one character (one `*`). I put it again and saw 64 stars.

## Files

- `src/index.ts`: routing, the notes tools, `whoami`, `list_company_members`, and the guard in front of `/mcp`
- `src/auth.ts`: Better Auth and its plugins
- `src/identity.ts`: turns a verified token into user, company and role
- `src/pages.ts`: the `/login` and `/consent` pages
- `src/cimd-fetch.ts`: the strict downloader for Client ID Metadata Documents
- `migrations/0001_better_auth.sql`: Better Auth's D1 tables
- `auth.config.ts`: used only by the Better Auth CLI to generate the tables
- `test/`: 38 tests (`notes`, `auth`, `isolation`, `security`, plus `helpers/sign-in.ts`, which signs a test user in the same way Claude does)
- `.dev.vars.example`: what goes in `.dev.vars` (never commit the real one)

## Run it locally

Run all commands from this folder (`step-04-auth`).

```powershell
npm install
Copy-Item .dev.vars.example .dev.vars
npx auth secret
```

Put the new secret in `.dev.vars`, then:

```powershell
npm run db:migrate:local
npm run dev
```

## Test it

```powershell
npm run typecheck
npm test
```

With `npm run dev` running, sign in for real with the MCP Inspector (`npx @modelcontextprotocol/inspector`, Streamable HTTP, `http://127.0.0.1:8787/mcp`, Connect), then run `whoami`.

## Deploy

```powershell
npm run db:migrate:remote
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy
```

## Claude and ChatGPT

- **Claude (claude.ai, December 2026):** "Add custom connector" detected OAuth and chose **Claude's OAuth client (CIMD)**. My sign-in page opened, I created an account and allowed access. Claude saved a Karachi Foods note and listed it. I turned off the Step 02 and 03 connectors first, because the tool names are the same. Screenshot: `claude.png`.
- **ChatGPT:** Developer mode, then a new connector with OAuth. I signed in with the **same account**, and "List my notes" showed the same Karachi Foods note I saved from Claude, because the notes belong to my user and company, not to the app. Screenshot: `chatgpt.png`.

## Practice questions

Practice: 1 B,2 C,3 D,4 A,5 B,6 C,7 A, 8 D, 9 D, 10 B

## Reflection

_(Write these three lines yourself, in your own words.)_

- What I learned:How Authorization works on MCP Server,Setup better Auth on cloudflare
- What was hard and how I got past it:it was overall totally new for me never done this before but with some study and help of claue i completed it
- What I will learn next on my own:I will learn database on my own from Agent Factory
