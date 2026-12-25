// test/helpers/mcp.ts: sends MCP requests to our Worker as a signed-in test user.
import { exports } from "cloudflare:workers"; // our Worker, loaded inside the test runtime
import { expect } from "vitest";
import type { TestUser } from "./sign-in";

export type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, any>;
};

let nextId = 1; // every JSON-RPC request needs its own id

/** Sends any MCP request (tools/call, tools/list, ...) and returns the raw JSON-RPC reply.
 *  The headers repeat what is in the body; the 2026-07-28 spec requires both to agree. */
export async function rpc(user: TestUser, method: string, params: Record<string, unknown> = {}, name?: string) {
  const headers: Record<string, string> = {
    host: "localhost", // the handler checks Host to block unexpected callers
    authorization: `Bearer ${user.token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
  };
  if (name) headers["Mcp-Name"] = name;
  const response = await exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextId++,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
  );
  expect(response.status).toBe(200);
  return (await response.json()) as { result?: any; error?: { code: number; message: string } };
}

/** Calls one tool as `user`. A protocol error (bad input) comes back as an isError result. */
export async function callToolAs(user: TestUser, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const body = await rpc(user, "tools/call", { name, arguments: args }, name);
  if (body.error) return { isError: true, content: [{ type: "text", text: body.error.message }] };
  return body.result as ToolResult;
}

/** Turns a tool's result table ({ columns, rows }) back into one object per row, for easy checks. */
export function tableRows(table: { columns: string[]; rows: string[][] }): Record<string, string>[] {
  return table.rows.map((row) => Object.fromEntries(table.columns.map((c, i) => [c, row[i]])));
}
