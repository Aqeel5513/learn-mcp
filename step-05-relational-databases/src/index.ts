// src/index.ts: Step 05, Stockroom's sales server on Neon Postgres, behind sign-in.
// Everyone signs in (Better Auth, see src/auth.ts) and belongs to a company with a role.
// Sign-in data lives in D1 (env.AUTH_DB). Business data, the sales, lives in Neon Postgres
// (env.DATABASE_URL, see src/db.ts), in the 3NF tables made by db/migrations/.
//
// Five tools, all read-only:
//   describe_schema           the tables, columns, keys and links
//   answer_business_question  one of ten NAMED questions, each a fixed SQL query (src/sales.ts)
//   compare_designs           one question asked of the old flat sheet and the new tables
//   whoami                    who is signed in
//   list_company_members      the people in my company (admins only)
// The model never writes SQL, and every sales query is limited to the caller's company.

import { createMcpHandler } from "agents/mcp/server";
import { McpServer, type McpRequestContext } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { CONSENT_PATH, LOGIN_PATH, createAuth, mcpResourceUrl, type Auth } from "./auth";
import { withDb } from "./db";
import { forbidden, identityFrom, lookUpRole, toAuthInfo } from "./identity";
import { consentPage, loginPage } from "./pages";
import {
  COMPARISONS,
  COMPARISON_NAMES,
  QUESTIONS,
  QUESTION_NAMES,
  answerQuestion,
  compareDesigns,
  describeSchema,
  type Row,
} from "./sales";

// ---------- Small helpers ----------

// A short helper for "here is a text answer".
const textResult = (text: string) => ({ content: [{ type: "text" as const, text }] });

// Every error says (1) what went wrong and (2) what to do next.
// isError: true tells the host "this call failed", but it is a normal answer, not a crash.
const errorResult = (text: string) => ({ isError: true, ...textResult(text) });

// Used when Neon itself fails (a network hiccup, the database waking up).
const DB_UNAVAILABLE = "The sales database did not respond. Wait a moment, then try the same call again.";

// Shows rows as a small text table the model (and a person) can read, e.g.
//   product | units | revenue
//   Basmati Rice 5kg | 61 | 113550.00
function asTable(rows: Row[]): string {
  if (rows.length === 0) return "(no rows)";
  const columns = Object.keys(rows[0]);
  return [columns.join(" | "), ...rows.map((r) => columns.map((c) => String(r[c] ?? "")).join(" | "))].join("\n");
}

// Result tables in structuredContent: the column names, then each row as a list of texts,
//   { columns: ["product", "units"], rows: [["Basmati Rice 5kg", "28"], ...] }
// A fixed shape like this works in every client. (An object with "any columns" or a value
// that may be "text OR number" is flagged by the Inspector's schema-portability check,
// because some clients, ChatGPT among them, only accept fixed shapes with one type each.)
const tableShape = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) });
function toTable(rows: Row[]): z.infer<typeof tableShape> {
  const columns = rows.length ? Object.keys(rows[0]) : [];
  return { columns, rows: rows.map((r) => columns.map((c) => (r[c] === null ? "" : String(r[c])))) };
}

// Every tool here only reads, never changes anything, and talks only to our own database.
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// ---------- The server ----------

