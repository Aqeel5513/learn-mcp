// src/bad-tool.ts: a DELIBERATELY BAD version of create_note, kept only for comparison.
// It is NOT registered in src/index.ts, so Claude and ChatGPT never see it.
// Read it next to create_note in index.ts, and see tool-design-comparison.md for why it is bad.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// ❌ Bad: notes kept in this copy's memory. Another copy of the Worker can't see them,
//    and they vanish whenever Cloudflare restarts the Worker.
const notes: unknown[] = [];

export function registerBadTool(server: McpServer): void {
  server.registerTool(
    // ❌ Bad name: no word a user would say ("note", "save", "log", "customer").
    "do_stuff",
    {
      // ❌ No title and no description: the model has to guess what this does and when to use it.
      // ❌ Loose schema: `data` can be ANYTHING (text, a number, an empty object...),
      //    so a wrong call is accepted instead of being stopped early with a clear reason.
      inputSchema: z.object({ data: z.any() }),
      // ❌ No outputSchema, so programs can't rely on the shape of the answer.
      // ❌ No annotations, so the host can't tell whether it only reads or can destroy data.
    },
    async ({ data }) => {
      try {
        notes.push(data);
        // ❌ "ok" says nothing: no id to read or delete the note later.
        return { content: [{ type: "text" as const, text: "ok" }] };
      } catch {
        // ❌ "error" says neither what went wrong nor what to do next.
        return { content: [{ type: "text" as const, text: "error" }] };
      }
    },
  );
}
