**Live MCP URL:** https://learn-mcp-step-02.aqeel-mcp.workers.dev/mcp

# Step 02 notes: Designing good tools

A notes toolset for Stockroom's sales reps, stored in Cloudflare Workers KV:

| Tool | What it does | Annotations |
| --- | --- | --- |
| `create_note` | Saves a note about a customer (`customer`, `text`, `kind`: call, meeting, email or other) | `readOnlyHint: false`, `destructiveHint: false` |
| `list_notes` | Lists notes newest first, as short previews, one page at a time (`customer` filter, `limit`, `cursor`) | `readOnlyHint: true` |
| `get_note` | Returns one note in full by its `id` | `readOnlyHint: true` |
| `delete_note` | Deletes one note by its `id` | `destructiveHint: true`, `idempotentHint: true` |

Every tool returns a short text summary **and** `structuredContent` that matches its `outputSchema`. Errors come back as `isError: true` results that say what went wrong and what to do next. Note text is labelled as data written by a user, not instructions.

## Files

- `src/index.ts`: the server and the four notes tools
- `src/bad-tool.ts`: a deliberately bad `do_stuff` tool, for comparison only (not registered)
- `tool-design-comparison.md`: why `create_note` gets called correctly more often than `do_stuff`
- `test/notes.test.ts`: 8 tests (create, list, get and delete; newest first; annotations; helpful errors; untrusted text)
- `wrangler.jsonc`: Worker name, entry file, compatibility date and the `NOTES` KV binding
- `package.json`, `tsconfig.json`, `vitest.config.ts`: libraries, scripts and settings

## Why KV and not memory

Cloudflare runs many copies of the Worker, so a note kept in one copy's memory is missing in another. Workers KV is shared by every copy. KV is eventually consistent: a new note can take up to a minute to appear in other locations, which is fine for notes.

## Run it locally

Run all commands from this folder (`step-02-tool-design`).

```powershell
npm install
npm run dev        # server at http://localhost:8787/mcp, with a local pretend KV
```

## Test it

```powershell
npm run typecheck  # wrangler types + tsc
npm test           # 8 tests
```

With `npm run dev` running in another window:

```powershell
npx @modelcontextprotocol/inspector --cli --server-url http://localhost:8787/mcp --transport http --method tools/list
npx @modelcontextprotocol/inspector --cli --server-url http://localhost:8787/mcp --transport http --method tools/call --tool-name create_note --tool-arg customer="Karachi Foods" --tool-arg text="Wants a price list on Friday" --tool-arg kind=call
```

## Deploy it

```powershell
npx wrangler kv namespace create learn-mcp-step-02-notes   # once; put the id in wrangler.jsonc
npm run deploy
```

## Testing tool selection

Prompts tried in Claude and ChatGPT, without naming any tool:

| Prompt | Expected tool | Claude | ChatGPT |
| --- | --- | --- | --- |
| Note that I called Ali at Karachi Foods, he wants a price list on Friday. | `create_note` | ✅ | ✅ |
| What notes do I have? | `list_notes` | ? | ? |
| Show me my notes about Karachi Foods. | `list_notes` (customer) | ? | ? |
| Open the full note about the price list. | `get_note` | ? | ? |
| Delete the Karachi Foods note. | `delete_note` (asks first) | ✅ asked which note first | ✅ asked which note first |

What I saw:

- Both apps picked `create_note` from the first prompt without being told the tool's name.
- When I asked to delete "the Karachi Foods note", both apps first listed the notes, found more than one, and asked me which one to delete before calling `delete_note`. Claude also said a deleted note can't be recovered: that is `destructiveHint: true` and the description ("only when the user clearly asks") working together.

Screenshots: `claude.png` (Claude asking which note to delete) and `chatgpt.png` (ChatGPT asking the same).

## Things I ran into

- The first `npm test` on Windows timed out at 5 seconds, so `vitest.config.ts` sets `testTimeout: 15000`.
- `npm install` skipped the install scripts until I ran `npm install-scripts approve workerd esbuild core-js-pure`.
- Typing two commands on one line named my KV namespace `learn-mcp-step-02-notescdcls`. One command per line.
- The local pretend KV ignores a bad `cursor`, but the real KV rejects it, so that error is handled in code but not tested.

## Practice

<!-- Answer the 10 README questions on your own, without AI, then fill in this line. -->
Practice: 1 B, 2 A, 3 B, 4 D, 5 D, 6 B, 7 B, 8 A, 9 D, 10 D

## Reflection

<!-- Three lines in your own words. -->
- What I learned: I have learned how tool design how tool design is important
- What was hard and how I got past it:deployment was difficult,but i got passed after saveral tries and with the help of claude
- What I will learn next on my own:i will study tool design from Agent Factory book
