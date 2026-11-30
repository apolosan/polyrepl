# polyrepl

> pi extension: **polyglot REPL execution** (Lua + Python + JavaScript + Julia + Common Lisp + POSIX shell) with persistent agent state, print-gating, and episodic memory. Replaces granular tools — the agent's exclusive action surface. **JavaScript** runs via Node.js >= 18 (switch with `/polyrepl js on`); uses a child-process bridge (`src/js/bridge.mjs`, sentinel+nonce protocol, TLA support via `AsyncFunction`); zero new npm dependencies. **Shell (SHREPL)** runs a persistent `bash` (switch with `/polyrepl shell on`), keeps vars/functions/aliases/cwd across turns, snapshots `AGENT_STATE` to `.agent/snapshots/agent_state.sh`, strips secret env vars and gates destructive commands (`src/shell/bridge.mjs`).

## Overview

polyrepl provides the agent with a **persistent REPL** in one of six backends (POSIX shell, Lua, Python, JavaScript, Julia, Common Lisp). At any moment exactly one is active, controlled by the `/polyrepl` meta-command. **Lua is the shipped default on every platform** (RF-140, amended 2026-11-20: a fresh install lands in the Lua REPL, so a Lua 5.x interpreter must be on `PATH` — override with `LUAREPL_LUA`). Every other backend is one command away: `/polyrepl shell on`, `/polyrepl python on`, `/polyrepl lua on`, `/polyrepl julia on`, `/polyrepl lisp on`.

State (`AGENT_STATE`), the helper catalog, the journal, and the envelope contract are identical across all six backends.

## Installation

```bash
pi install npm:polyrepl          # from the registry (recommended)
```

From a checkout of this repository:

```bash
bun install && bun run build
pi install .
```

Runtime requirements — the package does not bundle interpreters:

| Backend | Needs |
|---|---|
| Lua (**default**) | a `lua5.x` binary on `PATH` (`LUAREPL_LUA` overrides) |
| Python | `python3` (3.11+) and `ipykernel` (`PYREPL_PYTHON` overrides) |
| JavaScript | Node.js ≥ 18 (`POLYREPL_NODE` overrides) |
| POSIX shell | `bash` |
| Julia / Common Lisp | provisioned automatically (next section) |

The unsupervised-learning pipeline also shells out to `python3`; without it the
pipeline stays idle instead of failing the turn. Only ONE backend is active at a
time, and a missing interpreter is reported as a one-line install hint (RF-08)
rather than a crash.

### Julia and SBCL toolchains (automatic)

Installing the package also provisions the interpreters required by `juliaRepl`/`sbclRepl`. Three fail-soft layers:

1. **`postinstall`** (best effort, only when npm runs lifecycle scripts): starts a detached background provisioning and returns immediately, so `pi install` never blocks on a download.
2. **Background bootstrap on `session_start`**: applies the recorded paths and keeps provisioning when needed. Opt out with `POLYREPL_AUTOINSTALL_BINARIES=0`.
3. **`/polyrepl binaries install|status`**: synchronous provisioning with progress, or a report of what is recorded.

The provisioner tries the system package manager first (`brew` on macOS, `apt-get`/`dnf`/`yum` as root on Linux, `juliaup` for Julia) and falls back to pinned official tarballs (Julia 1.10.10, SBCL 2.4.0). Toolchains live outside the project (`$XDG_DATA_HOME/polyrepl/toolchains`, `%LOCALAPPDATA%\polyrepl\toolchains` on Windows) and their absolute paths are recorded in `state.json` and exported as `POLYREPL_JULIA` / `POLYREPL_SBCL`.

| Variable | Effect |
|---|---|
| `POLYREPL_AUTOINSTALL_BINARIES=0` | Disable the background bootstrap (explicit install still works). |
| `POLYREPL_TOOLCHAIN_DIR` | Override the toolchain directory. |
| `POLYREPL_JULIA_URL` / `POLYREPL_SBCL_URL` | Override the pinned tarball URLs (mirrors/proxies). |
| `POLYREPL_JULIA` / `POLYREPL_SBCL` | Point at an existing interpreter (wins over everything). |

Windows has no official SBCL binary in this contract: `/polyrepl binaries status` reports it as failed with the precise reason instead of guessing.

### Claude Code plugin

