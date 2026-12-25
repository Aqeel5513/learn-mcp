// src/auth.ts: Better Auth, set up as the sign-in server ("ticket office") for our MCP server.
//
// Better Auth signs people in, keeps their accounts in D1, and hands out the access
// tokens that Claude and ChatGPT send with every /mcp request.
//
// This file has no Cloudflare imports on purpose: Better Auth's CLI (npx auth generate)
// loads it in plain Node to work out which database tables the plugins need.

import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "./cimd-fetch";

export type AuthConfig = {
  /** The D1 database (env.AUTH_DB). The CLI passes an empty in-memory SQLite instead. */
  database: D1Database | object;
  /** Where this Worker lives, e.g. https://learn-mcp-step-05.aqeel-mcp.workers.dev */
  baseURL: string;
  /** A long random string. Signs cookies and encrypts the token-signing keys. */
  secret: string;
};

// The page paths our Worker serves (see src/pages.ts).
export const LOGIN_PATH = "/login";
export const CONSENT_PATH = "/consent";

// True while the Worker runs on your PC (npm run dev), never once deployed.
export const isLocalDev = (baseURL: string) => /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(baseURL);

// The address of the MCP endpoint. Tokens are made for this exact address (their "audience").
export const mcpResourceUrl = (baseURL: string) => `${baseURL.replace(/\/$/, "")}/mcp`;

export function createAuth(config: AuthConfig) {
  // Creates a personal company and returns its id. Filled in at the bottom, once
  // `auth` exists, because the hook below needs auth.api to create a company.
  let createPersonalCompany: (userId: string, name: string) => Promise<string | undefined>;

  const auth = betterAuth({
    // Where Better Auth's own routes live: /api/auth/sign-in/email, /api/auth/oauth2/token, ...
    baseURL: config.baseURL,
    basePath: "/api/auth",
    secret: config.secret,

    // Better Auth talks to Cloudflare D1 directly: we just hand it the binding.
    // The `as never` is only because Better Auth and Cloudflare each ship their own
    // copy of the D1Database type; they describe the same object.
    database: config.database as never,

    // People sign up and sign in with an email and a password (your choice for this step).
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },

    plugins: [
      // jwt(): makes signed tokens (JWTs) and publishes the public keys at /api/auth/jwks,
      // so /mcp can check a token is genuine without asking the database every time.
      jwt(),

      // organization(): companies (tenants), their members and roles.
      organization({
        // Whoever creates a company becomes its admin (Better Auth's default is "owner").
        creatorRole: "admin",
      }),

      // mcp(): Better Auth becomes the OAuth server for MCP clients. It is built on the
      // oauthProvider() plugin, so we must NOT add oauthProvider() as well.
      mcp({
        // The MCP endpoint these tokens are for. Published in the discovery metadata and
        // written into every token as its audience, so a token for another server is refused.
        resource: mcpResourceUrl(config.baseURL),
        // Where to send someone who isn't signed in yet, and where they say "yes, allow".
        loginPage: LOGIN_PATH,
        consentPage: CONSENT_PATH,
        // The permissions a client can ask for. openid/profile/email say who you are;
        // offline_access lets Claude refresh the token instead of making you sign in again.
        scopes: ["openid", "profile", "email", "offline_access"],
        // Dynamic Client Registration (the older way, deprecated in the 2026-07-28 spec but
        // still allowed). Kept as a fallback for clients that don't support CIMD yet.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,

        // Web apps must use https redirect URLs. The one exception: while the server runs
        // on your PC, let the MCP Inspector (a web page at http://localhost:6274) sign in.
        // Online (an https BETTER_AUTH_URL) this always says no.
        allowInsecureRedirectUri: (url) =>
          isLocalDev(config.baseURL) && ["localhost", "127.0.0.1"].includes(url.hostname) && url.port === "6274",

        // After sign-in, which company is this connection for? We tie the consent (and so
        // the token) to the company that's active on the session. With one company per
        // person there's nothing to choose, so the page below is only a fallback.
        postLogin: {
          page: LOGIN_PATH,
          shouldRedirect: async ({ session }) => !session.activeOrganizationId,
          consentReferenceId: async ({ session }) => {
            const orgId = session.activeOrganizationId as string | null | undefined;
            if (!orgId) throw new Error("This account has no company yet.");
            return orgId;
          },
        },

        // Put the company into the access token as org_id. /mcp reads the company ONLY from
        // here (the verified token), never from anything a tool call sends.
        customAccessTokenClaims: async ({ referenceId }) => ({ org_id: referenceId }),
      }),

      // cimd(): Client ID Metadata Documents, the 2026-07-28 spec's preferred way for an app
      // to say who it is. Its client_id is a URL to a JSON file describing it.
      cimd({
        fetchClientMetadataResource, // our strict downloader (src/cimd-fetch.ts)
        metadataProfile: "mcp-2026-07-28", // apply the MCP spec's extra rules
      }),
    ],

    databaseHooks: {
      session: {
        create: {
          // Runs just before every new session (each sign-in) is saved.
          // 1. On a person's FIRST sign-in they have no company yet, so we create a
          //    personal company for them, with them as its admin.
          // 2. Then we make their company the session's active company, so the
          //    postLogin step above knows which company to put in the token.
          before: async (session, ctx) => {
            if (!ctx) return { data: session };
            const adapter = ctx.context.adapter;
            const membership = await adapter.findOne<{ organizationId: string }>({
              model: "member",
              where: [{ field: "userId", value: session.userId }],
            });
            let organizationId = membership?.organizationId;
            if (!organizationId) {
              const user = await ctx.context.internalAdapter.findUserById(session.userId);
              organizationId = await createPersonalCompany(
                session.userId,
                `${user?.name || user?.email || "My"}'s company`,
              );
            }
            return { data: { ...session, activeOrganizationId: organizationId ?? null } };
          },
        },
      },
    },
  });

  createPersonalCompany = async (userId, name) => {
    const company = await auth.api.createOrganization({
      body: { name, slug: `personal-${userId.toLowerCase()}`, userId },
    });
    return company?.id;
  };

  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
