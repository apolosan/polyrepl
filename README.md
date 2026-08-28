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


## Python REPL (M3b)

Switch the interpreter to a real Python kernel by passing `language: "python"` to the
tool. The extension spawns `bridge.py`, a thin ZeroMQ-aware Python bridge, which in
turn launches an `ipykernel` subprocess, signs the Jupyter connection file with
`hmac-sha256`, and runs every user turn inside that kernel.

```ts
luarepl({
  code: "AGENT_STATE['counter'] = AGENT_STATE.get('counter', 0) + 1\nprint(AGENT_STATE['counter'])",
  timeout_ms: 15_000,
})
```

### Discovery (RF-79)

`PYREPL_PYTHON=/path/to/python` overrides the resolver. Otherwise the bridge looks for
a `uv`-managed interpreter pinned in `src/python/requirements.txt`, and falls back to
the system `python3`. Hermetic CI sets `PYREPL_UV_NO_DOWNLOAD=1` to refuse uv downloads.

### Wire protocol (RF-80)

- TS ↔ bridge: one hex-framed JSON command per physical line (`<<PYREPL:CMD:HEX>>`).
- bridge ↔ kernel: standard Jupyter `execute_request` / iopub.
- Each kernel turn is keyed by a fresh nonce; the bridge routes iopub messages back as
  `<<PYREPL:NONCE:MSG:HEX>>`, `<<PYREPL:NONCE:RET:HEX>>`, or `<<PYREPL:NONCE:OK>>`.

### State persistence

- `AGENT_STATE` survives across turns inside the kernel process (RF-82).
- `persistSnapshot()` writes `agent_state.py` (native repr) and optionally
  `agent_state.json` (canonical exchange, shared with the Lua backend). The host
  enforces `0600` on both files (RNF-24).
- On kernel restart the bridge emits a `<<PYREPL:NOTICE:kernel restarted>>` frame
  (RF-86); the next turn restores `AGENT_STATE` from the most recent snapshot and
  prepends a `[notice] kernel restarted — AGENT_STATE restored from disk` line.

### Output envelope

```
[ENV] lang=python py=3.12.x kernel=<uuid> jc=<ver> zmq=<ver>
[STATE] AGENT_STATE keys: <list> (N entries, AGENT_VERSION=<n>)
[INPUT] <executed script>
[OUTPUT] <stream + execute_result + error in arrival order>
[DUMP] path=<abs> bytes=<n> keyCount=<k> | [DUMP][ERROR] <reason>
[END]
```

Errors are classified as `[SYNTAX]` (SyntaxError / IndentationError / TabError) or
`[RUNTIME]` (anything else), with the native traceback inlined.

### Caveats

- The first user turn after a kernel (re)start may take a few hundred milliseconds to
  warm the kernel; subsequent turns are sub-100 ms.
- `persistSnapshot()` against a kernel that has just executed a previous turn may
  currently time out at 60 s; this is the open RF-82 follow-up tracked in
  `tests/REQUIREMENTS.md`.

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
