# Step 00: Readiness check notes

## Tool versions

| Tool | Version |
| --- | --- |
| Node.js | v26.14.0 (updated from 24.11.1, which was older than 24.22.1) |
| npm | 11.21.3 |
| git | _(fill in from `git --version`)_ |
| Wrangler | 4.171.1 |

## The seven checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Fork and clone done; commit, tag and push pending | _(update after pushing step-00-done)_ |
| 2. The terminal | Yes | Learned that `$env:` variables only live in one PowerShell window |
| 3. Reading TypeScript | Passed with hints | To read: book 14.8 (async and await) |
| 4. HTTP, JSON and APIs | Yes | Used `Select-String` to find `default_branch` in a long JSON body |
| 5. SQL basics | Yes | None needed |
| 6. Keeping secrets safe | Yes | Learned: rotate a leaked key first, then clean up the commit |
| 7. Working with Claude in a Claude project | Yes | Installed the mcp-server-dev plugin; used build-mcp-server |

## Reflection

_(Write these three lines yourself, in your own words.)_

- - What I learned: environment variables only live in one terminal window, and I should rotate a leaked key first.
- What was hard and how I got past it: finding default_branch in the long JSON; I used Select-String.
- What I will learn next on my own: read book section 14.8 on async and await.