The same engine also runs as a Claude Code plugin and shares `.agent/` state with the pi extension (details: `docs/CLAUDE_CODE_PLUGIN.md`).

```bash
bun run build:claude-plugin
claude plugin marketplace add ./
claude plugin install polyrepl@polyrepl
```
In Claude Code each polyrepl turn is drawn as one framed box per envelope section; `[INPUT]` is syntax-highlighted by the engine, `[RECOMMENDED_ACTIONS]` metric heads render as subtitles, and the model reads a compact copy without the user-facing narrative sections. Bare `/polyrepl` opens the same menu panel as pi.

### OpenCode plugin

The engine also runs as an OpenCode V2 plugin (server, TUI and RPC parts) sharing the same `.agent/` state (details: `docs/OPENCODE_PLUGIN.md`).

```bash
bun run build:opencode-plugin
cp -R plugin-opencode <project>/.opencode/plugins/polyrepl
```

## Quickstart

```
# In a pi session:
/polyrepl shell on           # switch to the shell REPL (the shipped default is Lua)
/polyrepl python on          # switch to the Python REPL
/polyrepl lua on             # switch to the Lua REPL
/polyrepl julia on           # switch to the Julia REPL
/polyrepl lisp on            # switch to the Common Lisp (SBCL) REPL

polyrepl({ code: "AGENT_STATE['counter'] = 41" })          # runs in the active backend
```

## Tools

Only ONE tool is registered: `polyrepl` (RF-99). The historical per-language tool names (`pyrepl`, `luarepl`, `jsrepl`, `shellrepl`, `juliaRepl`, `sbclRepl`) still exist as internal backend modules and are NOT registered with pi — the backend is selected ONLY by the persisted language hint set with `/polyrepl <lang> on` (RF-184: there is no per-call `language` argument).

### `polyrepl` — the single registered tool

```
polyrepl({
  code: "AGENT_STATE['counter'] = AGENT_STATE.get('counter', 0) + 1\nprint(AGENT_STATE['counter'])",
  timeout_ms: 15_000,
})
```

- `AGENT_STATE` persists across turns (dict / table / object / hash-table, per backend).
- Only printed output enters the context window (print-gating).
- Output truncated at 50KB / 2000 lines; full output lands at `.agent/last-full-output.log`.
- Per-turn journal at `.agent/events.log`; auditable envelope.

### Turn timeout

All six backends share one contract (PRE-3, RF-NARR-TOLERANCE-01): `timeout_ms` defaults to 120 000 ms and is clamped to [100, 1 800 000]. An unlabelled turn is bounded by the 60 s turn ceiling (the script gets at most 59.5 s); a `timeout_ms` above 60 000 is the explicit grant and is honored verbatim. The narrative sections (`[CONTEXT]`, `[SITUATION]`, `[REFLECTION]`) share a budget capped at 60 s (`POLYREPL_NARRATIVE_TOTAL_MS` may only lower it); the post-script part is re-anchored at script end, so a long labelled turn still gets its scored `[reinforcement]`.

## Native MCP surface

MCP servers configured in `.pi/mcp.json` are callable from every backend. Exactly ONE `tools/call` is allowed per `polyrepl` execution (RF-NMCP-020); discovery is free. A dispatch that failed before `tools/call` was sent (spawn, connect, `tools/list`) refunds the slot (RF-NMCP-028).

| Backend | Call | Discovery |
|---|---|---|
| Lua / Python | `mcp.call(server, tool, args)` | `mcp.servers()`, `mcp.tools(server)` |
| JavaScript | `await mcp.call(server, tool, args)` | `await mcp.servers()`, `await mcp.tools(server)` |
| Julia | `mcp.call(server, tool, args)` — `args` a JSON string, `Dict` or `NamedTuple` (legacy `mcp_call`) | `mcp.servers()`, `mcp.tools(server)` |
| Common Lisp | `(mcp:call server tool args)` — `args` a JSON string or hash-table, default `{}` (legacy `mcp-call`) | `(mcp:servers)`, `(mcp:tools server)` |
| Shell | `mcp_call server tool '<json>'` | `mcp_servers`, `mcp_tools server` |

Julia, Lisp and shell reach a per-project broker over a unix socket (token-authenticated), with a CLI fallback. Kill switches: `POLYREPL_MCP=0` disables native MCP; `POLYREPL_MCP_SOCKET=0` forces the CLI path.

