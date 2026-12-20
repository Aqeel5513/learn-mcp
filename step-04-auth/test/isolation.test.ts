// test/isolation.test.ts: each person sees only their own notes, and roles are enforced.
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { signUpAndGetToken, type TestUser } from "./helpers/sign-in";

type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, any> };

let nextId = 1;

// Calls one tool as `user` (with their token).
async function callToolAs(user: TestUser, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const res = await exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        authorization: `Bearer ${user.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": name,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextId++,
        method: "tools/call",
        params: {
          name,
          arguments: args,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: ToolResult };
  return body.result;
}

// Two people, each signed in for the first time, so each has their own company.
let ali: TestUser;
let sara: TestUser;
beforeAll(async () => {
  ali = await signUpAndGetToken("ali@example.com", "Ali");
  sara = await signUpAndGetToken("sara@example.com", "Sara");
});

describe("tenant isolation: notes", () => {
  it("one user can't list, read or delete another user's note", async () => {
    const created = await callToolAs(ali, "create_note", { customer: "Karachi Foods", text: "Ali's secret deal", kind: "call" });
    const aliNoteId = created.structuredContent!.note.id as string;

    // Sara's list doesn't include it.
    const saraList = await callToolAs(sara, "list_notes", {});
    expect(JSON.stringify(saraList)).not.toContain("Ali's secret deal");

    // Even with the exact id, Sara can't open or delete it: her lookups only search HER prefix.
    const saraGet = await callToolAs(sara, "get_note", { id: aliNoteId });
    expect(saraGet.isError).toBe(true);
    expect(saraGet.content[0].text).toContain("No note has the id");
    const saraDelete = await callToolAs(sara, "delete_note", { id: aliNoteId });
    expect(saraDelete.isError).toBe(true);

    // Ali still has it.
    const aliGet = await callToolAs(ali, "get_note", { id: aliNoteId });
    expect(aliGet.isError).toBeFalsy();
    expect(aliGet.content.map((c) => c.text).join(" ")).toContain("Ali's secret deal");
  });

  it("stores notes under org:<orgId>:user:<userId>:note:<id>", async () => {
    const created = await callToolAs(sara, "create_note", { customer: "Lahore Tiles", text: "Sara's note" });
    const id = created.structuredContent!.note.id as string;
    const key = `org:${sara.orgId}:user:${sara.userId}:note:${id}`;
    expect(await env.NOTES.get(key)).not.toBeNull();
  });
});

describe("roles: list_company_members", () => {
  it("lets an admin list the people in their own company only", async () => {
    // Put Sara into Ali's company as a member (as if Ali had invited her).
    await env.AUTH_DB.prepare(
      'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
    )
      .bind(crypto.randomUUID(), ali.orgId, sara.userId, "member", Date.now())
      .run();

    const result = await callToolAs(ali, "list_company_members");
    expect(result.isError).toBeFalsy();
    const emails = (result.structuredContent!.members as { email: string }[]).map((m) => m.email).sort();
    expect(emails).toEqual(["ali@example.com", "sara@example.com"]);
  });

  it("refuses a member with a clear 403-style error", async () => {
    // Demote Sara in her own company. Her token didn't change: the role is read from D1 each time.
    await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?')
      .bind("member", sara.orgId, sara.userId)
      .run();

    const result = await callToolAs(sara, "list_company_members");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("403 Forbidden");
    expect(result.content[0].text).toContain('your role is "member"');
  });
});
