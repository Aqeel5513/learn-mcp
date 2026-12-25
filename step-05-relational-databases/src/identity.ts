// src/identity.ts: who is calling, worked out ONCE per /mcp request, from things we trust.
//
// - userId: the token's `sub` claim (Better Auth signed the token, and we checked it).
// - orgId:  the token's `org_id` claim, the company chosen when the person connected.
//           Never from a tool argument: the model could be tricked into sending another one.
// - role:   looked up in D1's member table on EVERY request, so if an admin removes or
//           demotes someone, it counts from their very next call, not when the token expires.

import type { AuthInfo } from "@modelcontextprotocol/server";

export type Role = "admin" | "member";

export type Identity = {
  userId: string;
  orgId: string;
  role: Role;
};

// Better Auth's organization plugin also knows an "owner" role. We treat it as admin.
function toRole(dbRole: string): Role | null {
  const roles = dbRole.split(",").map((r) => r.trim()); // a member can hold "member,admin"
  if (roles.includes("admin") || roles.includes("owner")) return "admin";
  if (roles.includes("member")) return "member";
  return null;
}

/** Reads the person's CURRENT role in the company from D1. Null means "not a member". */
export async function lookUpRole(db: D1Database, orgId: string, userId: string): Promise<Role | null> {
  const row = await db
    .prepare('SELECT role FROM "member" WHERE "organizationId" = ? AND "userId" = ? LIMIT 1')
    .bind(orgId, userId)
    .first<{ role: string }>();
  return row ? toRole(row.role) : null;
}

// We carry the identity to the tools inside the MCP SDK's AuthInfo, under `extra`.
// The SDK passes AuthInfo through untouched to the function that builds the server.
export function toAuthInfo(token: string, claims: Record<string, unknown>, identity: Identity): AuthInfo {
  return {
    token,
    clientId: String(claims.azp ?? claims.client_id ?? ""),
    scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    extra: { identity },
  };
}

export function identityFrom(authInfo: AuthInfo | undefined): Identity | undefined {
  return authInfo?.extra?.identity as Identity | undefined;
}

/** A JSON-RPC style 403: signed in, but not allowed (here: not a member of the token's company). */
export function forbidden(message: string): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32003, message } }), {
    status: 403,
    headers: { "content-type": "application/json" },
  });
}
