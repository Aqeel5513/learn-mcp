**Live MCP URL:** https://learn-mcp-step-01.aqeel-mcp.workers.dev/mcp

# Step 01 notes: Hello World MCP server

A tiny remote MCP server on Cloudflare Workers with two tools:

- `greet`: takes a `name` and returns a friendly greeting.
- `get_time`: takes an optional IANA `timezone` (like `Asia/Karachi`) and returns the current time. Without one, it uses UTC.

The server is stateless. `createMcpHandler` is created once when the Worker starts, and it calls `createServer()` to build a fresh `McpServer` for every request, so no request can see another's data.

## Files

- `src/index.ts`: the server and both tools
- `test/greet.test.ts`: sends 20 `greet` calls at once and checks each reply has its own name
- `wrangler.jsonc`: Worker name, entry file and compatibility date
- `package.json`, `tsconfig.json`, `vitest.config.ts`: libraries, scripts and settings

## Run it locally

Run all commands from this folder (`step-01-hello-world`).

```powershell
npm install
npm run dev        # server at http://localhost:8787/mcp
```

## Test it

```powershell
npm run typecheck  # wrangler types + tsc, no output = no mistakes
npm test           # the 20-concurrent-requests test
```

With `npm run dev` running in another window, call the tools with the MCP Inspector:

```powershell
npx @modelcontextprotocol/inspector --cli --server-url http://localhost:8787/mcp --transport http --method tools/list
npx @modelcontextprotocol/inspector --cli --server-url http://localhost:8787/mcp --transport http --method tools/call --tool-name greet --tool-arg name=Aqeel
```

## Deploy it

```powershell
npx wrangler login   # once per computer
npm run deploy
```

The MCP URL is the printed `workers.dev` address plus `/mcp`. To watch live requests: `npx wrangler tail`.

## Connect it

- **Claude:** Customize → Connectors → + Add → Add custom connector, paste the URL, sign-in method "No sign-in". In a chat: + → Connectors → switch it on.
- **ChatGPT:** Plugins → + → Add custom MCP server, paste the URL, authentication "No authentication", Create as a plugin, Install. In a chat, type `@` and pick it.

Screenshots: `claude.png` and `chatgpt.png`.

## Things I ran into

- Running `npm install` from the repo root fails: `package.json` is in `step-01-hello-world`.
- `wrangler types` crashed on Windows until the install scripts for `workerd` and `esbuild` were approved.
- `GET /mcp 405` in the logs is normal: a stateless server answers POST only.
- ChatGPT sometimes answers by itself without calling the tool. Selecting the plugin with `@` and asking for the tool's exact output made it call `greet`.

## Practice

<!-- Answer the 10 README questions on your own, without AI, then fill in this line. -->
Practice: 1 i have learned how to make mcp server _, 2the server deployment was difficult _, 3i will learn mcp apps _, 4 _, 5 _, 6 _, 7 _, 8 _, 9 _, 10 _

## Reflection

<!-- Three lines in your own words. -->
- What I learned:
- What was hard and how I got past it:
- What I will learn next on my own:
