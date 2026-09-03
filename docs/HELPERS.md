# Helpers — luarepl standard helper library

> Knowledge artifact for the AI agent invoking `luarepl`. Helpers are pre-built,
> 100% reusable pure-Lua functions injected into every session at spawn.
> **Prefer a helper over writing an ad-hoc script** whenever the task matches.

## Use-case catalog (brainstorm — complete enumeration)

| Pack | Use cases |
|------|-----------|
| `fs` | read file (full/head/tail/line range), write (atomic), append, exists/is_file/is_dir, mkdir -p, ls, find by glob, stat (size/mtime), grep file content, count lines, copy/move, guarded delete (project root only), temp file |
| `sh` | run command capturing stdout+exit code, capability detection (`sh.has("curl")`), getenv |
| `json` | decode (error-tolerant), encode (stable order), pretty print, read/write .json files |
| `web` | HTTP GET/POST via curl with timeout, download to file, web search (DuckDuckGo lite) → `{title,url,snippet}[]`, connectivity check |
| `mcp` | list configured servers (project `.pi/mcp.json` + global `~/.pi/agent/mcp.json`), list tools of a server, call a tool (one-shot stdio JSON-RPC bridge) |
| `text` | peek (first n lines + total), split lines, grep string with context, truncate with annotation, sorted table keys, table size, url encode/decode, hex |
| `state` | AGENT_STATE keys/get/set nested path, **mnemonic helpers (RF-100): `suggest_key` / `validate_key` / `set_smart` / `keys_detailed` / `describe` / `mnemonic_guidance` (12-48 chars, snake_case, ≥2 segments)**, append event to `.agent/events.log`, read log tail |
| `time` | ISO-8601 now, monotonic timer start/elapsed, bounded sleep, platform |
| `path` | join, dirname/basename, is_absolute, project_root, resolve under project root |
| `vcs` | `jj` wrappers: status/diff/log (agent-exclusive VCS — restriction 12) |
| `proc` | start background process (numeric pid), is_alive, kill/signal, list (pid+cmd), wait with timeout, sleep_ms |
| discovery | `helpers.list()`, `helpers.search(kw)`, `helpers.help(name)` |

## Contract (common framework)

- Every helper is registered via `helpers.register{ name=..., pack=..., summary=..., params={...}, fn=... }`.
- Uniform return: `(value, err)` — `err` is a string on failure, `nil` on success. Helpers NEVER throw across the dispatcher (`helpers.call` wraps with `pcall`).
- `helpers.call(name, args_table)` validates declared params before invoking.
- Environment-agnostic: pure Lua stdlib only; external capabilities (curl, jj, node) are detected at call time and reported as clear `err` when absent.
- Injected at every session spawn (same lifecycle as the preamble) — always available, including after crash/respawn.

## Quick reference for the agent

```lua
-- discover
for _, h in ipairs(helpers.list()) do print(h.name, h.summary) end
print(helpers.help("web.search"))

-- direct sugar: packs are also tables
local body, err = web.fetch("https://example.com")
local results, err = web.search("recursive language models")
local key = state.suggest_key({ title = "fix pyrepl preview header RF-93", prefix = "fix", rf = "RF-93" })
local ok, err = state.set_smart({ path = key, value = { title = "..." } })
local v = state.validate_key({ key = key })
local details = state.keys_detailed()
local ok, err = fs.write_file("notes/out.md", "# title\n")
local txt, err = fs.read_file("src/index.ts", { head = 40 })
local out, code = sh.run("jj st")
local tools, err = mcp.tools("vector-memory")
local res, err = mcp.call("vector-memory", "search_memories", { query = "...", intent = "fact_check", reason_for_search = "..." })

## See also

- `docs/LIBRARIES.md` — task-driven cookbook for the **Python** `libhub`
  helpers (parallel to this Lua helpers doc). Recipes organized by task, not
  by pack. Read this whenever you are about to invoke a `helpers.<pack>.*`
  in the Python REPL for the first time.

```

Full per-helper parameter docs: `helpers.help("<name>")` inside the REPL.
