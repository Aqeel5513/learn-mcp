// src/index.ts: the entry point of our MCP server on Cloudflare Workers.

import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod"; // Zod describes what inputs a tool accepts.

// The "factory": a function that builds a brand new MCP server.
// The handler calls it once for EVERY request (the fresh paper cup),
// so nothing from one person's request can leak into another's.
function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });

  // ---------- Tool 1: greet ----------
  server.registerTool(
    "greet", // 1. the name Claude uses to call it
    {
      title: "Greet someone",
      // 2. the description: Claude reads this to decide WHEN to use the tool
      description:
        "Returns a friendly greeting for a person. Use this when the user asks to greet, welcome or say hello to someone by name.",
      // 3. the input schema: one required input called `name`, which is text
      inputSchema: z.object({
        name: z.string().min(1).describe("The name of the person to greet, e.g. Aqeel"),
      }),
    },
    // 4. the function that does the work. `{ name }` pulls the name out of the input.
    async ({ name }) => ({
      content: [{ type: "text", text: `Hello, ${name}! 👋 Welcome to your first MCP server.` }],
    }),
  );

  // ---------- Tool 2: get_time ----------
  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Returns the current date and time. Use this when the user asks what time or date it is, optionally in a specific place or timezone.",
      inputSchema: z.object({
        // .optional() means the caller may leave it out
        timezone: z
          .string()
          .optional()
          .describe("An IANA timezone name such as Asia/Karachi or Europe/London. Leave out for UTC."),
      }),
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC"; // ?? means: if timezone is missing, use "UTC"
      try {
        const time = new Date().toLocaleString("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        });
        return { content: [{ type: "text", text: `The time in ${zone} is ${time}.` }] };
      } catch {
        // An unknown timezone (like "Mars/Base") makes toLocaleString throw an error.
        // We tell the model what went wrong instead of crashing.
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown timezone "${zone}". Use an IANA name like Asia/Karachi.` }],
        };
      }
    },
  );

  return server;
}

// The handler is created ONCE, when the Worker starts.
// It holds no request data, only the recipe (createServer) above.
// By default it answers at the path /mcp.
const mcpHandler = createMcpHandler(createServer);

// Cloudflare calls fetch() for every incoming web request.
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return mcpHandler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