// The "factory": builds a brand new MCP server for every request (stateless, like step 1).
// ctx.authInfo is what our token check (at the bottom of this file) worked out:
// the caller's user id, company and role. Tools read it from `identity`.
function createServer(ctx: McpRequestContext): McpServer {
  const identity = identityFrom(ctx.authInfo);
  if (!identity) throw new Error("createServer was called without a signed-in user.");

  const server = new McpServer({ name: "learn-mcp-step-05", version: "1.0.0" });

  // ---------- Tool 1: describe_schema ----------
  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database",
      description:
        "Lists the sales database's tables with their purpose, columns, primary key and links (foreign keys). " +
        "Use this when the user asks how the data is organized, what tables exist, or how customers, orders " +
        "and products are connected, or before explaining the design.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        tables: z.array(
          z.object({
            table: z.string(),
            purpose: z.string(),
            columns: z.array(z.object({ name: z.string(), type: z.string(), required: z.boolean() })),
            primaryKey: z.string(),
            links: z.array(z.string()),
          }),
        ),
      }),
      annotations: READ_ONLY,
    },
    async () => {
      let tables;
      try {
        tables = await withDb(env, (db) => describeSchema(db), { readOnly: true });
      } catch (err) {
        console.error("describe_schema failed:", err);
        return errorResult(DB_UNAVAILABLE);
      }
      const text = tables
        .map(
          (t) =>
            `${t.table}: ${t.purpose}\n` +
            `  columns: ${t.columns.map((c) => `${c.name} (${c.type}${c.required ? "" : ", optional"})`).join(", ")}\n` +
            `  primary key: ${t.primaryKey}\n` +
            (t.links.length ? `  links: ${t.links.join("; ")}\n` : ""),
        )
        .join("\n");
      return {
        ...textResult(
          `The sales database is in third normal form: each fact is stored once, in the table it describes. ` +
            `Every key includes org_id (the company), so rows can only link to the same company's rows.\n\n${text}`,
        ),
        structuredContent: { tables },
      };
    },
  );

  // ---------- Tool 2: answer_business_question ----------
  // The question list doubles as the model's menu: each name comes with one line saying what it answers.
  const questionMenu = QUESTION_NAMES.map((n) => `${n}: ${QUESTIONS[n].description}`).join("; ");
  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a sales question",
      description:
        "Answers one of ten fixed questions about the signed-in company's sales, such as revenue by month, " +
        "top products or best customers. Pick the question that matches what the user asks. " +
        "Amounts are in Pakistani rupees. The questions: " +
        questionMenu,
      inputSchema: z.object({
        question: z.enum(QUESTION_NAMES).describe("Which question to answer (see the list in the description)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(5)
          .describe("For ranked questions (top, best, least, repeat): how many rows to return, 1 to 20"),
      }),
      outputSchema: z.object({ question: z.string(), result: tableShape }),
      annotations: READ_ONLY,
    },
    async ({ question, limit }) => {
      let rows;
      try {
        // identity.orgId comes from the token. The model can't choose another company.
        rows = await withDb(env, (db) => answerQuestion(db, identity.orgId, question, limit), { readOnly: true });
      } catch (err) {
        console.error("answer_business_question failed:", err);
        return errorResult(DB_UNAVAILABLE);
      }
      const intro =
        rows.length === 0
          ? "No rows. If the user expected sales here, their company may have no sales data yet."
          : `${QUESTIONS[question].description}:`;
      return { ...textResult(`${intro}\n${asTable(rows)}`), structuredContent: { question, result: toTable(rows) } };
    },
  );

  // ---------- Tool 3: compare_designs ----------
  const comparisonMenu = COMPARISON_NAMES.map((n) => `${n}: ${COMPARISONS[n].description}`).join("; ");
  server.registerTool(
    "compare_designs",
    {
      title: "Compare the old spreadsheet with the new design",
      description:
        "Asks the same question of the old flat sales spreadsheet (one row per order line, every detail repeated) " +
        "and of the new normalized tables, and shows the difference. Use this when the user asks why the old " +
        "spreadsheet was a problem, why a customer had two cities, or why normalization matters. The comparisons: " +
        comparisonMenu,
      inputSchema: z.object({
        comparison: z.enum(COMPARISON_NAMES).describe("Which comparison to run (see the list in the description)"),
      }),
      outputSchema: z.object({
        question: z.string(),
        flat: tableShape,
        normalized: tableShape,
        lesson: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async ({ comparison }) => {
      let result;
      try {
        result = await withDb(env, (db) => compareDesigns(db, identity.orgId, comparison), { readOnly: true });
      } catch (err) {
        console.error("compare_designs failed:", err);
        return errorResult(DB_UNAVAILABLE);
      }
      return {
        ...textResult(
          `${result.question}\n\nOld flat spreadsheet:\n${asTable(result.flat)}\n\n` +
            `New normalized tables:\n${asTable(result.normalized)}\n\nWhy: ${result.lesson}`,
        ),
        structuredContent: { ...result, flat: toTable(result.flat), normalized: toTable(result.normalized) },
      };
    },
  );

  // ---------- Tool 5: list_company_members (admins only) ----------
  server.registerTool(
    "list_company_members",
    {
      title: "List the people in my company",
      description:
        "Lists everyone in the signed-in user's company, with their name, email and role. " +
        "Only company admins may use it. Use this when an admin asks who is in their company or team.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        members: z.array(z.object({ name: z.string(), email: z.string(), role: z.string(), joinedAt: z.string() })),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      // The role check runs HERE, on every call. Hiding the tool from members wouldn't be
      // enough: anyone who knows its name can still call it.
      if (identity.role !== "admin") {
        return errorResult(
          `403 Forbidden: only company admins can list members, and your role is "${identity.role}". ` +
            "Tell the user to ask one of their company's admins.",
        );
      }
      // The company comes from the token, so an admin only ever sees their OWN company.
      const { results } = await env.AUTH_DB.prepare(
        `SELECT u."name" AS name, u."email" AS email, m."role" AS role, m."createdAt" AS joinedAt
           FROM "member" m JOIN "user" u ON u."id" = m."userId"
          WHERE m."organizationId" = ?
          ORDER BY m."createdAt"`,
      )
        .bind(identity.orgId)
        .all<{ name: string; email: string; role: string; joinedAt: string | number }>();
      const members = results.map((m) => ({ ...m, joinedAt: new Date(m.joinedAt).toISOString() }));
      const lines = members.map((m) => `- ${m.name} <${m.email}> (${m.role})`).join("\n");
      return { ...textResult(`Your company has ${members.length} member(s):\n${lines}`), structuredContent: { members } };
    },
  );

  // ---------- Tool 4: whoami ----------
  // Shows what the server knows about the caller. Handy to check that sign-in worked.
  server.registerTool(
    "whoami",
    {
      title: "Who am I signed in as?",
      description:
        "Shows the signed-in user's id, their company id and their role (admin or member). " +
        "Use this when the user asks who they are signed in as, or which company or role they have.",
      inputSchema: z.object({}),
      outputSchema: z.object({ userId: z.string(), orgId: z.string(), role: z.enum(["admin", "member"]) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => ({
      ...textResult(
        `You are signed in as user ${identity.userId}, in company ${identity.orgId}, with the role "${identity.role}".`,
      ),
      structuredContent: { ...identity },
    }),
  );

  return server;
}

// The handler is created ONCE, when the Worker starts. It holds no data, only the recipe above.
const mcpHandler = createMcpHandler(createServer);

// ---------- Sign-in (Better Auth) ----------

// Better Auth is set up the first time a request needs it, then reused by this copy
// of the Worker. BETTER_AUTH_URL and BETTER_AUTH_SECRET come from wrangler.jsonc "vars",
// .dev.vars on your PC, or Wrangler secrets once deployed.
let auth: Auth | undefined;
function getAuth(): Auth {
  auth ??= createAuth({
    database: env.AUTH_DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
  });
  return auth;
}

// ---------- The guard in front of /mcp ----------
//
// requireMcpAuth (from Better Auth's MCP package) does the token checks for us:
// - no token, or a broken/expired/forged one -> 401 with a WWW-Authenticate header that
//   points to /.well-known/oauth-protected-resource/mcp, so the client knows where to sign in
// - signature (with the keys at /api/auth/jwks), issuer, expiry and audience must all be
//   right. The audience must be OUR /mcp address, so a token for another server is refused.
// Only then does it call our function with the token's claims (what the token says).
async function protectedMcp(request: Request): Promise<Response> {
  const auth = getAuth();
  const guarded = requireMcpAuth(
    auth,
    async (req, claims) => {
      const userId = typeof claims.sub === "string" ? claims.sub : undefined;
      const orgId = typeof claims.org_id === "string" ? claims.org_id : undefined;
      if (!userId || !orgId) return forbidden("This token has no user or company. Reconnect the server to sign in again.");

      // The role comes from the database on every request, never from the token.
      const role = await lookUpRole(env.AUTH_DB, orgId, userId);
      if (!role) return forbidden("You are no longer a member of this company. Ask its admin to add you back.");

      const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      return mcpHandler.fetch(req, { authInfo: toAuthInfo(token, claims, { userId, orgId, role }) });
    },
    { resource: mcpResourceUrl(env.BETTER_AUTH_URL) },
  );
  return guarded(request);
}

// Cloudflare calls fetch() for every incoming web request. We send each one to the right place.
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);

    // 1. Better Auth's own routes (sign-in, tokens, keys) and the discovery files
    //    clients read to find out where to sign in (/.well-known/...).
    if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
      return getAuth().handler(request);
    }

    // 2. The two pages people see while connecting.
    if (pathname === LOGIN_PATH && request.method === "GET") return loginPage();
    if (pathname === CONSENT_PATH && request.method === "GET") return consentPage();

    // 3. /mcp: only with a valid token.
    //    A browser's CORS "preflight" (an OPTIONS request asking "may I call you from this
    //    page?") never carries a token, so it skips the guard. The MCP handler answers it,
    //    and it only says yes to pages on allowed origins (localhost or this workers.dev).
    if (pathname === "/mcp" && request.method === "OPTIONS") return mcpHandler(request, env, ctx);
    if (pathname === "/mcp") return protectedMcp(request);

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
