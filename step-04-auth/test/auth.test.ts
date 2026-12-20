// test/auth.test.ts: the sign-in rules around /mcp.
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { signUpAndGetToken } from "./helpers/sign-in";

// A tools/call request for whoami, with or without a token.
function whoamiRequest(token?: string): Request {
  const headers: Record<string, string> = {
    host: "localhost",
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": "tools/call",
    "Mcp-Name": "whoami",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request("http://localhost/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "whoami",
        arguments: {},
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

describe("discovery", () => {
  it("publishes protected-resource metadata that points to Better Auth", async () => {
    const res = await exports.default.fetch(new Request("http://localhost/.well-known/oauth-protected-resource/mcp"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { resource: string; authorization_servers: string[] };
    expect(body.resource).toBe("http://localhost/mcp");
    expect(body.authorization_servers).toEqual(["http://localhost/api/auth"]);
  });

  it("says it supports Client ID Metadata Documents", async () => {
    const res = await exports.default.fetch(new Request("http://localhost/.well-known/oauth-authorization-server/api/auth"));
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.client_id_metadata_document_supported).toBe(true);
    expect(body.code_challenge_methods_supported).toEqual(["S256"]);
  });
});

describe("the /mcp guard", () => {
  it("answers 401 with a pointer to the metadata when there is no token", async () => {
    const res = await exports.default.fetch(whoamiRequest());
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://localhost/.well-known/oauth-protected-resource/mcp"',
    );
  });

  it("answers 401 for a token that has been tampered with", async () => {
    const { token } = await signUpAndGetToken("tamper@example.com");
    const [header, payload, signature] = token.split(".");
    const forged = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    forged.org_id = "someone-elses-company";
    const forgedPayload = btoa(JSON.stringify(forged)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const res = await exports.default.fetch(whoamiRequest(`${header}.${forgedPayload}.${signature}`));
    expect(res.status).toBe(401);
  });

  it("tells the tools who is calling: user, company and role", async () => {
    const user = await signUpAndGetToken("amina@example.com");
    const res = await exports.default.fetch(whoamiRequest(user.token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { structuredContent: Record<string, string> } };
    // A first sign-in creates a personal company, with the user as its admin.
    expect(body.result.structuredContent).toEqual({ userId: user.userId, orgId: user.orgId, role: "admin" });
  });

  it("checks the role on every request: a removed member is refused at once", async () => {
    const user = await signUpAndGetToken("removed@example.com");
    expect((await exports.default.fetch(whoamiRequest(user.token))).status).toBe(200);

    // The admin removes them from the company. Their token hasn't expired...
    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?').bind(user.userId).run();

    // ...but the next call is refused, because the role is looked up in D1 every time.
    const res = await exports.default.fetch(whoamiRequest(user.token));
    expect(res.status).toBe(403);
  });
});
