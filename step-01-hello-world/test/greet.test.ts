// test/greet.test.ts: proves the server never mixes up two people's requests.
import { exports } from "cloudflare:workers"; // our Worker, loaded inside the test runtime
import { describe, expect, it } from "vitest";

// Builds one MCP "tools/call" request for the greet tool.
// The headers repeat what is in the body; the 2026-07-28 spec requires both to agree.
function greetRequest(id: number, name: string): Request {
  return new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      // The handler checks the Host header to block unexpected callers.
      // A real browser or client sets it automatically; in a test we set it ourselves.
      host: "localhost",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "greet",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name: "greet",
        arguments: { name },
        // Every request carries its own protocol version and client capabilities.
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

describe("greet", () => {
  it("keeps 20 concurrent requests separate", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Name${i + 1}`);

    // Send all 20 at the same moment. Promise.all waits until every reply is back.
    const responses = await Promise.all(
      names.map((name, i) => exports.default.fetch(greetRequest(i + 1, name))),
    );

    // Check each reply: right status, right id, and ITS OWN name in the greeting.
    for (const [i, response] of responses.entries()) {
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        id: number;
        result: { content: { type: string; text: string }[] };
      };
      expect(body.id).toBe(i + 1);
      expect(body.result.content[0].text).toBe(
        `Hello, ${names[i]}! 👋 Welcome to your first MCP server.`,
      );
    }
  });
});