### Lua backend

The default backend. `polyrepl({ code = "AGENT_STATE.total = 41" })` runs in a
persistent `lua -i` process; `AGENT_STATE` is a Lua table that survives turns.

### POSIX shell backend

```
/polyrepl shell on          # aliases: /polyrepl bash on, /polyrepl sh on
polyrepl({ code: "make -j4 2>&1 | tail -20", timeout_ms?: 10000 })
```

- Persistent `bash` subprocess: plain variables, functions, aliases (`expand_aliases`) and cwd survive across turns (RF-SH-011..014).
- `AGENT_STATE` is a bash associative array snapshotted via `declare -p` to `.agent/snapshots/agent_state.sh` after every turn and restored when bash respawns (RF-SH-010); `shopt` options and cwd round-trip too (audit P-08). It also joins the canonical cross-REPL map `.agent/snapshots/agent_state.json` (RF-XLANG-02): keys written by Lua/Python/JS/Julia/SBCL are injected before each turn (native values win) and the post-turn state is merged back, so `unset` in the shell also removes the key from the map (RF-XLANG-04).
- Parent env is sanitized (whitelist + secret regex; TOKEN/KEY/PASSWORD never reach bash, RF-SH-029) and destructive commands (`rm -rf`, `dd of=/dev/*`, `mkfs`, `find / -delete`, `shutil.rmtree('/')`, fork bombs) are blocked unless the user arms the one-shot approval with `/polyrepl unsafe` (or passes `unsafe_confirm: true` to the direct `shellrepl` tool) — RF-SH-020/021 + audit P-07).
- Full learner/JEV parity with the other backends: `[CONTEXT]`/`[SITUATION]`/`[RECOMMENDED_ACTIONS]`/`[LEARNING]`/`[REFLECTION]`, telemetry, pair recording and consolidation; shell failures (`command not found`, path/permission, syntax) classify as `DEGRADED`.
- Every turn is wrapped in a monotonic `MARK_<turn>_<pid>` sentinel; timeout/abort SIGTERM/SIGKILL the whole process group (RF-SH-018, P-05). Switching off returns to Lua (`COMPLEMENT_REPL.shell`).

## Cross-REPL AGENT_STATE sharing

All six runtimes exchange JSON-shaped values through the raw UTF-8 map `.agent/snapshots/agent_state.json` (RF-95/RF-200/RF-XLANG-01..04). Writers merge the latest map under the sibling `.lock` directory and replace it atomically (temp + rename, mode 0600); runtime-only values (functions, cycles, NaN/Infinity, depth > 32) are omitted and a corrupt map degrades to `{}`.

| Backend | Native snapshot | Mid-session refresh | Same-key precedence |
|---|---|---|---|
| Lua | `agent_state.lua` | respawn per turn (restore) | native > canonical |
| Python | `agent_state.py` | respawn per turn (restore) | native > canonical |
| JS | `agent_state.js` | pooled session: refresh before each turn (RF-XLANG-03) | canonical > native, live > canonical |
| Julia | canonical JSON only | pooled bridge: missing-key merge per frame (RF-XLANG-03) | local > canonical |
| SBCL | canonical JSON only | pooled bridge: missing-key merge per frame (RF-XLANG-03) | local > canonical |
| Shell | `agent_state.sh` | pooled session: injection before each turn (RF-XLANG-02) | native > canonical |

Invariants: disjoint keys are always preserved; a key dropped locally (`unset` in the shell) is removed from the canonical map by the shell bridge (other writers keep merge-only semantics); the [DUMP] section reports the canonical merge (`shared=<path> keys=N` or `shared=ERROR <reason>`) and merge failures are journaled (`shell_shared_state_merge_failed`).

## Cross-REPL helper parity

All six runtimes expose the same canonical helper catalog (`src/repl/helper-catalog.ts`, RF-HELPER-PARITY-01..08): `fs.read_file`, `fs.write_file`, `fs.ls`, `json.encode`, `json.decode`, `json.pretty`, `path.join`, `path.basename`, `path.dirname`, `sh.run`, `sh.has`, `crypto.sha256` and `crypto.random_uuid`. Lua/Python/JS use the `helpers.<pack>.<fn>` namespace; Julia aliases `PolyreplHelpers` as `helpers` in `Main`; SBCL defines dotted symbols plus the historical bare names; the shell bundle mirrors the Lua pack set (`fs`, `json`, `path`, `sh`, `state`, `time`, `sys`, `proc`, `bench`, `crypto`).

