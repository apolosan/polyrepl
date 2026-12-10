# polyrepl

> **One durable action surface for an AI coding agent: a persistent polyglot REPL, project-scoped state, per-turn narration, and a learner that feeds past experience back into the next decision.**

`polyrepl` is a [pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) extension that registers the tool `polyrepl` and the `/polyrepl` meta-command. The tool executes code in a **persistent REPL** running in one of six runtimes — POSIX shell, Lua, Python, JavaScript, Julia, or Common Lisp (SBCL) — and every call returns a structured envelope: the script, its output, the project's state, the model's reading of what just happened, and the strategies that worked in similar situations before.

The same engine also runs as a **Claude Code plugin** and an **OpenCode V2 plugin**, sharing the project's `.agent/` directory with the pi extension: state written in one host is visible in the other.

| Fact | Value |
|---|---|
| Runtime backends | 6 (shell, Lua, Python, JavaScript, Julia, SBCL) |
| Registered tools | `polyrepl` (the REPL) + 3 CLM tools (see [Tools](#tools)) |
| Commands | `/polyrepl`, `/clm` |
| Default backend | Lua (`DEFAULT_REPL`, `src/tools/repl-toggle.ts`) |
| Persistent state | `AGENT_STATE` + `.agent/snapshots/agent_state.json` |
| Learning store | `.agent/learning/learning.sqlite` |
| Version | 1.1.5 |

---

## When to use polyrepl — and when not to

**polyrepl is for complex, long-running work only.** It is the right surface when a task cannot be finished in one shot: multi-stage refactors, migrations, investigations, builds, benchmark loops, anything that needs a decision remembered across dozens of turns or several sessions, and anything where the context window would otherwise overflow.

**Simple tasks must not use it.** It is a comparatively heavy tool: it keeps an interpreter process alive, writes a journal entry per turn, spends model calls on the narrative sections, and (with the learner on) consolidates telemetry between turns. For a one-file read, a single `grep`, one shell command, or a trivial patch, that overhead is pure waste — the harness's own built-in tools are faster, cheaper, and just as correct.

| Use polyrepl when | Do not use polyrepl when |
|---|---|
| The work spans many turns, phases, or sessions | The request is a single action (read, edit, search, one command) |
| State must survive between turns (`AGENT_STATE`) | Nothing has to be remembered after the reply |
| The task needs real computation (data, parsing, benchmarks, builds) | The answer is a short explanation or a two-line change |
| The same class of action repeats, so past experience pays off | The task is a one-off with no follow-up |
| The input is too large for the context window | The input is a sentence |
| A cheap/small model needs scaffolding to do complex work | You are already inside a purpose-built tool that does the job |

Rule of thumb: if you would not open a terminal to do it, do not open a REPL for it either.

---

## Built for small models and low-cost projects

polyrepl was designed so that a **weaker, cheaper model can attempt work normally reserved for a frontier model**. The extension supplies the scaffolding the model would otherwise have to invent every turn:

- **Print-gating** — only what the program prints enters the context. The model inspects large data by `type()`, length, and slices instead of pasting it.
- **A stable helper catalog** (`fs`, `json`, `path`, `sh`, `crypto`, plus runtime discovery) with the same names in all six runtimes, so a small model does not have to rediscover an API per language.
- **Guard rails** — output caps (50 KB / 2000 lines), per-turn timeouts, sanitized environment, destructive-command approval.
- **Narration** — the runtime tells the model (and the user) what just happened, in prose, instead of leaving it to infer from raw bytes.
- **Recommendations** — past successful strategies for the current situation are handed to the model *before* it plans the turn.
- **No infrastructure bill** — no GPU, no vector database service, no hosted memory. State is files under `.agent/`; the learner is CPU-only Python.

The cheapest correct model plus this scaffold routinely beats an expensive model flailing at raw tools, because the hard part of agentic coding is not the token generation — it is knowing what happened and what to do next.

---

## Every turn explains itself

Each `polyrepl` call produces one **envelope** rendered in the TUI and mirrored to the model. It is deliberately redundant with the raw output: the raw output says *what happened*; the envelope says *what it means*.

```
[ENV]        turn=#41 locale=en-us clm=on learning=on/knn strict-follow=off async=off goal=off
             lang=lua lua=5.5.1 rep="lua5.5 -i" polyrepl=1.1.5
[MCP]        (conditional) native MCP surface state
[HELPERS]    one-shot helper catalog
[SITUATION]  what the execution environment was — model-written
[LEARNING]   learner status, read before the model plans
[STATE]      AGENT_STATE keys: [...] (n entries, AGENT_VERSION=k)
[QUEUE]      (conditional) async job lane
[INPUT]      the script, syntax-highlighted in the active language
[RECOMMENDED_ACTIONS]  past strategies for similar (environment, action) pairs
[OUTPUT]     stdout + result + error, in arrival order
[REFLECTION] what this turn did, and why it failed if it failed
[CONTEXT]    the action interpreted in natural language
[MEMORY]     (conditional) answer to `memory_query`
[GOAL]       (conditional) the active goal
[CLM]        (conditional) the session's context index
[END]
```

So the user watching the session sees, in the same frame, the code, the result, and the model's explicit interpretation of both — not a wall of untranslated bytes. `[REFLECTION]` and `[CONTEXT]` are the sections that carry that interpretation; `[RECOMMENDED_ACTIONS]` carries the accumulated experience. Under a non-English UI locale (`/polyrepl locale pt-br`) the labels and the narrative prose follow the locale.

---

## One project state, six runtimes

`AGENT_STATE` is the agent's working memory for the project. It is a table/dict/object/hash-table in the active runtime, and it is **persisted and shared**, not trapped in one interpreter:

| Layer | Location |
|---|---|
| Native per-runtime snapshot | `.agent/snapshots/agent_state.{lua,py,js,sh}` |
| Canonical cross-runtime map | `.agent/snapshots/agent_state.json` |
| Journal (append-only) | `.agent/events.log` |

Switch runtimes with `/polyrepl python on` and the keys written by Lua are there. JSON-shaped values round-trip through the canonical map — written under a lock, replaced atomically, mode `0600`; functions, cycles, `NaN`, and depth > 32 are omitted instead of corrupting the map. Resolution order differs by backend (native wins in Lua/Python/shell; canonical wins for missing keys in JS/Julia/SBCL), but the invariant is stable: **disjoint keys are always preserved, and a dropped key is dropped everywhere the writer owns it.**

Pick the runtime that suits the job — shell for the system, Python for data and libraries, Lua for speed and a minimal footprint, Julia for numerics, SBCL for symbolic work, JavaScript for the Node ecosystem — and the tool carries the state, the journal, the helpers, and the envelope across the switch. There is no per-language tool to learn: the tool name stays `polyrepl`, and only the backend underneath changes.

---

## It learns from the project's own history

With the learner on (the default), every turn records telemetry: what was attempted, in what environment, how it scored. Between turns a small pipeline embeds that history, clusters it, and stores `(environment, action, score)` pairs in `.agent/learning/learning.sqlite`. On the next similar situation, the stored **action narratives** that previously scored well are rendered as `[RECOMMENDED_ACTIONS]` — before the model plans, not after it fails.

- **Cheap by construction.** A numpy autoencoder and a k-NN / X-Means clustering pass. It runs on any CPU, uses no GPU, downloads no model, and calls no external service. When numpy or `python3` is absent the pipeline stays idle instead of failing the turn.
- **Unsupervised.** No labels, no reward model, no human annotation: the `[reinforcement]` score the harness already computes is the only signal.
- **Scoped to the project.** The database lives in `.agent/`; nothing leaves the machine.
- **Knobs.** `/polyrepl learning on|off`, `top-k <N>`, `min-samples <N>`, `mode <knn|xmeans>`, `weights <s> <t> <si>`. `strict-follow recommended_actions on` turns the advisory list into a mandatory strategy to adopt.

The practical effect: the project gets better at *this project* the longer it is worked on, and the improvement costs nothing per turn.

---

## RLM and CLM — two state-of-the-art techniques, used natively

polyrepl builds on two published research lines rather than on ad-hoc prompting.

### RLM — deep, guided reflection on the current action

> Alex L. Zhang, Tim Kraska, Omar Khattab. **Recursive Language Models.** arXiv:[2512.24601](https://arxiv.org/abs/2512.24601) (2025).

RLM treats the prompt as part of an external environment: the model programmatically examines, decomposes, and recursively calls itself over pieces of it, and can therefore reason over inputs far larger than its window. polyrepl applies that paradigm to the turn itself — `[REFLECTION]`, `[CONTEXT]`, and `[SITUATION]` are produced by recursive sub-LLM calls over the turn's own material (instruction, script, output, state delta, environment), under explicit deadline and lease budgets so a slow provider degrades to a notice instead of stalling the session. The result is the analytical, guided reading of the current action that makes `[CONTEXT]` worth reading.

### CLM — the model edits its own context window

> Rulin Shao et al. **Context Language Models.** arXiv:[2609.37725](https://arxiv.org/abs/2609.37725) (2026). Implementation lineage: [`pi-clm`](https://github.com/lolipopshock/pi-clm) (`@lolipopshock/pi-clm`).

A CLM mirrors the next request's context to a file the model can edit with ordinary tools; the edited version becomes the next input. Context management stops being "hope the truncation kept the right part" and becomes an explicit, inspectable edit. polyrepl implements this natively (`src/clm/`, tools `live_context`, `live_context_annotate`, `live_context_recall`, command `/clm`, `[CLM]` envelope section, `/polyrepl clm on|off`), and **yields the whole domain when the upstream `pi-clm` extension is installed** — the two never register conflicting tools. Escape hatch: `POLYREPL_CLM_PROVIDER=auto|polyrepl|pi-clm`.

The payoff is the one the papers predict: fewer hallucinations and fewer failures caused by dropping relevant information mid-session, because the window is curated per turn instead of truncated blindly.

---

## Installation

```bash
pi install npm:@apolosan/polyrepl # from the registry (recommended)
```

From a checkout:

```bash
bun install && bun run build
pi install .
```

The package does not bundle interpreters. Only the backend you select has to exist, and a missing one is a one-line install hint, never a crash.

| Backend | Requires |
|---|---|
| Lua (**default**) | a `lua5.x` binary on `PATH` (`LUAREPL_LUA` overrides) |
| Python | `python3` ≥ 3.11 and `ipykernel` (`PYREPL_PYTHON` overrides) |
| JavaScript | Node.js ≥ 18 (`POLYREPL_NODE` overrides) |
| POSIX shell | `bash` |
| Julia / SBCL | provisioned automatically (below) |

The learner shells out to `python3`; without it the pipeline stays idle.

### Julia and SBCL toolchains

Installing also provisions the Julia and SBCL interpreters, fail-soft, in three layers:

1. `postinstall` — a **detached** best-effort bootstrap; `pi install` never blocks on a download.
2. `session_start` — applies recorded paths and resumes provisioning. Opt out with `POLYREPL_AUTOINSTALL_BINARIES=0`.
3. `/polyrepl binaries install|status` — **synchronous** provisioning with progress, or a report.

The provisioner prefers the system package manager (`brew`, `apt-get`/`dnf`/`yum` as root, `juliaup`) and falls back to pinned official tarballs (Julia 1.10.10, SBCL 2.4.0). Toolchains live outside the project (`$XDG_DATA_HOME/polyrepl/toolchains`) and their paths are exported as `POLYREPL_JULIA` / `POLYREPL_SBCL`.

| Variable | Effect |
|---|---|
| `POLYREPL_AUTOINSTALL_BINARIES=0` | Disable the background bootstrap |
| `POLYREPL_TOOLCHAIN_DIR` | Override the toolchain directory |
| `POLYREPL_JULIA_URL` / `POLYREPL_SBCL_URL` | Override the pinned tarball URLs |
| `POLYREPL_JULIA` / `POLYREPL_SBCL` | Use an existing interpreter (wins over everything) |

Windows has no official SBCL binary in this contract: `binaries status` reports the precise reason instead of guessing.

### Claude Code and OpenCode

Both hosts run the same engine over an `ExtensionAPI` shim and share `.agent/` with pi.

```bash
bun run build:claude-plugin
claude plugin marketplace add ./
claude plugin install polyrepl@polyrepl
```

```bash
bun run build:opencode-plugin
cp -R plugin-opencode <project>/.opencode/plugins/polyrepl
```

In Claude Code each turn is drawn as one framed box per envelope section, `[INPUT]` is syntax-highlighted by the engine, and the model reads a compact copy without the user-facing narrative blocks. Bare `/polyrepl` opens the same menu panel as in pi.

---

## Quickstart

```
/polyrepl lua on        # default; also: python | js | julia | lisp | shell
/polyrepl goal "port the ingestion pipeline to streaming"       # pins the objective
polyrepl({ code: "AGENT_STATE['counter'] = (AGENT_STATE['counter'] or 0) + 1\nprint(AGENT_STATE['counter'])" })
```

The next turn, in any backend, still sees `counter`.

---

## Tools

### `polyrepl` — the REPL

```
polyrepl({
  code: "local rows = read_rows('data.csv')\nprint(#rows)",
  timeout_ms: 15_000,
  memory_query: "what did we decide about the CSV dialect?",
})
```

| Parameter | Meaning |
|---|---|
| `code` | Script executed on the **active** backend |
| `timeout_ms` | Per-turn timeout in ms. Default 120 000; clamped to [100, 1 800 000]. An unlabelled turn is bounded by the 60 s ceiling; a value above 60 000 is an explicit grant and is honoured |
| `memory_query` | ≤ 500 chars. A question about anything in the stored memory; answered in `[MEMORY]` on the same turn |

There is no `language` parameter. The backend is decided **exclusively** by the persisted hint written by `/polyrepl <lang> on` (RF-184) — no content sniffing, no per-call override. Sending Lua to a Python-active REPL is a syntax error, by design.

Output is truncated at 50 KB / 2000 lines; the complete output is written to `.agent/last-full-output.log`.

### CLM tools

Registered only when polyrepl owns the CLM domain (i.e. `pi-clm` is not installed): `live_context`, `live_context_annotate`, `live_context_recall`.

---

## The `/polyrepl` meta-command

| Subcommand | Effect |
|---|---|
| `/polyrepl` | Localized menu: version, live status, subdomains |
| `/polyrepl lua\|python\|js\|julia\|lisp\|shell on\|off` | Switch the active backend (auto-exclusive) |
| `/polyrepl on\|off` | Add / remove the `polyrepl` tool itself (lockout guard keeps a usable tool set) |
| `/polyrepl goal <text>\|status\|clear` | Set, inspect, release the active goal that constrains every execution |
| `/polyrepl builtin on\|off` | Restore / remove pi built-in tools |
| `/polyrepl extension on\|off` | Restore / remove tools from other extensions/MCP |
| `/polyrepl locale [en-us\|pt-br]` | List or switch the UI locale |
| `/polyrepl learning on\|off` \| `top-k <N>` \| `min-samples <N>` \| `mode <knn\|xmeans>` \| `weights <s> <t> <si>` | Learner and its knobs |
| `/polyrepl reflection on\|off` | The `[REFLECTION]` section |
| `/polyrepl async on\|off` | 40 s window + job lane for long scripts |
| `/polyrepl strict-follow [reflection\|recommended_actions] on\|off` | Make the closing notice mandatory instead of advisory |
| `/polyrepl libraries install\|status` | Synchronous library provisioning |
| `/polyrepl binaries install\|status` | Synchronous Julia/SBCL toolchain provisioning |
| `/polyrepl caps [learn\|json]` | Capability index |
| `/polyrepl clm on\|off` | CLM flag |
| `/polyrepl unsafe` | Arm ONE destructive turn (shell gate, `destructiveHint` MCP tools) |
| `/polyrepl probe narrative` | Run the narrative provider matrix, write `.agent/probe/<ts>.json` |

`on` ⇄ `activate`, `off` ⇄ `deactivate`. Authoritative router: `src/tools/builtin-toggle.ts`.

---

## Backends

| Backend | Binary | Sentinel | Native state |
|---|---|---|---|
| POSIX shell | `bash` | `MARK_<turn>_<pid>` | bash associative array → `declare -p` |
| Lua | `lua` 5.x | `<<LUAREPL:n:KIND:payload>>` | Lua table |
| Python | `python3` ≥ 3.11 + `ipykernel` | `<<PYREPL:n:KIND:payload>>` over ZMQ | kernel global dict |
| JavaScript | `node` ≥ 18 | `<<JSREPL:n:KIND:payload>>` | `globalThis.AGENT_STATE` |
| Julia | `julia` ≥ 1.10 | `<<JULIAREPL:n:KIND:payload>>` | `Dict{String,Any}` |
| Common Lisp | `sbcl` ≥ 2.4 | `<<LISPREPL:n:KIND:payload>>` | `*agent-state*` hash-table |

All six share one turn pipeline (`src/tools/turn-pipeline.ts`) and the same envelope, helper catalog, journal, learner, and state contract. Timeout and abort SIGTERM/SIGKILL the whole process group.

### Cross-runtime helpers

The canonical catalog (`src/repl/helper-catalog.ts`) is identical in all six runtimes: `fs.read_file`, `fs.write_file`, `fs.ls`, `json.encode`, `json.decode`, `json.pretty`, `path.join`, `path.basename`, `path.dirname`, `sh.run`, `sh.has`, `crypto.sha256`, `crypto.random_uuid`. Lua/Python/JS expose them as `helpers.<pack>.<fn>`; Julia aliases `PolyreplHelpers` as `helpers`; SBCL defines dotted symbols plus the historical bare names; the shell bundle mirrors the pack set (`fs`, `json`, `path`, `sh`, `state`, `time`, `sys`, `proc`, `bench`, `crypto`). All six also expose runtime discovery: `helpers.catalog`, `helpers.list [pack]`, `helpers.search <kw>`, `helpers.help <name>`.

A pack whose optional dependency is missing stays registered and raises a clear error instead of vanishing.

### Native MCP

MCP servers configured in `.pi/mcp.json` are callable from every backend. Exactly **one** `tools/call` per `polyrepl` execution (discovery is free; a dispatch that fails before sending the call refunds the slot).

| Backend | Call |
|---|---|
| Lua / Python | `mcp.call(server, tool, args)` |
| JavaScript | `await mcp.call(server, tool, args)` |
| Julia | `mcp.call(server, tool, args)` — JSON string, `Dict` or `NamedTuple` |
| Common Lisp | `(mcp:call server tool args)` |
| Shell | `mcp_call server tool '<json>'` |

Julia, Lisp and shell reach a per-project broker over a token-authenticated unix socket, with a CLI fallback. Kill switches: `POLYREPL_MCP=0`, `POLYREPL_MCP_SOCKET=0`.

### `web.search`

`web.search(query, n)` needs no install and no key: it fetches DuckDuckGo HTML results through the [Jina Reader](https://jina.ai/reader) proxy (`r.jina.ai`) with `curl`. Both are third-party remote services — nothing of theirs is bundled. Anonymous use is rate-limited per IP; `JINA_API_KEY` moves the limit to per-key. DuckDuckGo has no official search API and its HTML endpoint is unofficial: keep volume low, and use a paid API for production automation. The live integration test can fail when either service blocks your IP.

---

## Learning pipeline

| Stage | What happens |
|---|---|
| Telemetry | Each turn records the action, the environment, the outcome, and the `[reinforcement]` score |
| Encode | Narratives → latent vectors (autoencoder, numpy; optional Keras) |
| Cluster | k-NN or X-Means over the situation universe |
| Pair | `(env_id, action_id, score)` → `.agent/learning/learning.sqlite` |
| Recommend | Top-K pairs for the current situation → `[RECOMMENDED_ACTIONS]` |
| Consolidate | Periodic compaction of the store, off the turn's critical path |

The score is mandatory: pairs whose score is absent or out of range are rejected, never coerced.

---

## Architecture

| Layer | File(s) |
|---|---|
| Entry point | `src/index.ts` (registers `polyrepl`, the CLM surface, `/polyrepl`, `/clm`) |
| Tool contract | `src/tools/polyrepl.ts` |
| Turn pipeline (all six backends) | `src/tools/turn-pipeline.ts` |
| Backend adapters | `src/tools/{luarepl,pyrepl,jsrepl,juliaRepl,sbclRepl,shellrepl}.ts` |
| Backend seam (`InterpreterBackend`) | `src/repl/backend.ts` + `src/repl/backend-{lua,python,js,shell}.ts` |
| Julia / SBCL sessions | `src/repl/julia-session.ts`, `src/repl/sbcl-session.ts` |
| Bridges | `src/python/bridge.py`, `src/js/bridge.mjs`, `src/julia/bridge.jl`, `src/sbcl/bridge.lisp`, `src/shell/bridge.mjs` — Lua needs none (bare `lua -i` + `src/lua/helpers/*.lua`) |
| Envelope, reflection, context | `src/repl/{envelope,reflection,context,situation}.ts` |
| State, truncation, journal | `src/repl/{agent-state,session,truncate,journal}.ts` |
| RLM | `src/rlm/*` |
| CLM | `src/clm/*` |
| Learner | `src/python/learning/*` |
| MCP bridge | `src/mcp/*` |
| WASM core | `crates/polyrepl-core/` → `assets/polyrepl_core.wasm`, bridged by `src/wasm/*` |
| Hosts | `src/claude/*`, `src/opencode/*` |

> Note: `InterpreterBackend` is implemented today by shell, Lua, Python and JavaScript. Julia and Common Lisp/SBCL still run their own session lifecycle alongside it; do not assume the seam is uniform.

### WASM core

Pure domain logic — framing, envelope building, chunking, truncation, narrative fallback, message catalogs — is compiled from Rust to `wasm32-unknown-unknown` and shipped as a committed artifact.

| Property | Value |
|---|---|
| Host imports | zero (no WASI, no runtime dependency) |
| Golden conformance cases | 65, replayed by `cargo test` and by the shipped binary |
| Fallback | the TypeScript implementation, which is the executable specification |
| Build required by consumers | none |

A missing or corrupt binary degrades to the TypeScript path; the session never breaks.

---

## Development

| Command | Action |
|---|---|
| `bun run test` | vitest suite (unit + integration, real spawn) |
| `bun run lint` | `tsc --noEmit` (0 errors / 0 warnings gate) |
| `bun run build` | build to `dist/` (no Rust required) |
| `bun run smoke` | `pi -e ./dist/index.js --print "smoke: list your tools"` |
| `bun run build:wasm` | rebuild the WASM core (requires Rust) |
| `bun run test:wasm` | Rust unit tests + golden-corpus replay |
| `bun run gen:wasm-golden` | regenerate the golden corpus from the TypeScript spec |
| `bun run audit:requirements` | RF/RNF traceability gate |
| `bun run bench:startup` | startup cost (pi A/B + `PI_TIMING`) |
| `bun run bench` | OOLONG-lite benchmark |
| `bash e2e/install/run.sh [pi\|claude\|opencode]` | install the packed tarball in a virgin container per host and assert the agent registers and executes `polyrepl` |

Tests: 558 files, zero `.skip` / `.todo` / `.only`. Traceable requirements live in [`tests/REQUIREMENTS.md`](tests/REQUIREMENTS.md).

---

## Known limitations

- The first turn after a Python kernel (re)start pays a warm-up of a few hundred ms; later turns are sub-100 ms.
- `persistSnapshot()` against a freshly active kernel can hit its 60 s ceiling (open follow-up to RF-82).
- Narrative sections are bounded by a shared budget (`POLYREPL_NARRATIVE_TOTAL_MS` can only lower it); a slow or unavailable provider yields a degradation notice, not a retry loop.
- Without `python3` the learner is inert; without numpy the encoder falls back to a pure-Python path and slows down.
- `web.search` depends on two third-party services that may rate-limit or block an IP.
- Windows: no official SBCL binary in the provisioning contract.

---

## Versioning and license

Current release **1.1.5** — `package.json` is the single source of truth; see [CHANGELOG.md](CHANGELOG.md). The tool contract, the `/polyrepl` meta-command, and the envelope sections are the public API (SemVer rule 5). The repository is a colocated jj/git repo: the agent uses `jj`, `git` is the user's tool.

MIT — see [LICENSE](LICENSE).

## Language

All authored content (code, comments, documentation, commit messages, envelopes) is in American English (en-US). The runtime UI locale (`en-us`, `pt-br`) is a separate, user-facing setting.
