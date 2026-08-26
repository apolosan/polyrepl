# luarepl

pi coding agent extension that defines the `luarepl` tool as the **exclusive** action execution environment for the agent — a persistent Lua REPL with context-as-variable (RLM), print-gating, and active memory.

## Installation

```bash
bun install
bun run build
pi install .
```

## Usage by the LLM

```
luarepl({ code: "AGENT_STATE.total = 41", timeout_ms?: 60000 })
```

- State between turns: global table `AGENT_STATE` (automatic snapshot under `.agent/snapshots/`).
- Only `print`/`io.write`/`return` enter the context window (print-gating).
- Output truncated at 50KB / 2000 lines; the full version lands at `.agent/last-full-output.log`.
- Per-turn journal at `.agent/events.log`; auditable envelope `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]`.

## Lua interpreter

Runs the **pure** Lua interpreter in interactive mode (`-i`) — no rep.lua/luarepl (user decision, 2026-08-26). Automatic resolution to the latest stable version: `lua5.5 → lua5.4 → lua5.3 → lua5.2 → lua5.1 → lua`. Override via env `LUAREPL_LUA=/path/to/lua`.

## Development

| Command | Action |
|---|---|
| `bun run test` | vitest suite (unit + integration, real spawn) |
| `bunx tsc --noEmit` | lint |
| `bun run build` | build to `dist/` |
| `bunx pi -e ./dist/index.js --print "..."` | smoke |

Traceable requirements: [`tests/REQUIREMENTS.md`](tests/REQUIREMENTS.md). Project directives: [`AGENTS.md`](AGENTS.md).

## Versioning

Colocated repo (`jj git init --colocate`). The agent uses **jj** exclusively; `git` is the user's tool.

## Language

All authored content in this project (code, comments, docs, commit messages, envelopes) MUST be in American English (en-US). See AGENTS.md §Restriction 13.
