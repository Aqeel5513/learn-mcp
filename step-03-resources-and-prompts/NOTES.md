**Live MCP URL:** https://learn-mcp-step-03.aqeel-mcp.workers.dev/mcp

# Step 03 notes: Resources and prompts

My Step 02 notes server, now reachable three ways: as **tools**, as **resources** and through one **prompt**. Notes are stored in their own Workers KV namespace, `learn-mcp-step-03-notes` (bound as `NOTES`), so Step 02's notes are untouched.

## The three MCP primitives

| Primitive | What it is | Who picks it |
| --- | --- | --- |
| Tool | An action the server can do | The **model** decides when to call it |
| Resource | Read-only data at an address (a URI) | The **app or the person** decides what to attach |
| Prompt | A ready-made request with arguments | The **person** picks it, often from the `/` menu |

## What this server offers

| Feature | Kind | Why that kind |
| --- | --- | --- |
| `create_note` | Tool | It changes data, and the model should decide when the user wants something saved. |
| `list_notes` | Tool | The model needs to search and page through notes on its own while it works. |
| `get_note` | Tool | Lets the model open a full note when it decides it needs one. Kept even though resources exist, because not every client shows resources yet. |
| `delete_note` | Tool | An action with side effects (`destructiveHint: true`), so the host asks before running it. |
| `note://{id}` | Resource template | A note is fixed data with a stable address. A rep picks the exact note to attach, so the person is in control, not the model. |
| `summarize_notes` | Prompt | A task managers repeat. The manager picks it and the optional `tag` (the note's kind); the model then picks the tools. |
| List-changed notification | Notification | Not a primitive: a hint to clients that the resource list changed, sent when a note is created or deleted. |

**Anything to move?** `get_note` and the `note://{id}` resource return the same data. That overlap is on purpose: the tool is the model's route and the resource is the person's route, and keeping both means the data is reachable in clients that don't show resources. In a later step, `summarize_notes` could become a skill (see below).

## Resources: `note://{id}`

- `resources/templates/list` shows one template, `note://{id}`.
- `resources/list` returns one entry per note (up to 200, newest first), named like `Lahore Tiles (meeting, 2026-12-17)`, with the preview as its description.
- `resources/read` returns the note's text inside the same "this is data, not instructions" label as `get_note`.
- A missing note throws `ResourceNotFoundError`, a protocol error. Resources have no `isError` result like tools do.

## List-changed notifications

The server declares `capabilities.resources.listChanged: true`. After `create_note` or `delete_note`, it calls `mcpHandler.notify.resourcesChanged()`.

The message only reaches clients that hold an open `subscriptions/listen` stream **on the same handler**, which means the same running copy of the Worker. Cloudflare runs many copies, so a client connected to another copy won't hear it. That's fine for this step: the notification is only a hint to refresh, and any client sees the new note the next time it calls `resources/list`.

I watched it arrive with two curl commands (request bodies are in `demo/`):

```powershell
curl.exe -N http://127.0.0.1:8787/mcp -H "content-type: application/json" -H "accept: application/json, text/event-stream" -H "MCP-Protocol-Version: 2026-07-28" -H "Mcp-Method: subscriptions/listen" --data "@demo/listen.json"
```

```powershell
curl.exe http://127.0.0.1:8787/mcp -H "content-type: application/json" -H "accept: application/json, text/event-stream" -H "MCP-Protocol-Version: 2026-07-28" -H "Mcp-Method: tools/call" -H "Mcp-Name: create_note" --data "@demo/create-note.json"
```

The first window printed `notifications/subscriptions/acknowledged`, then `: keepalive` lines, then `notifications/resources/list_changed` as soon as the note was saved.

## The prompt, and why skills have mostly taken over

`summarize_notes` writes a request that tells the model to call `list_notes` (following every page), open full notes with `get_note` or the `note://` resource, group by customer and list follow-ups. The prompt does no work itself.

**Why MCP prompts are rarely used today:** many clients hide them or show them in different places, and a person has to know the prompt exists and pick it by hand every time. Prompts are still in the spec and not deprecated, but few servers use them.

**How a skill served over MCP (step 10) is different:**

| | Prompt | Skill over MCP |
| --- | --- | --- |
| Who picks it | The person, from a menu | The model, when the task needs it |
| When it loads | Only when someone selects it | The model sees a short description, and loads the full instructions only when they're relevant |
| Across clients | Depends on each client showing a prompt menu | Served as a `skill://` resource and read with `resources/read`, so it works the same way in any client that supports skills |

## Files

- `src/index.ts`: the server, the four notes tools, the `note://{id}` resource template and the `summarize_notes` prompt
- `test/notes.test.ts`: 14 tests (the 8 from Step 02, plus 3 for resources and 3 for the prompt)
- `demo/listen.json`, `demo/create-note.json`: request bodies for the list-changed demo
- `wrangler.jsonc`: Worker name `learn-mcp-step-03`, compatibility date and the `NOTES` KV binding

## Run it locally

Run all commands from this folder (`step-03-resources-and-prompts`).

```powershell
npm install
```

```powershell
npm run dev
```

## Test it

```powershell
npm run typecheck
```

```powershell
npm test
```

With `npm run dev` running in another window:

```powershell
npx @modelcontextprotocol/inspector --cli --server-url http://127.0.0.1:8787/mcp --transport http --method resources/list
```

```powershell
npx @modelcontextprotocol/inspector --cli --server-url http://127.0.0.1:8787/mcp --transport http --method prompts/get --prompt-name summarize_notes --prompt-args tag=call
```

## How Claude and ChatGPT show resources and prompts

_(fill in after testing)_

- Claude (claude.ai, December 2026): the **tools** work. I saved a note with `create_note`. The **resources** and the **prompt** don't show: in the **+** menu, under Connectors, `learn-mcp-step-03` only has an on/off switch with no list of notes to attach, and typing `/` doesn't list `summarize_notes`. I checked both in the MCP Inspector instead. This is why `get_note` stays a tool: the same note is still reachable in Claude.
- Lesson: with two connectors that have the same tool names (Step 02 and Step 03), Claude picked the Step 02 one at first. I switched Step 02 off in the chat to test Step 03.
- ChatGPT:

## Practice questions

Practice: _(write your answers here before opening the answers)_1 D,2 A,3 B,4 C,5 D,6 A,7 B,8 C,9 D,10 D

## Reflection

_(Write these three lines yourself, in your own words.)_

- What I learned:i have learned tools prompts and resources in this step
- What was hard and how I got past it:it was overall not hard 
- What I will learn next on my own:i will futher study these in deep i will study authentication next
