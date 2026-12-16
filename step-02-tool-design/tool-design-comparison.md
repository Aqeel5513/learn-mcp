# Tool design: a bad tool vs a good one

The same job, saving a note about a customer, designed two ways:

- **Bad:** `do_stuff` in [`src/bad-tool.ts`](src/bad-tool.ts). It is not registered on the server; it exists only for this comparison.
- **Good:** `create_note` in [`src/index.ts`](src/index.ts).

The model never reads the code. It chooses and calls a tool only from its name, description and schema, so those are the tool's real interface.

| | Bad: `do_stuff` | Good: `create_note` | Why it matters |
|---|---|---|---|
| **Name** | `do_stuff` | `create_note` | Some clients (claude.ai among them) search tool names for the user's words. "note" matches "note that…"; nothing matches "do stuff". |
| **Description** | none | "Saves a new note about a customer… Use this when the user asks to note, log, save, record or remember something about a customer." | The description is a prompt: it tells the model *when* to call the tool. It also catches words that are not in the name, such as "log". |
| **Input schema** | `data: any` | `customer` (1–100 characters), `text` (1–2000 characters), `kind` (one of `call`, `meeting`, `email`, `other`) | A tight schema shows the model exactly what to send, and stops a bad call early with a clear reason. `any` accepts nonsense. |
| **Output** | `"ok"` | Short text with the new id, plus `structuredContent` that matches an `outputSchema` | The model gets the id it needs for `get_note` or `delete_note` later, and programs can read the data without cutting text apart. |
| **Annotations** | none | `readOnlyHint: false`, `destructiveHint: false` | Hosts use these labels to decide when to ask the user "Allow this?" before a call. |
| **Errors** | `"error"` | "customer is empty. Ask the user which customer the note is about." | A useful error says what went wrong and what to do next, so the model can recover by itself. |
| **Storage** | an array in the Worker's memory | Workers KV (`env.NOTES`) | Cloudflare runs many copies of a Worker. Memory belongs to one copy; KV is shared by all of them. |

## An example

The user says: *"Log that I met Sara from Lahore Textiles today."*

- **With `do_stuff`:** nothing in the name or the (missing) description connects "log" or "met Sara" to this tool. The model may answer without calling any tool, as ChatGPT did with `greet` in step 1. If it does call it, it might send `{ "data": "met Sara" }` and lose the customer's name. It gets back `"ok"`, with no id, so the note can never be found or deleted.
- **With `create_note`:** the description mentions "log" and "customer", so the model picks it. The schema leads it to send `customer: "Lahore Textiles"`, `kind: "meeting"` and the text. It gets back the new id, and can tell the user exactly what was saved.

## In one line

Good tools are called correctly more often because their names use the user's words, their descriptions say when to use them, their schemas say exactly what to send, and their results and errors tell the model what happened and what to do next.