The native symbol per backend and the per-helper guarantees are recorded in **`docs/HELPERS_PARITY.md`**; `tests/unit/repl/helper-parity.test.ts` fails by name when any backend is missing a catalogued helper. Python packs whose optional third-party dependency is absent stay registered and degrade with a clear `RuntimeError` (`RF-HELPER-AVAIL`) instead of vanishing from `helpers.*`.

Every backend also exposes runtime discovery: `helpers.catalog` / `helpers.list [pack]` / `helpers.search <keyword>` / `helpers.help <name>` (Lua, Python, JS and Julia return values; SBCL and the POSIX shell print text). In SHREPL the discovery functions introspect the loaded `*.sh` packs at runtime — no host round trip.

## Web search (`web.search`, Lua helper)

`web.search(query, n)` needs **no installation and no key**: it fetches DuckDuckGo's HTML results through the
[Jina Reader](https://jina.ai/reader) proxy (`r.jina.ai`) with `curl`. Both are remote third-party services —
nothing of theirs is bundled or redistributed by polyrepl.

| Setting | Effect |
|---|---|
| *(nothing)* | Anonymous access. Jina documents ~20 requests/minute per IP without a key, and a keyless IP can be blocked for a while (the helper then answers `403`/`429` and says so). |
| `JINA_API_KEY=<key>` | Sent as `Authorization: Bearer <key>`; Jina then rate-limits per key instead of per IP. Create a key on jina.ai. |

Third-party terms (checked 2026-11-21, not legal advice — read the current texts before relying on them):
Jina states the Reader is free and keyless, and that its *free trial key* is for non-commercial use only; DuckDuckGo
has no official web-search API (its Instant Answer API is not a SERP), its Acceptable Use Policy applies, and its HTML
endpoint is unofficial and actively rate-limited. Use `web.search` for interactive agent work, keep volume low, and
use a paid search API (e.g. Brave Search API, which no longer offers a free tier to new users) for production or
commercial automation. The integration test `helpers-web-relevance` calls these services live, so it can fail while
they block your IP.

## The `/polyrepl` meta-command

| Subcommand | Effect |
|---|---|
| `/polyrepl` (no args) | Localized menu: version, live status, subdomain list. |
| `/polyrepl <lang> on\|off` | Switch the active backend: `lua`, `python`, `js` (`javascript`), `julia`, `lisp`, `shell` (`bash`, `sh`). Auto-exclusive. |
| `/polyrepl on\|off` | Add / remove the `polyrepl` tool itself (RF-189; lockout guard keeps a usable tool set). |
| `/polyrepl goal <TEXT>\|status\|clear` | Set, inspect or release the single ACTIVE GOAL that constrains every execution. |
| `/polyrepl builtin on\|off` | Restore / remove pi built-in tools. |
| `/polyrepl extension on\|off` | Restore / remove tools from other extensions/MCP. |
| `/polyrepl locale [<id>]` | List or switch the UI locale (`en-us`, `pt-br`). |
| `/polyrepl learning on\|off` \| `top-k <N>` \| `min-samples <N>` \| `mode <knn\|xmeans>` | Unsupervised learner (ON by default) and its knobs. |
| `/polyrepl reflection on\|off` | The `[REFLECTION]` section. |
| `/polyrepl strict-follow [reflection\|recommended_actions] on\|off` | Make the closing notice mandatory instead of advisory. |
| `/polyrepl libraries install\|status` | Synchronous library provisioning. |
| `/polyrepl binaries install\|status` | Synchronous Julia/SBCL toolchain provisioning. |
| `/polyrepl caps [learn\|json]` | Capability index. |
| `/polyrepl clm on\|off` | CLM learner flag. |
| `/polyrepl unsafe` | Arm ONE destructive turn (shell gate, `destructiveHint` MCP tools). |
| `/polyrepl probe narrative` | Run the narrative provider matrix and write `.agent/probe/<ts>.json`. |

Aliases: `on` ⇄ `activate`, `off` ⇄ `deactivate`. Authoritative inventory: `src/tools/builtin-toggle.ts`.

## Envelope (identical for all six backends)

```
[ENV]       lang=python py=<v> ipykernel=<v> jc=<v> zmq=<v> rep=<bridge>
            OR lua=<version> rep="<interp> -i" luarepl=<version>
[HELPERS]   one-shot helper catalog (re-armed on session_start / session_compact)
[STATE]     AGENT_STATE keys: <list> (N entries, AGENT_VERSION=<n>)
[INPUT]     <executed script>
[OUTPUT]    <stream + execute_result + error in arrival order>
[REFLECTION] execution reflection (sub-LLM generated or degradation notice)
[CONTEXT]   rolling session context — context_general only
[DUMP]      path=<abs> bytes=<n> keyCount=<k>  |  [DUMP][ERROR] <reason>
[END]
```

## Python REPL backend (M3b)

`pyrepl` spawns `bridge.py` — a thin ZeroMQ-aware Python bridge — which launches an `ipykernel` subprocess, signs the Jupyter connection file with `hmac-sha256`, and runs every user turn inside that kernel.

### Discovery (RF-79)

`PYREPL_PYTHON=/path/to/python` overrides the resolver. Otherwise the bridge looks for a `uv`-managed interpreter pinned in `src/python/requirements.txt`, then falls back to system `python3`. Hermetic CI: `PYREPL_UV_NO_DOWNLOAD=1` (refuse uv downloads).

### Wire protocol (RF-80)

- TS ↔ bridge: one hex-framed JSON command per physical line (`<<PYREPL:CMD:HEX>>`).
- bridge ↔ kernel: standard Jupyter `execute_request` / iopub.
- Each kernel turn is keyed by a fresh nonce; the bridge routes iopub messages back as `<<PYREPL:NONCE:MSG:HEX>>`, `<<PYREPL:NONCE:RET:HEX>>`, or `<<PYREPL:NONCE:OK>>`.

### State persistence

- `AGENT_STATE` survives across turns inside the kernel process (RF-82).
- `persistSnapshot()` writes `agent_state.py` (native repr) and optionally `agent_state.json` (canonical exchange, shared with the Lua backend). The host enforces `0600` on both files (RNF-24).
- On kernel restart the bridge emits `<<PYREPL:NOTICE:kernel restarted>>` (RF-86); the next turn restores `AGENT_STATE` from the most recent snapshot and prepends a `kernel restarted` notice.

### Errors

Classified as `[SYNTAX]` (SyntaxError / IndentationError / TabError) or `[RUNTIME]` (anything else), with the native traceback inlined.

### Caveats

- The first user turn after a kernel (re)start may take a few hundred milliseconds to warm the kernel; subsequent turns are sub-100 ms.
- `persistSnapshot()` against a freshly-active kernel may briefly time out at 60 s (open RF-82 follow-up).

## Lua REPL backend

`luarepl` spawns the pure Lua interpreter in `-i` mode with a per-turn sentinel-nonce protocol. `AGENT_STATE` is a Lua table; helpers live in `src/lua/helpers/*.lua`.

## Architecture

| Layer | File(s) |
|---|---|
| Tool definitions | `src/tools/{luarepl,pyrepl}.ts`, `src/tools/{builtin,extension,repl}-toggle.ts` |
| Backend seam (InterpreterBackend) | `src/repl/backend.ts` |
| Lua backend | `src/repl/backend-lua.ts` |
| Python/Jupyter backend | `src/repl/backend-python.ts`, `src/python/bridge.py` |
| Julia backend | `src/repl/julia-session.ts`, `src/julia/bridge.jl` |
| Common Lisp (SBCL) backend | `src/repl/sbcl-session.ts`, `src/sbcl/bridge.lisp` |
| Shell backend | `src/repl/backend-shell.ts`, `src/shell/bridge.mjs` |
| JavaScript backend (JSREPL) | `src/repl/backend-js.ts`, `src/js/bridge.mjs` (Node.js >= 18) |
| Session orchestrator | `src/repl/session.ts` |
| Wire codecs | `src/repl/protocol.ts` (Lua), `src/repl/jupyter-wire.ts` (Python) |
| Envelope + reflection + context | `src/repl/{envelope,reflection,context}.ts` |
| RLM (sub-LLM, chunking, JIT, memory) | `src/rlm/*.ts` |
| WASM core (pure domain, Rust) | `crates/polyrepl-core/` -> `assets/polyrepl_core.wasm`, bridged by `src/wasm/*.ts` |
| Output truncation (50KB/2000-line cap) | `src/repl/truncate.ts` |
| Entry point | `src/index.ts` (registers the `polyrepl` tool + the `/polyrepl` command) |
| Unsupervised learner | `src/python/learning/*.py` -> `.agent/learning/learning.sqlite` (the only store) |

### WASM core (ADR-0025)

The extension's PURE domain logic — the REPL framing protocol, the envelope builder,
the chunking strategies, the output truncation, the narrative fallback and the message catalogs — is compiled
from Rust to a `wasm32-unknown-unknown` module and shipped as `dist/polyrepl_core.wasm`.

| Property | Value |
|---|---|
| Host imports | **zero** (no WASI, no `wasmtime`, no runtime dependency) |
| Instantiation | 0.12 ms (plain `WebAssembly.instantiate`) |
| Conformance | 63 golden cases replayed by `cargo test` AND by the shipped binary |
| Fallback | the TypeScript implementation (the executable specification) |

The core is OPTIONAL: a missing or corrupt binary degrades to the TypeScript path
and the session never breaks. Consumers never need a compiler — the artifact is
committed and copied into `dist/` by the build.

## Development

| Command | Action |
|---|---|
| `bun run test` | vitest suite (unit + integration, real spawn) |
| `bunx tsc --noEmit` | lint (0 errors / 0 warnings gate) |
| `bun run build` | build to `dist/` (no Rust required) |
| `bun run build:wasm` | rebuild the WASM core (requires Rust; optional) |
| `bun run test:wasm` | the Rust core's own tests + the golden-corpus replay |
| `bun run gen:wasm-golden` | regenerate the golden-vector corpus from the TypeScript spec |
| `bun run bench:startup` | measure the extension's startup cost (pi A/B + `PI_TIMING`) |
| `bun run smoke` | smoke (`pi -e ./dist/index.js --print "smoke: list your tools"`) |
| `bun run bench` | OOLONG-lite benchmark |

Traceable requirements: [`tests/REQUIREMENTS.md`](tests/REQUIREMENTS.md). Project directives: [`AGENTS.md`](AGENTS.md).

## Versioning

Colocated repo (`jj git init --colocate`). The agent uses **jj** exclusively; `git` is the user's tool.

Current release: **1.0.3** (public API declared stable in 1.0.0) — see [CHANGELOG.md](CHANGELOG.md). The `package.json` version is the single source of truth (RF-96).

## Language

All authored content (code, comments, docs, commit messages, envelopes) MUST be in American English (en-US). See AGENTS.md Restriction 13.

## REPL Backends

`polyrepl` ships adapters for six REPL languages:

| Backend | Binary | Sentinel | State format |
|---|---|---|---|
| Shell | `bash` | `MARK_<turn>_<pid>` | `declare -p` snapshot → JSON |
| Lua | `lua` (any 5.x) | `<<LUAREPL:n:KIND:payload>>` | `AGENT_STATE={k=v,...}` |
| Python | `python3` (3.11+) | `<<PYREPL:n:KIND:payload>>` via ZMQ | JSON via `_pyrepl_state` |
| JavaScript | `node` (18+) | `<<JSREPL:n:KIND:payload>>` | JSON via `globalThis.AGENT_STATE` |
| Julia | `julia` (1.10+) | `<<JULIAREPL:n:KIND:payload>>` | `Dict{String,Any}` → JSON |
| SBCL (Common Lisp) | `sbcl` (2.4+) | `<<LISPREPL:n:KIND:payload>>` | `*agent-state*` hash-table → JSON |

All backends persist to the same canonical `AgentStateDocument` JSON in `.agent/agent_state.json` (see `src/repl/agent-state.ts`). The host invokes each REPL via `src/<lang>/bridge.<ext>` (e.g. `src/julia/bridge.jl`, `src/sbcl/bridge.lisp`).

Switch backends at runtime with:
- `/polyrepl lua on` / `off`
- `/polyrepl python on` / `off`
- `/polyrepl js on` / `off`
- `/polyrepl julia on` / `off`
- `/polyrepl lisp on` / `off`
- `/polyrepl shell on` / `off`

Note: Julia and SBCL are provisioned automatically (see Installation) or taken from `POLYREPL_JULIA` / `POLYREPL_SBCL` / `PATH`.
