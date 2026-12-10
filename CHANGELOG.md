## [Unreleased]
## [1.1.6] - 2026-12-10
### Fixed
- **`1.1.5` was published without `dist/`, so `pi install npm:@apolosan/polyrepl` registered neither the `polyrepl` tool nor the `/polyrepl` command** — `dist/` is gitignored and nothing built it on the publish path, while `files: ["dist", …]`, `main` and `pi.extensions` all point at `./dist/index.js`. The registry artifact held 2960 files (12.7 MB, 12.7 MB of which were `plugin/` and its vendored `node_modules`) and zero `package/dist` entries; the entry point therefore failed with `ERR_MODULE_NOT_FOUND` before the extension could register anything. The publish path now builds first via `"prepack": "bun run build && node scripts/build-claude-plugin.mjs"`, so `npm pack` and `npm publish` always ship the entry point, and the bundled Claude Code plugin is re-assembled from the same build so its `package.json`/`plugin.json` version cannot drift from the package version (1.1.5 shipped a plugin bundle stamped 1.1.5 while the package claimed to be publishable as-is). Guarded by `tests/unit/publish-manifest.test.ts` (RF-PKG-01), and `e2e/install/run.sh` now asserts `package/dist/index.js` is present in the tarball it packs.
## [1.1.5] - 2026-12-10
### Changed
- **The npm package is now `@apolosan/polyrepl` and the unscoped `polyrepl` publication is retired** — one registry identity going forward: publish with `npm publish --access public` and install with `pi install npm:@apolosan/polyrepl`. No runtime behavior change; the tool name stays `polyrepl`.
### Fixed
- **pi closed with `MODULE_NOT_FOUND` while rendering every framed envelope on a published install** — `piTui()` (`src/tools/pi-host.ts`) resolved `@earendil-works/pi-tui` with `createRequire` from the installed copy, whose `node_modules` chain never reaches pi's own install tree, so the throw surfaced inside `FramedEnvelope.render` (via `renderTurnFrame` → `renderEnvelopeFrames`) and killed the whole TUI on every framed tool result. `piTui()` now degrades to a built-in fallback surface (`Text`, `Markdown`, `visibleWidth`, `wrapTextWithAnsi`, `truncateToWidth`, `matchesKey`; the real module still wins whenever it resolves), so the host renderer can no longer be taken down by an unresolvable host dependency. The peer list stays exactly `{"@earendil-works/pi-coding-agent": "*"}` per RNF-809 (the host suppresses automatic peer installation, so a pi-tui peer would never be installed anyway). Guarded by `tests/unit/tools/pi-host-tui-fallback.test.ts` (RF-PI-TUI-FB-01..04).
## [1.1.3] - 2026-12-09
### Fixed
- **`pi install npm:polyrepl` could not load the tool at all** — 1.1.2 moved `typebox` and `@sinclair/typebox` to `peerDependencies`, but the host suppresses automatic peer installation for managed npm packages, so `dist/tools/turn-pipeline.js` (and the CLM tools) died with `Cannot find package 'typebox'` and no `polyrepl` tool was registered. Both are `dependencies` again; `peerDependencies` keeps only `@earendil-works/pi-coding-agent`. The pi loader's duplicate-module warning is the accepted cost of a package that actually loads. Guarded by `tests/unit/runtime-deps-resolvable.test.ts` (RNF-809).
## [1.1.2] - 2026-12-09
### Fixed
- **Manifest violated the host-dependency contract, so every session loaded with a warning and the pi gallery never listed the package** — `@sinclair/typebox` and `typebox` sat in `dependencies`, which `docs/packages.md` forbids for host-provided packages and `HOST_PROVIDED_EXTENSION_PACKAGES` (pi's `resource-loader`) flags. Both moved to `peerDependencies` with a `"*"` range (kept in `devDependencies` for local builds), and `dependencies` is now empty: the pi loader no longer reports the duplicate-module warning. The npm `description` also drops the internal requirement id.
## [1.1.1] - 2026-12-09
### Fixed
- **Published metadata pointed at a repository that does not exist** — `repository.url`, `homepage` and `bugs.url` named `github.com/einar/polyrepl` (HTTP 404); the source lives at `github.com/apolosan/polyrepl`. The pi package gallery renders those fields verbatim, so every visitor landed on a dead repository link. No API or behavior change.
## [1.1.0] - 2026-12-09
### Added
- **OpenCode V2 plugin host** — the same extension entry runs as an OpenCode plugin (server, TUI and RPC parts) over the ExtensionAPI shim, sharing `.agent/` state with pi and Claude Code; assembled by `bun run build:opencode-plugin` (RF-OC-01..11, RNF-OC-02).
- **`e2e/install/` container harness** — installs the published tarball in a virgin image for each host (`pi install`, `claude plugin marketplace add|install`, plugin copy), then asserts the agent really registers and executes `polyrepl` and that `AGENT_STATE` survives a turn: `bash e2e/install/run.sh [--skip-build] [pi|claude|opencode]`.
### Fixed
- **A fresh install shipped an unloadable `dist/`** — `@sinclair/typebox` and `typebox` were listed as `peerDependencies`, so nothing installed them and the host silently registered no tool. Both are `dependencies` now.
- **`notifyCompletedJobs` blocked the turn** — the `notified` persistence pass awaited one record at a time; a single batched await keeps RNF-3280 (<10 ms for 20 records) under load.
- **A machine without `python3` crashed the agent session** — the detached `learning.consolidate` spawn had no `error` listener, so the ENOENT became an uncaught exception.
- **`web.search` returned nothing** — DuckDuckGo's `html` endpoint now answers its bot challenge through the Jina reader; `lite.duckduckgo.com/lite/` is tried first (RF-52).
### Changed
- **Documented default backend is Lua** — `DEFAULT_REPL` has been `lua` since 2026-11-20; the README, the npm description and the `tool.description` catalog strings said JavaScript. They now say Lua (RF-140 amended).
- **README installation** documents `pi install npm:polyrepl`, the per-backend runtime requirements (Lua for the default backend, `python3`+`ipykernel`, Node.js ≥ 18, `bash`) and that a missing interpreter is a one-line install hint (RF-08), not a crash.
- Repository cleanup for publication: internal planning/audit dumps, LLM loop logs (`docs/idea_refinement/`, 58 MB) and generated graph skills (`.github/skills/`) removed; licence attributed to "polyrepl contributors".
## [1.0.3] - 2026-11-30
### Fixed
- `[CLM]` reads the session index from one registry (`src/clm/index-store.ts`), independent of the CLM owner (polyrepl, pi-clm or the Claude Code host) and of write order (RF-CLM-IDX-09).
- An errored polyrepl turn in Claude Code is framed too, keeping `isError` (RF-CC-MENU-15).
- A control-socket listen failure no longer crashes the Claude Code MCP server; hooks fall back in-process (RF-CC-CTL-01).
## [1.0.2] - 2026-11-29
### Added
- **`[CLM]` section** — with CLM `on`, every polyrepl turn (pi and Claude Code) shows the session's current CLM context index (one block header per line) before `[END]`: first 500 bytes, never splitting a UTF-8 sequence, then `...` when longer; a localized notice when no index exists yet (RF-CLM-IDX-01..06).
- **Outer turn frame** — every polyrepl turn is drawn inside one frame titled `polyrepl #N` (green; red with `· error` in Claude Code) enclosing all section frames and their nested `a)` item sub-frames (RF-PI-FRAME-12..16, RF-CC-MENU-13..14).
### Changed
- `[ENV]`/`[AMBIENTE]` frame title is the bare section name; the turn index `#N` is shown once, in the outer frame title (RF-TURN-IDX-04/05 amended).
### Fixed
- `renderEnvelope` passed the array index as the `locale` argument of `renderSection`.
## [1.0.1] - 2026-11-29
### Fixed
- Version manifests (`package.json`, `plugin/package.json`, `plugin/.claude-plugin/plugin.json`) aligned with release commit `9f23592` ("release 1.0.1"), which still declared 1.0.0. No API change.
## [1.0.0] - 2026-11-29
First stable release: the `polyrepl` tool contract, the `/polyrepl` meta-command and the envelope sections are the public API (SemVer rule 5).
### Added
- **Claude Code plugin host** (ADR 0026) — the pi extension entry runs inside Claude Code over an ExtensionAPI shim: stdio MCP server `repl`, hooks mapped to pi events, `/polyrepl` and `/clm` commands, sub-LLM via `ANTHROPIC_API_KEY`, `claude -p` or pi's own model registry, shared `.agent/` state across hosts, native MCP config read from Claude Code sources (RF-CC-HOST/XHOST/EXCL/MCP/CTL/LLM/PISUB/WAKE/CLM/MCPCFG).
- **Native `/polyrepl` menu and framed rows in Claude Code** — the panel is pi's own model over the control socket; every turn draws one framed box per section; the model reads a compact copy (RF-CC-PANEL-01..05, RF-CC-COMPACT-01..07, RF-CC-MENU-01..11).
- **Framed envelope in pi** — `renderResult` draws the same frames as the Claude Code row (RF-PI-FRAME-01..10).
- **Syntax-highlighted `[INPUT]`/`[ENTRADA]`** — pi's highlighter / the Claude Code `Code` element, in the fence language, text and indentation untouched (RF-PI-FRAME-10, RF-CC-MENU-11).
- **`[RECOMMENDED_ACTIONS]` metric heads as subtitles** — `a) Score: … | Overall Score: …` drawn bold in the section color (RF-PI-FRAME-09, RF-CC-MENU-10).
- **Localized `[GOAL]`/`[OBJETIVO]` body** — `Objective:`/`Criteria:`/`Rule:` follow the UI locale (RF-GOAL-I18N-01).
- **Turn index** — every polyrepl turn reserves a unique, sequential, per-project number (`__polyrepl_turn_seq__`), shown as `turn=#N` in `[ENV]` and as `#N` in the frame title (RF-TURN-IDX-01..06).
- **Run conditions in `[ENV]`/`[AMBIENTE]`** — one terse line under the REPL line: `turn= locale= clm= learning=on/<knn|xmeans>|off strict-follow= async= goal=` (RF-ENV-COND-01..03).
- **`[reinforcement]` score highlighted** — `[score: ±N]` drawn like the subsection tag in pi and Claude Code (RF-PI-FRAME-11, RF-CC-MENU-12).
- **Localized `[MEMORY]`/`[MEMÓRIA]`** — saved and recalled items share one labeled-list layout; labels, deterministic answers, fallback summary and notices follow the UI locale; curator/answer prompts carry the locale directive (RF-MEM-I18N-01..05).
- WASM core ops `MCP_INPUT_SCHEMA` (80), `TRANSCRIPT_MESSAGES` (81), `CLM_RENDER` (82), `CLM_DIGEST` (83) (RF-WASM-CC-01..03).
### Changed
- **BREAKING:** a degraded `[REFLECTION]` (no stage-A prose) is one localized line — `- analysis: (no sub-LLM output)` / `- análise: (sem saída sub-LLM)` — plus the model verdict when present; the evidence dump and deterministic 5W2H questions are gone (RF-3117; RF-3116 retired).
- pi panel commands page: one accent line per command, description muted below (RF-330-PANEL-CMD-01..03).
- CLM snapshot rehydrated from `ctx.sessionManager.getBranch()` (RF-W6-CTX); polyrepl owns CLM under Claude Code (RF-CC-CLM-OWN-01..03).
- `assets/polyrepl_core.wasm` rebuilt (new ops + i18n strings).

## [0.31.0] - 2026-11-27

### Added
- **Per-backend helper card** — `tool.guideline.4` is generated from `src/repl/helper-catalog.ts` in the ACTIVE backend's callable spelling (`helperCard` / `callableSymbol`), so the prompt cannot advertise a name that does not resolve there (RF-HLP-CARD-01..07).
- **SBCL discovery surface** — `helpers.list`, `helpers.help`, `helpers.search` (RF-HLP-CORE-08).
- **Python `text.peek`** — print-gating helper, now in Lua, Python and JavaScript (RF-HLP-CORE-10).
- **`pinUvDirs`** — the Python backend pins `UV_CACHE_DIR` / `UV_PYTHON_INSTALL_DIR` at load, so a later `HOME` change cannot cold-start uv (RF-PY-UVDIRS-01..03).
- `tests/integration/helpers-core-conformance.test.ts` — 136 real-spawn cases over the six backends, no mocks (RF-HLP-CORE-01..10).

### Fixed
- Helper return contract aligned in all six backends: `sh.run` keeps stdout and the real exit code (Julia); `crypto.random_uuid` is a lowercase v4 (SBCL); `fs.ls` returns entry names (SBCL, shell); shell `json_decode_string`/`json_pretty` report invalid JSON on stderr; `sh.has` cannot execute its argument (JS); `path.join` returns only the string (Lua); `fs.write_file` returns bool and names the failure on stderr (JS, Python); a missing required parameter names itself (JS, Lua).
- `fs.write_file` no longer hangs on a read-only ancestor: `fs.mkdirSync({recursive:true})` loops forever under `/proc`, replaced by a bounded level-by-level walk (JS).
- `tool.description` and `tool.guideline.4` no longer hard-code helper names (en-US, pt-BR, WASM core).

### Changed
- `src/repl/helpers-gate.ts` only re-exports the gate state from `helper-catalog.ts`; the `[HELPERS]` gate has one home.
- `assets/polyrepl_core.wasm` rebuilt (i18n strings only).

## [0.30.5] - 2026-11-25

### Changed
- Version maintenance release.

## [0.30.1] - 2026-11-24

### Changed
- **`[REFLECTION]` action line renders in the WASM core** — new op `ACTION_LINE` (70); `formatActionLine` tries the core first and falls back to the TypeScript spec (cold core, exponent-form numbers). Corpus: `action-line-corpus.json` (1280 cases), regenerated by `scripts/gen-action-line-golden.ts` (`--check` fails on drift). Traceability: RF-WASM-02..05, RF-ACTION-TPUT-04.

## [0.30.0] - 2026-11-21

### Changed
- **One turn pipeline for all six backends** — `luarepl`, `pyrepl`, `jsrepl` and `shellrepl` are adapters on
  `runBackendTurn`, like Julia and SBCL; the 323-line copy between Lua and Python is gone. Envelope, model-facing
  text and `details` are byte-identical to goldens captured before the migration. Traceability: RF-SEAM-09..17.
- **Fresh installs ship `lua` as the default REPL and strict-follow ON** (a corrupt state file still fails safe to
  advisory). The persisted hint and `/polyrepl <lang> on` are unchanged.

### Added
- **`JINA_API_KEY` (optional) for `web.search`** — authenticates the jina request so rate limits are per key, and a
  blocked keyless upstream (403/429) now says how to recover. README documents the third-party terms.
  Traceability: RF-WEBSEARCH-01/02.

### Fixed
- The Julia and Common Lisp `[ENV]` line names its interpreter (`julia=`, `sbcl=`, read from `--version`) instead
  of `node=`; the TypeScript and WASM renderers agree. Traceability: RF-ENV-LABEL.
- The committed WASM core is rebuilt for the 20-key `[STATE]` cap (RF-320).
- The CLM `turn_end` hook resolves its mirror directory from `ctx.cwd`; `/polyrepl clm compact` and the per-turn
  auto-compact act on the session snapshot. Traceability: RF-CLM-WIRE-01..03.
- Tests no longer read the developer's live `.agent/polyrepl-state.json` for the GOAL kill switch (RF-GOAL-OFF-06).

## [0.29.3] - 2026-11-19

### Added
- **GOAL mode** — one ACTIVE objective, explicit via `/polyrepl goal <TEXT>` or inferred from the user prompt in `before_agent_start`, is persisted in the shared state file, repeated in every tool result and guideline, and released only after all criteria are grounded in turn evidence. Traceability: RF-3215..RF-3224, RNF-3206..RNF-3207.
- **Curated `[MEMORY]` section** — one sub-LLM call per turn names the turn's memory under machine-checked key rules,
  stores it in the shared `.agent/snapshots/agent_state.json` (every REPL reads it) and recalls the most relevant stored
  memories for the main agent. Traceability: RF-MEM-01..RF-MEM-08.
- **`memory_query` tool parameter** — the main agent can ask the memory sub-LLM about anything stored in AGENT_STATE on
  any turn; the answer and every cited memory (full current summary) appear in `[MEMORY]` that same turn, with a
  term-overlap fallback. Traceability: RF-MEM-11.
- **Adaptive narrative concurrency gate** — per session model: up to 4 concurrent sub-LLM calls, halved on each
  transient provider failure, +1 per success; queued work is served reflection > situation > context.
  Traceability: RF-3125.

### Changed
- **The narrative is model-agnostic** — it uses ONLY the model pi selected for the main agent; the automatic fallback
  chain, the per-model latency profile and the hedged requests of 0.29.2 are removed. Traceability: RF-3126.
- **A memory is recalled at most once per (session, GOAL)** — keys already shown (recalled or saved) are never recalled
  again under the same goal; a new goal or a new session recalls them again. Traceability: RF-MEM-10.
- **The stage-A `[REFLECTION]` prompt always asks for the seven 5W2H axes**, each as one question of at most 20 words,
  so the answer fits the 26 s lease on reasoning providers. Traceability: RF-3124.

### Fixed
- **`[GOAL]` and `[MEMORY]` survive failing turns** — a backend that throws its error envelope (Lua/Python) no longer
  skips the host sections; the turn is still reported as a failure. Traceability: RF-3225.
- **Memory degradation is visible** — a failed curation, sub-LLM fallback or unwritable shared map renders a
  `degraded:` line in `[MEMORY]`; the redundant recall read hint is gone. Traceability: RF-MEM-09.

## [0.29.2] - 2026-11-16

### Added
- **Automatic narrative fallback chain** — the chain is built from the available models (free first, then ascending
  price, failing models demoted, at most 3) and is wired into every narrative phase; a model that rejects the
  reasoning-off request is re-asked at its lowest reasoning level and remembered per model. Traceability: RF-3119,
  RF-3118.
- **Hedged narrative requests and a per-model latency profile** — the first fallback starts while the primary is still
  running (max(1 s, its p75 or half the lease)), the first valid answer wins and the loser is aborted; each model keeps
  a latency/success profile of its last 50 attempts. Traceability: RF-3120, RF-3121.
- **`reflection_outcome` journal event** — one event per turn names the outcome of BOTH reflection halves (prose and
  verdict), each degraded half with its typed cause. Traceability: RF-3111.
- **Content-addressed stage-A cache** — the model prose is cached per project+backend+locale+script (64 entries, LRU);
  a cache hit is reported as `proseCached`. Traceability: RF-3123.

### Changed
- **The unsupervised learner stores everything in SQLite** — `.agent/learning/learning.sqlite` is the ONLY store
  (user instruction 2026-11-16): every turn persists its environment and action (latent vector + zstd narrative) and
  its pair; no universe/pair JSONL is written or read. Traceability: RF-3109.
- **The `.agent/polyrepl-state.json` writers share one seam** (`src/repl/state-file.ts`) — atomic write, sibling-key
  preservation (locale, learner flag, tool-active) and a visible warning on a corrupt file; the Python learner knob
  writer serializes concurrent writers with a directory lock. Traceability: RF-3104, RF-3105.

### Fixed
- **The learned reasoning reserve can no longer starve the narrative** — the reserve is clipped to the ceiling the
  remaining lease can pay (180 tokens/s) and never drops below the phase answer room. Traceability: RF-3122.
- **Every narrative call asks with the reasoning OFF** (from rung 1, in each API's own vocabulary); the off calls never
  feed the learned reserve. Traceability: RF-3110.
- **The [REFLECTION] prose survives a noisy model answer** — the 5W2H axes and the `[reinforcement]` line are parsed
  tolerantly (list/emphasis/heading dressing, `Axis:` headings, multi-word axes, `Score: N`), and a deterministic
  5W2H floor — never error wording — is published when the model wrote no prose. Traceability: RF-3115, RF-3116.
- **The [REFLECTION] action line names the real backend**, the stage-A prompt never asks for "American English only"
  under a non-English UI locale, and the stage-B verdict lease is 20 s. Traceability: RF-3112, RF-3113, RF-3114.
- **Transient provider failures are classified and retried** — a transient/empty failure gets ONE jittered retry
  (Retry-After honoured, capped) on the same model and rung; a permanent failure goes to the next model; a
  deadline/caller abort is terminal. Traceability: RF-3117.
- **The Julia and SBCL turns reach the host byte-for-byte** — the frames escape `\`, LF, CR and `>`, an oversized frame
  is delivered whole, opening a session installs no signal listener, and the learner transports redact the narratives
  before they leave the host. Traceability: RF-3101, RF-3102, RF-3103, RF-3106.

### Removed
- The JSONL fallback of the learner (the universe/pair writers `record_action`/`record_env`/`record_pair`), the
  dual-write/cutover counter and the `__polyrepl_bodies_enabled__` flag. Traceability: RF-3109.

## [0.29.1] - 2026-11-11

### Changed
- **Codebase hygiene pass** (no behavior change; plan `docs/CODEBASE_SANITIZE_REPORT_2026-11-11.md`, ledger
  `docs/CODEBASE_SANITIZE_APPLIED_2026-11-11.md`) — removed compiler-verified unused imports/locals in `src/`
  and tests, dropped `export` from 62 internal-only symbols, deleted never-referenced symbols (the four async
  WASM ops in `src/wasm/ops.ts`, `isSyncCoreEnabled`, `resetTurnForTests`, four Lua `crypto` locals, five
  Python defs), marked the 19 test-only modules with a `// DORMANT:` header, and stopped `test:py` from
  writing bytecode into `src/python`.

### Removed
- The stale `typesafe-sdk` pin (`optionalDependencies` and `scripts/test-python.sh`): its only consumer, the
  JEV/TypeSafeAI scoring path, was removed on 2026-11-07.
- `tests/unit/python/advisor_prompt_recommendations.test.py` and the inert credential-store block in
  `src/python/preamble.py`: both depended on modules deleted by the 2026-11-07 JEV removal (`test:py` was red).

## [0.29.0] - 2026-11-11

### Fixed
- **The [SITUATION] prose is published again on real turns** (2026-11-11 pass 3, owner instruction) — the
  situation lease was cut to 10 s in pass 2 while the measured situation answer lands ~10.5-14.5 s, so the
  phase cap fired while the answer was still generating and every real turn published the degraded notice
  (`situation unavailable - NARRATIVE_DEADLINE_EXCEEDED: situation.query`). The lease is restored to the
  pre-regression 25 s (`SITUATION_LADDER_LEASE_MS`), which pays the measured window; the nominal rung stays
  the only provider hint and the lease stays a real boundary beyond it. The narrative gate is inert in
  production (no caller supplies `providerKey`), so the situation call runs in parallel with the reflection.
  Traceability: RF-NARR-SIT-01..02, RF-NARR-LADDER-04/08 (pass 3).
- **The [REFLECTION] 5W2H prose works on ANY model** (2026-11-11 pass 3) — the reasoning control is now sent
  in each pi-ai API's OWN vocabulary at the lowest level the model's `thinkingLevelMap` admits
  (`src/rlm/reasoning-control.ts`; anthropic-messages models such as MiniMax-M3.1-Flash previously got NO
  control and reasoned through the whole 1536-token ceiling), and a cut the control cannot prevent grows a
  per-model reasoning reserve on the ceiling (`src/rlm/reasoning-reserve.ts`), so the escalation rung never
  re-sends the identical request and the next turn starts with the learned room; an unboundable reasoning
  model starts with a 1024-token seed so its first call fits. The ceiling is clamped to the model's
  `maxTokens`. Traceability: RF-NARR-AGNOSTIC-01..08.
- **The [REFLECTION] 5W2H prose survives the provider ladder** (2026-11-11 pass 2) — the provider ignores
  the per-rung `timeoutMs`, so the per-rung host ladder was removed: the rungs (10/15/25 s) are now
  `timeoutMs` HINTS, the phase cap (the lease) is the only enforcement boundary, and the leases were
  recalibrated (stage A 26 s, stage B 8 s, situation 10 s). Reasoning options are sent ONLY when the
  model's compat can enforce the thinking-token budget; the first substantive failure's cause is carried
  onto the thrown error (no more masked `budget`); a configured model chain restarts the ladder with
  fresh rungs on the next model; the stage-B verdict is kicked before the [CONTEXT] chain is awaited; the
  post-script narrative budget no longer loses the script's wall time (D8, pre-script lease cap);
  every sub-LLM event journals model/session/turnId/providerStartTs/ttfbMs/gateWaitMs; refused-late
  answers are journaled. Traceability: `tests/REQUIREMENTS.md` RF-NARR-* (LADDER-06 retired, 9 new ids).

## [0.28.0] - 2026-11-11

### Note
- **Pre-1.0 SemVer**: new public surface (`/polyrepl probe narrative`, the Julia/Lisp `mcp` namespace) plus
  behavior changes to the turn timeout and the narrative budget. SemVer rule 4/7 keeps the major at 0, so
  this lands as a MINOR bump (0.27.0 → 0.28.0).

### Added
- **`mcp` namespace in Julia and Common Lisp** — `mcp.call(server, tool, args)` / `mcp.servers()` /
  `mcp.tools(server)` (Julia module `mcp`) and `(mcp:call …)` / `(mcp:servers)` / `(mcp:tools …)` (Lisp
  package `MCP`) now match the Lua/Python/JS surface. They share the single per-turn MCP slot with the legacy
  `mcp_call`/`mcp-call`; structured args (`Dict`/`NamedTuple`, hash-table) are JSON-encoded (RF-NMCP-027).
- **`/polyrepl probe narrative`** (hidden subdomain) — runs the provider matrix P1..P8 through the host model
  registry with the narrative's own request shape and writes `.agent/probe/<ts>.json`, outside the learning
  lane (RF-NARR-PROBE-01).
- **Narrative observability** — every narrative sub-call journals the provider's accounting (stopReason,
  usage, options sent, phase, ladder rung); every turn journals `turn_entry`/`turn_end` (ceiling, label, wall
  clock, queue wait); every deadline rejection journals `narrative_deadline` with `phase`, `aborted_by`
  (`phase-cap` | `deadline` | `pre-start`), `remainingMs` and `elapsedMs` (RF-NARR-ACCT-01..02, RF-NARR-CAP-02).
- **Typed degradation** — a degraded narrative section names exactly one cause (`budget` | `reasoning-only` |
  `provider` | `no-model` | `cache-miss`) and the quality ladder states the body source (`model` |
  `stale-model` | `deterministic` | `omitted`) (RF-NARR-CAUSE-01, RF-NARR-LADDER-01).
- **`mcp_dispatch_error` journal event** for MCP dispatches that failed before `tools/call` was sent
  (RF-NMCP-028).

### Changed
- **Pre-script overlap** — `[SITUATION]` and the `[REFLECTION]` prose (stage A) start at turn entry in parallel
  with the script; after the script only the `[reinforcement]` verdict (stage B) runs, from `[INPUT]` +
  `[OUTPUT]`. The situation reads the `[CONTEXT]` of turn N−1 from disk (RF-NARR-OVERLAP-01..03,
  RF-NARR-SPLIT-01..03).
- **Narrative rung ladder** — per-call provider timeouts of 10 / 15 / 25 s, rungs 2-3 with reasoning off, under
  per-phase leases (stage A 25 s, stage B 15 s, situation 25 s) (RF-NARR-LADDER-02..05).
- **Narrative budget ceiling raised to 60 s** (owner amendment of RNF-SF-01; was 20 s);
  `POLYREPL_NARRATIVE_TOTAL_MS` may only lower it.
- **Post-script narrative pool re-anchored at script end** — built fresh from the time left under the turn
  ceiling (or the labelled grant), so a long labelled turn still records a scored `[reinforcement]`
  (RF-NARR-POOL-04).
- **One turn timeout contract** — all six backends default `timeout_ms` to 120 000 ms and clamp it to
  [100, 1 800 000]; an unlabelled turn's script is bounded by 59.5 s, a `timeout_ms` above 60 s is the label
  and is passed verbatim (PRE-3, RF-NARR-TOLERANCE-01..02). Lua and Python previously did not clamp.
- **MCP slot refund** — a dispatch that failed while connecting (spawn, `tools/list`) refunds the turn's single
  MCP slot; failures after `tools/call` was sent and policy refusals still burn it (RF-NMCP-028, amends
  RF-NMCP-020).
- **Provider request vocabulary** — narrative calls send pi-ai's `reasoningEffort`/`thinkingBudgets` and express
  "no reasoning" by omitting `reasoningEffort` (RF-NARR-PROVIDER-01..03).
- Per-phase output-token budgets; narrative caps lowered from 2000 to 1500 chars (RF-NARR-LAT-04).

### Fixed
- **Narrative starvation on long turns** — a phase cap now aborts its own provider request instead of leaving
  a ghost request draining the shared pool; the pool stays alive for the other phases (RF-NARR-CAP-01).
- **"WASM core call failed … op 10 failed: TypeError: …" on the first script error** — the host mistook the
  `error` field of a decoded ERR sentinel for the core failure envelope (`{"error": …}`, one key). Only the
  ABI envelope is rejected now; `parseSentinelLine` returns null for non-string input (RF-WASM-11). The WASM
  artifact is unchanged.
- **Collapsed preview stuck on the old locale** (`[CONTEXTO]` after switching to en-us) — the locale cache is
  validated against `.agent/polyrepl-state.json` (mtime + size) and roots are normalized, so a switch made by
  another process or under another spelling of the root is seen at once (RF-IO-15.8).
- **[REFLECTION] in pt-br** publishing the English `[reinforcement]` marker or degradation notice (RF-329).
- **Intermittent first MCP call failure in Julia/Lisp** — turns wait (≤ 2 s) for the broker socket and token
  before the first dispatch (RF-NMCP-029).
- `[SITUATION]` no longer refused before it starts: the context chain is budgeted against the shared window
  (RF-NARR-POOL-01..03).

### Internal
- WASM core artifact committed with a build-id identity and freshness gate (RF-WASM-06).
- `tests/REQUIREMENTS.md` versioned; traceability gate `bun run audit:requirements --check` in CI.
- Test suite: 420 files / 3,797 tests.

## [0.27.0] - 2026-11-08

### Note
- **Pre-1.0 SemVer**: this release removes the public `/polyrepl onlyTool on|off` subdomain and the
  JEV/TypeSafeAI scoring path, which is a breaking change. SemVer rule 4/7 keeps the major at 0 while
  the public API is not yet declared stable, so the breaking change lands as a MINOR bump (0.26.0 →
  0.27.0) and the patch resets to 0. Declaring 1.0.0 is a deliberate maintainer decision, not automatic.

### Added
- **`/polyrepl strict-follow [reflection|recommended_actions] on|off`** — the closing notice of the
  [REFLECTION]/[REFLEXÃO] and [RECOMMENDED_ACTIONS]/[ACOES_RECOMENDADAS] sections can be switched from
  ADVISORY to MANDATORY: the agent must then execute or modify its original action so that AT LEAST ONE
  item of the section is satisfied. `strict-follow on|off` flips both switches at once; the mode is
  persisted per project in `.agent/polyrepl-state.json` (`__polyrepl_strict_follow__`) and fails SAFE
  (advisory) when the state file is unreadable. Both texts ship in `en-us` and `pt-br` (RF-SF-01..09).
- **The recommendations switch follows the unsupervised learner** — with `/polyrepl learning off` there are
  no recommendations to follow, so `strict-follow recommended_actions on` is REFUSED (and the closing notice
  stays advisory) until the learner is on; `strict-follow on` then applies the reflection switch only
  (RF-SF-10..14).
- **WASM narrative-fallback op** — `NARRATIVE_FALLBACK` = 60 builds the deterministic [REFLECTION]/
  [SITUATION] body inside the core. The op has a golden-vector entry in
  `tests/fixtures/wasm-core/corpus.json` (6 cases, regenerated by `scripts/gen-wasm-golden.ts`), is replayed
  by the Rust crate (`cargo test`) and by the shipped binary (`tests/unit/wasm-core-conformance.test.ts`),
  and reproduces the TypeScript spec byte-for-byte, fractional JSON values included (RF-NARR-RES-06,
  RF-WASM-03). The core is consulted FIRST through the sync twin (`src/wasm/sync-ops.ts`
  `narrativeFallbackViaCoreSync`) and the TypeScript spec is the fallback (RF-WASM-06) — the JSON
  round-trip was measured but is not the dominant cost of a turn.

### Removed
- **onlyTool mode and the JEV/TypeSafeAI scoring path** — the `/polyrepl onlyTool on|off` subdomain, the
  onlyTool dispatch/flag/loadout modules, the JEV score provider/channel, the TypeSafeAI credential path and
  the retired `src/clm/one-tool-per-turn.ts` are gone. The source removal landed in `b1ee143b` (67 files
  deleted, among them `src/repl/only-tool-{activation,dispatch,flag,loadout}.ts`,
  `src/repl/jev_{score_provider,telemetry,python_channel}.ts`, `src/python/helpers/jev*.py` and the
  credential helpers); **this** changeset removes the remaining 23 `onlyTool` i18n catalog keys that
  `b1ee143b` left behind. The tool-call payload seam (`src/repl/turn-payload.ts`) stays.
- **590 tracked Rust build artifacts** — `crates/polyrepl-core/target/**` is no longer part of the
  repository.

### Fixed
- **narrative budget ceiling** — the budget is at most 20 s: the default moved 30 s → 20 s and the operator
  raise-cap is gone (`POLYREPL_NARRATIVE_TOTAL_MS` may only LOWER the budget now). This amends the earlier
  "raisable" wording of RF-NARR-LAT-01 to satisfy RNF-SF-01.
- **reflection evidence is counted in UTF-8 BYTES** — the prompt carries at most 4 000 bytes of evidence
  (2 000 script + 2 000 output) measured in bytes, not characters; the truncation marker sits INSIDE the
  budget and a multi-byte character is never cut in half (RNF-SF-02).
- **strict-follow state writer** — the strict-follow, reflection and learning-flag writers go through one
  seam (`src/repl/state-file.ts`): a write merges into the fresh on-disk state so the sibling keys survive,
  only a JSON object is state (an array, a scalar or `null` body is corrupt), the reader fails SAFE with a
  visible error and the writer neither throws nor silently drops its own value (RF-SF-07). The
  language-hint, user-preference, UI-locale and CLM writers are unchanged hand-rolled writers and remain
  out of scope.
- **[RECOMMENDED_ACTIONS] refresh no longer freezes** — the refresh fires from the rendered section: it runs
  when that section changed OR when the previous payload was a degraded fallback, so a provider outage can no
  longer pin the same on-disk list for many turns (RF-NARR-RES-05).
- **degraded [SITUATION] is named in [LEARNING]** — the deterministic fallback publishes `state: null`, so the
  pipeline now reports that situation as degraded instead of reporting a healthy learner (RF-NARR-RES-04).
- **provisioner exports the resolved binary** — `provision()` exports `POLYREPL_JULIA`/`POLYREPL_SBCL` for
  every tool it resolves (RF-BIN-05/RF-BIN-07); a tool the user pointed at is never re-provisioned nor
  overwritten — the override is checked before the export, not after it (RF-BIN-09).
- **background writers are stopped on test reset** — the D50 recommend job is aborted, the pooled learner
  channels are disposed, the detached consolidation child is killed and the MCP managers are shut down, so no
  background process can recreate `.agent` while a tmpdir is removed (ENOTEMPTY).
- **interpreter spawn failures degrade instead of crashing the host** — the Python kernel spawn handles the
  child `error` event (a missing `uv`/interpreter no longer escapes as an uncaught exception).

### Changed
- **narrative latency budget** — every narrative phase ([CONTEXT], [SITUATION], [REFLECTION]) now requests a
  bounded body (400/300/900 output tokens) and the [REFLECTION] phase carries its own cap, so one narrative
  call can no longer consume the whole shared pool (RF-NARR-LAT-01..06, RNF-NARR-LAT-01..03).
- **narrative resilience: no silent sections** — [REFLECTION] and [SITUATION] always carry content: with no
  sub-LLM, with a failing sub-LLM or with the budget spent, the section degrades to a deterministic
  evidence-derived body instead of a bare notice (RF-NARR-RES-01..03).
- **docs and spec aligned with the removal** — `tests/REQUIREMENTS.md` marks the retired RF rows as
  historical, `AGENTS.md` drops the `/polyrepl typesafeai on|off` instruction and states the real defaults
  (JS REPL, learner ON) and the measured suite runtime, and the stale `onlyTool` markers are gone from
  `src/repl/builtin-guard.ts` and `src/tools/shellrepl.ts` (the `RF-typesafeai` comments in
  `src/repl/reflection.ts` remain, marked LEGACY).

## [0.26.0] - 2026-11-04

### Added
- **`/polyrepl reflection on|off`** — per-project switch for the `[REFLECTION]`/`[REFLEXÃO]` section (`src/repl/reflection-flag.ts`, key `__polyrepl_reflection_active__`). Default ON; bare command = status; invalid usage leaves the flag untouched; a corrupt state file fails OPEN with a visible warning. With it OFF the section is **absent** from the envelope (no empty header, no degradation notice) and no reflection sub-LLM call is issued. Menu and panel list the command (RF-UX-CMD-03 parity); both catalogs carry `menu.cmd.reflection*` and `notice.reflection.*`.
- **Shipped default profile** — a fresh project now starts as `polyrepl on`, `builtin off`, `extension on`, `learning on`, `learning mode knn`, `reflection on`, `onlyTool off`, `js on`, `typesafeai off`. Amends RF-636 (learner default ON), RF-785/RNF-814 (ranker default `knn`), RF-140 (`DEFAULT_REPL = js` everywhere) and RF-1100 (`onlyTool` default SCRIPT mode). Explicit persisted values always win — the profile governs the absent state only.
- **`[LEARNING]` fail-loud line** — a degraded pipeline (narrative budget exhausted, situation degraded, reflection off) is named in the section instead of failing silently.

### Fixed
- **Narrative-deadline regression that silenced the unsupervised learner (C1/C2/C3/C5/C8 of `docs/REGRESSION_FIX.md`).** The November redesign gave the whole narrative phase a 12 s shared window while the observed sub-LLM latency on this host is 3–37 s per call, so the reflection was aborted at 12.013 s on every turn and the `[SITUATION]` call — scheduled after the context+reflection `Promise.all` — never started. Consequences: no `[reinforcement]` score, `pair_skipped` on every turn, the (environment, action, score) corpus frozen at 2993 pairs with `k_max: 0` clusters, and `[RECOMMENDED_ACTIONS]` hidden behind a process-local in-memory flag even though a valid payload sat on disk.
  - **Budget** (`src/repl/narrative-deadline.ts`): default 12 s → 30 s, ceiling 12 s → 120 s (raisable via `POLYREPL_NARRATIVE_TOTAL_MS` — the old MAX equalled the DEFAULT, so it could not be raised at all), turn ceiling 15 s → 60 s.
  - **Per-call timeout** (`src/repl/rlm-wiring.ts`): no longer clamped to `deadline.remainingMs()`; the shared deadline stays the backstop (abort signal + `run()` rejection).
  - **Graph** (`src/repl/learner-pipeline.ts`): the `[SITUATION]` call starts as soon as the context chain resolves and runs concurrently with the reflection.
  - **Recommendations**: rendered from `recommendations.json`; the in-memory `recommendCompleted` gate is gone.
- **Warm learner channel poisoned on abort** (`src/repl/learner-channel.ts`): releasing the slot left the abandoned job running on the warm worker, whose late answer was matched *positionally* to the next request — a wrong result delivered as valid, and the next request queued behind abandoned work.
- **onlyTool dispatch repair — every registered tool is dispatchable again (2026-11-03).** The mode's promise ("any tool handed to polyrepl as `@tool <name> {args}` is executed through pi's nested pipeline") was broken on host pi 1.5.0: the envelope answered `onlyTool: "read" is not exposed by this host. Callable now: polyrepl, rea_*(+355 more)` — the shipped default never activated the target families, and pi 1.5.0's tool context carries no registry (`ctx.getAllTools` absent), so a registered-but-inactive target was indistinguishable from an unknown one. The dispatch pipeline itself was never the broken link: with an EXPLICIT `__polyrepl_only_tool__: true` the nested call already reached pi's own `read` tool (the host validator answered).
  - **Lazy activation at dispatch time** (`src/repl/only-tool-activation.ts`: `planActivation`, `familyOf`): a registered-but-inactive target activates its family's inactive members IN MEMORY ONLY through the injected host registry (`pi.setActiveTools`) and is then executed; nothing is persisted, and the boundary guard (`src/tools/builtin-toggle.ts`) is byte-identical pre/post repair. The `builtin off` / `extension off` veto is now declaration-only — it keeps a tool out of the model's list, never out of polyrepl's reach (RF-ONLYTOOL-ANY-20..23).
  - **Registry seam** (`src/repl/builtin-guard.ts`: `setToolRegistryApi` / `getToolRegistryApi`, injected once at extension load in `src/index.ts`): `pi.getAllTools()` / `getActiveTools()` / `setActiveTools()` now reach the extension; `ctx.getAllTools?.()` stays a harmless fallback.
  - **Mode-aware model instructions** (`src/repl/only-tool-loadout.ts`: `summarizeTools`): the tool description carries a bounded, family-tagged list of the dispatchable tools with their REQUIRED argument names, built only from the host's `loadout.registered` (`MAX_LISTED_TOOLS` = 20, `MAX_LIST_DELTA_CHARS` = 600, `+N more — @doctor` tail); the 8 promptGuidelines become mode-aware (`tool.guideline.onlyTool.1..8`, en-US + pt-BR); the description getter never calls a host API (RF-ONLYTOOL-ANY-24..26/28/29).
  - **Single action surface**: in onlyTool mode `prepareLoadout` hides every declared tool except polyrepl from the model (`hiddenDeclarations`) while those tools stay active and callable and are reached through `@tool` (RF-ONLYTOOL-ANY-27).
  - Battery (landed with the repair): `tests/unit/only-tool-activation.test.ts` (18), `tests/unit/only-tool-dispatch-activation.test.ts` (14), `tests/unit/only-tool-loadout.test.ts` (22), `tests/unit/only-tool-instructions.test.ts` (14); RF-ONLYTOOL-ANY-20..29 registered in `tests/REQUIREMENTS.md`.
  - Docs: `docs/ONLY_TOOL_MODE.md` (contract §6.2 invariants, §6.5 guarantees, §8 traceability), `docs/ONLY_TOOL_MODE_BUILTIN.md` (implementation status P9–P12, root causes), `docs/ONLY_TOOL_PROBE.md` + `scripts/onlytool-probe.sh` / `scripts/onlytool-probe-report.md` (live probe).
  - Separate structural finding, NOT caused by this repair: the suite wall time (~956 s) violates the documented < 5 s SLO (`vitest.config.ts`: `fileParallelism: false`, `pool: "forks"`, serial integration files).

### Tests
- New: `tests/unit/narrative-regression-fix.test.ts` (T1–T6), `tests/unit/reflection-toggle.test.ts` (T9–T13), `tests/unit/default-profile.test.ts` (T14–T20), shared harness `tests/unit/narrative-harness.ts`.
- Amended under Restriction 15 exception (a), all registered in `AGENT_STATE.tests_modified`: `narrative-deadline`, `learner-pipeline-latency`, `learner-channel`, `defaults-off`, `learning-toggle`, `only-tool-flag`, `only-tool-execute`, `only-tool-dispatch-activation`, `only-tool-instructions`, `only-tool-envelope-errors`, `only-tool-toggle`, `learning-mode`, `polyrepl-menu-learning`, `polyrepl-panel-gate`, `consolidation-cooldown`, `repl-default`, `polyrepl-strict-hint-authority`, `polyrepl-shell-dispatch`, plus `tests/integration/tool.test.ts`, `tests/integration/narrative-conformance.test.ts` and `tests/e2e/only-tool-mode.test.ts`.
- Report: `docs/REGRESSION_FIX.md` (§12 records the implementation status, the amended assertions and the deviations from the specification).

### Known issues (not fixed in this release)
- `tests/unit/repl/toolchain-bootstrap.test.ts` RF-BIN-05/07 fail on hosts exporting `POLYREPL_JULIA`/`POLYREPL_SBCL` (environmental: the test copies `process.env`).
- Python-backed integration files still fail with `spawn uv ENOENT` when the spawned child does not inherit the `uv` PATH (C9 of the report).

## [0.25.0] - 2026-10-26

### Changed
- **onlyTool universal dispatch — P2/P3/P4/P7 of `docs/ONLY_TOOL_MODE_BUILTIN.md` (2026-10-26).** The mode's promise ("any tool `T ∈ ctx.tools` dispatched via `@tool T` executes, or answers with an actionable error") is now enforced by construction:
  - **P3 — pre-flight classification replaces throws** (new pure module `src/repl/only-tool-dispatch.ts`, Dependency Injection pattern): self-recursion, missing `executeTool` (pi < 0.99), empty callable set, known-but-inactive target (family hint: `/polyrepl builtin on` / `/polyrepl extension on`) and unknown target (≤ 10 names + `(+N more)`). Every message ≤ 500 chars (`MAX_DISPATCH_ERROR_CHARS`), rendered as an in-envelope failed turn — never a throw, never the legacy 207-name `Callable tools:` dump. Failure clears `toolCallSpec`, so neither the MCP budget opens nor any pipeline executes.
  - **P2 — family guard** (`applyToolActivationGuard`): an **explicit** `/polyrepl onlyTool on` (`recallOnlyToolExplicitTrue`, strict `=== true` so the default-on flag never flips the RF-12 builtin-off baseline for fresh installs) forces builtins + extensions active at every boundary — session-only, prefs on disk untouched; kill-switch `POLYREPL_ONLYTOOL_AUTOACTIVATE=0`. Kills RC-1/RC-3 (the observed "third-party tools never invoked").
  - **RC-5c fixed (shell backend)**: a failed tool-mode turn now renders its text **exactly once** — no duplicate join, no `shell turn failed`, no `[DUMP][ERROR]` trailer after `[END]` (`shellrepl.ts` rawOutput + pipeline error channel + `format.ts` skips the header when the error text is empty; script failures keep the historical marker).
  - **P7 — `@doctor`**: tool-mode payload reporting flag, nested-executor presence, callable count, family active/total, verdict PASS/FAIL — read-only, executes no target tool.
  - **P4 — honest description** (`tool.description.onlyTool`, en+pt): family-recovery clause, native-fallback clause, `@doctor` clause, pi ≥ 0.99 floor. New i18n keys `onlyTool.err.*` (8) in both catalogs.
  - Battery RED-first: `only-tool-dispatch-classify` (9), `only-tool-envelope-errors` (7), `only-tool-family-guard` (5) + 3 legacy cases amended under Restriction 15 exception (a) (RF-1104 amendment, registered in `.agent/events.log`). RF-ONLYTOOL-ANY-02/06/07/09/11/12/15/18/19 registered in `tests/REQUIREMENTS.md`.
  - Pending phases: P0 spike (codemode/deferred/guarded on real pi), P1 local-pi bump to ≥ 1.4.0, P8 real-SDK e2e, per-family dispatch proofs (RF-ANY-01/03/04/05/16).


### Removed
- **`[DUMP]` envelope section, all six REPLs (user instruction 2026-10-25).** The section rendered only snapshot bookkeeping (path/bytes/key count) and proved nothing to the reader. One central removal in `buildEnvelopeSections` (`src/repl/envelope.ts`) kills it for Lua, Python, JavaScript, Julia, Shell and Lisp alike; `input.dump` stays an *accepted* field so no backend call site changes. `sharedSegment()` (the `shared=` / `shared=ERROR` merge segment) went with it — the cross-REPL merge outcome remains observable through `result.sharedState` and the journal. `ENVELOPE_CANONICAL_LABELS` drops `DUMP` (RF-CONF-06: the registry lists *rendered* sections); a legacy `## [DUMP]` header from an older session still parses via the parser's `?? bareLabel` fallback (api-versioning: writer retires, reader stays tolerant). **Unchanged:** the dump mechanism itself (Memento snapshots, `dumpOk` journaling) and the `[DUMP][ERROR]`/`[DUMP][ERRO]` failure marker inside `[OUTPUT]` (RF-DUMP-ERROR-LOCALE — a different convention). Battery: `tests/unit/envelope-no-dump.test.ts` (5, RED-first); `tests/unit/envelope-dump-shared.test.ts` deleted (covered abandoned behavior); 10 further files amended under Restriction 15 exception (a)+(d), registered in `.agent/events.log` (`dump_section_removed_from_all_repls`).

## [0.24.0] - 2026-10-21

### Removed
- **Dead code (sanitization pass, 2026-10-20).** `src/repl/luajit-integration.ts` + `src/repl/luajit-probe.ts` had zero production importers (only their own test) — deleted with `tests/unit/repl/luajit-probe.test.ts`. Twenty-two exported values with no reference anywhere in `src/` or `tests/` were deleted (`registerSbclRepl`, `registerJuliaRepl`, `annotateSnapshot`, `getRecentObservations`, `manualCompact`, `formatBytes`, `failReason`, `maybeCitationCheck` + its duplicate `CitationResult`/`CitationCtx` aliases in `redact.ts`, `resolveShellBin`, `quoteJsString`, `buildContextRecoverSnippet`, `parseContextRecoverOutput`, `buildPythonContextRecoverSnippet`, `SHELLREPL_EXTENSION_ROOT`, `BODIES_ENABLED_DEFAULT`, `resetUserPrefsForTests`, `resetToolchainBootstrapForTests`, `resetConsumeResolverForTests`, `resetNormalizeResolverForTests`, `resetHybridResolverForTests`, `_setClmBufferForTests`, `getClmBufferForSession`). Six orphan i18n keys from the synthetic subagent runner (`runner.kind.*`, `runner.mode.*`, `runner.summary.prefix`) dropped from both catalogs.
- **Bytecode in the published package.** `scripts/copy-assets.mjs` copied `src/python/**` verbatim, so 260 `.pyc` files (four `__pycache__` trees) shipped inside `dist/` (`package.json#files`). The copy now filters `__pycache__`/`*.pyc`, and the existing residue was purged from `src/` and `dist/`.
- **Stale `[SUBTASKS]` documentation.** `docs/POLYREPL_FEATURE_LIST.md` now marks the envelope row and §15 as REMOVED 2026-10-20.
- **`pyrepl.ts` misindented learner-CLI block** (cosmetic; no behaviour change).
- **`[SUBTASKS]` / `[SUBTAREFAS]` envelope section and its whole pipeline (user instruction 2026-10-20).** The section, the sub-LLM decomposition, the subagent dispatcher and the speculative fan-out / rerank hooks that existed only to serve them are gone: `src/repl/subtasks.ts`, `src/rlm/orchestrator.ts`, `src/rlm/jev_pre_router.ts`, `src/rlm/jev_rerank.ts`, `src/repl/jev_runtime_hooks.ts`, `src/python/helpers/jev_ranker.py`. Every REPL turn now issues **one fewer narrative sub-LLM call** (was 3-4, now 2-3) and no subagent fan-out; `POLYREPL_JEV_FANOUT` / `POLYREPL_JEV_RERANK` no longer have any effect. The envelope keeps its canonical order `ENV, MCP, HELPERS, SITUATION, LEARNING, STATE, INPUT, OUTPUT, REFLECTION, CONTEXT, DUMP, END`; a legacy envelope that still contains `## [SUBTASKS]` parses fine (unknown section, never breaks the others). Walks all six backends (Lua/Python/JS/Julia/Lisp/shell), the shared `runLearnerPipeline`, both i18n catalogs and the collapsed preview. Plan: `docs/REMOVAL_SUBTASKS.md`. Battery: `tests/unit/subtasks-removal.test.ts` (37). Existing tests that pinned the removed feature were deleted/edited under Restriction 15 exception (d) — registered in `.agent/tests_modified.json`.

### Added
- **MCP over a Unix socket for Julia / Common Lisp (RF-CONF-08..12, Option A).** The two backends no longer spawn `bun dist/mcp/cli.js` per MCP call: they talk to a per-project **broker** over AF_UNIX with NDJSON frames, and fall back to the CLI only when the socket is absent, refused, or disabled. New modules: `src/mcp/frame-codec.ts` (pure NDJSON codec, 1 MiB cap, partial-read safe), `src/mcp/socket-path.ts` (`sun_path`-safe hashed path + never-unlink-a-non-socket guard), `src/mcp/socket-server.ts` (Guard/Adapter over `McpManager`: token, frame size, lifecycle, 0600/0700, `unref`), `src/mcp/broker.ts` (process entry, 2 min idle exit, SIGTERM cleanup), `src/mcp/broker-spawn.ts` (lazy one-per-root bootstrap + kill switch).
  - Measured on this host: warm `mcp_call` **2.2 ms** median (1.9-3.9) over the socket vs **343.5 ms** median (333-362) through the one-shot CLI — **~156x**. `mcp_servers` (no server handshake): 0.05 ms vs 40.0 ms.
  - Budget parity: the turn travels in the frame and is consumed once by `McpManager.call`; a second call in the same turn answers `turn_budget_exhausted` (verified end-to-end against the real sequential-thinking server).
  - Bridges: Julia uses stdlib `Sockets` (no dependency), SBCL uses `sb-bsd-sockets` and one stream per connection; both keep the CLI as documented fallback. Pooled sessions republish `POLYREPL_MCP_SOCK`/`_TOKEN` every turn.
  - Shell: kept on the CLI by measurement (`socat -t` costs >= 1 s per call, CLI is 40 ms) but no longer swallows failures — a missing `bun` or empty output returns `{ok:false,error_class:"spawn"}`.
  - Kill switch: `POLYREPL_MCP_SOCKET=0`. Batteries: `mcp-frame-codec` (12), `mcp-socket-path` (6), `mcp-socket-server` (13), `mcp-broker-spawn` (6), `mcp-channel-wiring` (12).

### Changed
- **Six-backend conformance (RF-CONF-01..07, user instruction 2026-10-21).** The six REPLs now render the SAME envelope and run the SAME workflow, with only the documented per-language peculiarities differing:
  - `[DUMP]` is rendered by **all six** (it was absent in JS by RF-POLY-02-JS — now superseded — and in Lua/Python, which computed the dump and dropped it). Amends `RF-POLY-02-JS`; `tests/integration/jsrepl-output-hygiene.test.ts` + `jsrepl-context.test.ts` updated accordingly.
  - `AGENT_VERSION` is live in shell/Julia/Lisp (it was hardcoded `1`/`0`/`0`); `[ENV]` reports the real host `node=<version>` in Julia/Lisp (was `"?"`).
  - JavaScript short-circuits a pre-aborted signal like the other five (`[CANCELLED] jsrepl turn aborted before start`).
  - One shared guideline builder (`src/tools/conformance.ts#backendGuidelines`) feeds all six tools, so helpers/MCP/state/timeout guidance cannot reach one backend and miss the others; Julia/Lisp/shell gained the guideline set they never had.
  - An infrastructure failure is journaled as `session_error` (backend + message) by shell/Julia/Lisp, which previously left no trace in `.agent/events.log`.
  - `ENVELOPE_CANONICAL_LABELS` now lists all 13 rendered sections in render order (`SITUATION` and `RECOMMENDED_ACTIONS` were missing), so the localized reverse-map resolves `[SITUAÇÃO]`/`[AÇÕES_RECOMENDADAS]`.
  - Dead code: the unreachable Python ENV arm in `luarepl.ts` was removed.
  - Battery: `tests/unit/repl-conformance.test.ts` (38). Matrix + documented peculiarities: `tests/REQUIREMENTS.md` §"Six-backend conformance matrix".

### Changed
- **Unsupervised-learning parity across all six REPLs (RF-CONF-13 / RF-751, 2026-10-21).** The proactive-proposal gate (`takeProactiveProposal` → `triggerSurfaceMark` → `proactive_surfaced`) existed only in Lua and Python; it now also runs in JavaScript and in the shared `runLearnerPipeline` consumed by shell, Julia and Common Lisp, so the `[LEARNING]` card reaches every backend with the same behaviour. The duplicated card transform (`effectiveCardForProactive` in `pyrepl.ts` + an inline copy in `luarepl.ts`) is now ONE function, `withProactiveProposal` in `src/repl/learning-proactive.ts`, used by all four learner paths. Behaviour is unchanged while the learner is OFF (the default); battery: `repl-conformance` 50 (6 new) + `learning-proactive` 10 (5 new).

### Fixed
- **Lua 5.5 could not run a single turn (RF-L55-01, 2026-10-21).** Lua 5.5's interactive reader splits any physical input line at **512 bytes**, so the one-line-per-chunk protocol truncated the preamble (1677 B), dumps and long scripts: the statement never completed, the sentinel never arrived and `LuaReplSession.start()` waited 180 s (every Lua test hit its hook timeout). Long chunks are now spooled to `.agent/turns/<nonce>.lua` (0600, removed after the turn) and executed with a short `dofile("...")` line — identical semantics on 5.1-5.5, no line-length assumption. `LUAREPL_LUA` is also honoured by `start()` now (it was only read from `overrideBin`), giving operators a working escape hatch. Verified: session start on Lua 5.5.1 in 113 ms; full suite 3497/3497, 0 failed, 0 skipped.
- **Python kernel missed keys published by another REPL (RF-XLANG-03, 2026-10-21).** `PythonBackend` had no `sharedRefreshSnippet`, so a live kernel never saw a key another backend wrote after boot. It now merges the canonical map before every turn, filling ONLY missing keys (local values still win), unwrapping the legacy typed envelope and ignoring a corrupt/absent file. Tested against a real `python3` (4 cases: merge, envelope unwrap, corrupt, absent).

### Added
- **Shell MCP over the Unix socket (RF-CONF-14, 2026-10-21).** `mcp_servers`/`mcp_tools`/`mcp_call` now speak the per-project broker socket through a `python3` one-shot client (no new dependency), falling back to the `bun` CLI when the socket is absent/refused or `POLYREPL_MCP_SOCKET=0`; the kill switch and the structured `spawn` error are unchanged. Measured ~6-10 ms vs ~343 ms for the CLI. Battery: `tests/integration/shell-mcp-socket.test.ts` (4: socket path, call payload, CLI fallback, kill switch).

### Added
- **Warm learner channel (RF-LEARN-WARM-01/02, 2026-10-21).** The per-turn learner ran through `execFileSync` — TWO cold Python subprocesses per `polyrepl` turn (`recommend` before the envelope, `record-turn` after it), each behind a 25 s budget with `uv` re-resolving the environment: 14.1 s measured cold start, a blocking call that froze the turn (191 journaled `spawnSync uv ETIMEDOUT`) and held the `serializeSession` queue. ONE persistent child per session now speaks JSON lines (`src/repl/learner-channel.ts` + `src/python/learning/worker.py`): the module owns the policy (lazy spawn, single request in flight, timeout poisons the worker, abort releases the slot without killing it, protocol noise fails that request only) and the pipe sits behind a `LearnerWorkerHandle` seam. Measured: 3 requests → **1 spawn**, 2.4 s cold then 216 ms. `runRecommendCli`/`runRecordTurnCli` keep the synchronous contract when an `execute` executor is injected and return a Promise in production, awaited by all six backends with `signal` forwarded; every channel failure degrades to the CLI. Battery: `learner-channel` (8), `learner-turn-channel-wiring` (6).

### Changed
- **`learning/__init__.py` is lazy (RF-LEARN-LAZY-01).** Eleven eager submodule imports made every `python -m learning.recommend` pay `consolidate` → `train` → `reduce` → `autoencoder` (and numpy, where installed) before touching sqlite. PEP 562 `__getattr__`/`__dir__` resolves them on first use: `import learning` loads none of them, while every submodule, `MIN_PATTERN_SAMPLES` and `run_consolidation` still resolve. Battery: `learning-package-lazy` (4).
- **`auto_min_interval_s` is enforced (RF-LEARN-COOLDOWN-01).** The key was documented in `learning/config.py` as the detached-run cooldown and read by nobody, so the TS trigger spawned `python3 -m learning.consolidate` detached on every turn. The interval now comes from `.agent/learning/config.json` (default 300 s), "last run" is the consolidation card `ts` (no new state file), `<= 0` disables the throttle, a future `ts` never blocks forever, and the learner-off gate is unchanged. Battery: `consolidation-cooldown` (8).
- **Session class renamed for what it is (RF-NAMING-01/02).** `LuaReplSession` → `ReplSession` (`src/repl/session.ts`), `luaVersion` → `runtimeVersion`, and the duplicated private `luaBin` field is gone (respawn reuses the resolved `interpreterBin`). The class serves lua/python/js through `InterpreterBackend` and is not part of the export surface (`package.json#exports` = `.`), so consumers see no break. Battery: `session-naming` (6).

### Fixed
- **`ReplSession.start()` silently dropped the injected backend (RF-FACTORY-01, 2026-10-21).** The canonical factory built the session without `opts.backend`, so every caller received a Lua session: two "Python" tests in the battery were exercising Lua while asserting Python. The factory now forwards `opts.backend` and documents the `luaBin` override path; verified end-to-end — `ReplSession.start({ backend: new PythonBackend() })` reports `language: python`, executes, and writes `agent_state.py` plus the canonical JSON. `tests/integration/session-cold-start.test.ts` RF-FIX-LIB-11.1 is also mislabelled (titled Python, constructs the default session) — reported, not modified (Restriction 15).
- **Full suite at 3540/3540, 0 failed, 0 skipped** after provisioning the toolchain the battery needs (Lua 5.5.1, SBCL, Julia, `jj`, `zstandard`, `procps`) — the previous "green" claims were host-conditional.

## [0.22.0] - 2026-10-20

### Added
- **Native MCP support in all six REPLs (RF-NMCP-001..019, commit `8fc36811`).** MCP servers configured in `.pi/mcp.json` / `.pi/.mcp.json` / `.pi/mcp-adapter.json` / `~/.pi/agent/*` are now first-class: 5-file config chain with per-name merge and `${VAR}` expansion restricted to env/headers; stdio and streamable-HTTP transports with full lifecycle (`initialize` → `notifications/initialized`, `Mcp-Session-Id`); lazy connect, single-flight, idle stop, circuit breaker and a persisted tool catalog; `mcp.servers/tools/call` in Lua/Python/JS and `mcp_servers/mcp_tools/mcp_call` in shell/Julia/Lisp (one-shot CLI); the one-shot `[MCP]` envelope section; sub-LLM tool hooks with a bounded loop; `destructiveHint` gated by `/polyrepl unsafe`; `POLYREPL_MCP=0` kill switch.
- **RF-NMCP-020 — ONE MCP tool execution per polyrepl invocation (user instruction 2026-10-19).** — ONE MCP tool execution per polyrepl invocation (user instruction 2026-10-19).** The allowance is exactly one `tools/call` per `polyrepl` tool execution, enforced at the single chokepoint `McpManager.call()` so the REPL host-call channel (Lua/Python/JS), the sub-LLM `mcp_call` hooks, normalized-name calls and the shell CLI shim all share it. Discovery (`servers`/`tools`/`tools/list`) stays free. A failed attempt (unknown server/tool, disabled, needs-auth, timeout) still burns the slot: the agent must wait for the NEXT polyrepl execution. Cross-process enforcement uses an atomic per-turn marker under `.agent/mcp/turns/<turn-id>.used` (`wx`), removed by `endMcpTurn()` in a `finally` block; orphan markers older than 6 h are swept. The ledger fails CLOSED (`budget_unavailable`) when it cannot be written. Refusals return `error_class: turn_budget_exhausted` with an actionable message, are journaled, and never reach a server, the breaker or `stats().calls`.
  - `src/mcp/turn-budget.ts` (new), `McpManager.call` guard, `polyrepl` wrapper, per-turn env injection in ALL out-of-process shims (shell `bridge.mjs`, Julia `julia-session.ts` → `ENV`, Lisp `sbcl-session.ts` → `sb-posix:setenv`) using `POLYREPL_MCP_TURN_ID`/`POLYREPL_MCP_TURN_DIR`, i18n tool description/guideline + `[MCP]` hint, sub-LLM meta-tool description.
  - Batteries: `tests/unit/mcp-turn-budget.test.ts` (15), `tests/unit/mcp-manager-call-budget.test.ts` (13), `tests/unit/mcp-cli-kill-switch.test.ts` (2), `tests/integration/mcp-one-call-per-turn.test.ts` (19: Lua, JS, shell, Julia, Lisp, sub-LLM parity, kill switch). Registration in `tests/REQUIREMENTS.md` (RF-NMCP-020, RF-NMCP-011 taxonomy, RNF-NMCP-006).

### Changed
- **RF-167 — at most 3 subtasks per polyrepl invocation (user instruction 2026-10-20).** `SUBTASK_MAX_COUNT` drops from 16 to **3** (1 trunk + up to 2 non-trunk): with the decomposition sub-LLM a turn now issues at most 3 RLM calls (decomposer + 2 subagents), i.e. **4 LLM invocations per polyrepl call** including the main agent. The cap is enforced by the parser (trunk is reordered first, then sliced) and stated in the decomposition prompt.
- **The [SUBTASKS] pipeline now runs in ALL six backends.** JS got the inline wiring (it had the RLM but no decomposition), and Julia/Common Lisp/POSIX shell got it through `runLearnerPipeline`, which returns the decomposition + dispatch evidence consumed by `buildEnvelope`. The decomposition prompt is language-aware (label + fence for lua/python/js/julia/lisp/shell), the synthetic subagent runner is shared (`createSyntheticSubagentRunner`), and the degradation path (no model) still renders the section with the synthetic trunk (RNF-27).
- Batteries: `tests/unit/subtasks-turn-cap.test.ts` (6), `tests/integration/subtasks-all-repls.test.ts` (6 backends).

### Fixed
- **Kill switch (`POLYREPL_MCP=0`) did not reach the shell/Julia/Lisp shims.** `src/mcp/cli.ts` now refuses every operation with `{ok:false,error_class:"disabled"}` (exit 0) and `POLYREPL_MCP` survives the shell env whitelist.
- **Flaky JS bridge tests under full-suite load (test harnesses).** The readers in `tests/helpers/js-bridge-harness.ts` and seven `tests/integration/js-*.test.ts` files parsed stdout per chunk with no cross-chunk buffer; the bridge boot frame is ~38 KB (> PIPE_BUF), so a split read discarded the frame and the test hung until its timeout. All readers now keep a partial-line buffer. Assertions unchanged (infrastructure-only, Restriction 15 exception (c)).
- **Abort-path crash in `LuaReplSession.writeAndCollect` (TDZ).** `cleanup()` referenced `onData` before its `const` declaration; an already-aborted signal reached cleanup first and crashed with `Cannot access 'onData' before initialization` instead of cancelling (`tests/integration/jsrepl-tool.test.ts`, RF-09/RF-778). The handler binding is now a hoisted optional and the listener removal is guarded.

## [0.21.2] - 2026-10-16

### Fixed
- **Cross-REPL helper parity (RF-HELPER-PARITY-01..08 / RF-HELPER-AVAIL).** "Not all helpers are available in the REPLs" is closed on every backend. The canonical catalog in `src/repl/helper-catalog.ts` now records the native symbol per language (Lua/Python/JS/Julia/SBCL/Shell) and `helpersMissingFor()` + `tests/unit/repl/helper-parity.test.ts` fail by name when a backend drops one of the 13 canonical helpers.
  - **Python**: `helpers.path.*` (the pathlib additions), `helpers.skills.export/import_/sync` (RF-644), `helpers.learn.status_card` and the learner/verdict surface (RF-613) are registered; new canonical `crypto` pack (`sha256`, `sha512`, `hmac`, `random_bytes`, `random_uuid`, `base64_*`), `json.pretty` and `sh.has`. Packs whose optional third-party dependency is missing (`df`/`duck`/`pdf`/`webextract`/`feeds`/`retry`/`log`/`schedule`/`shell`/`psutil`) stay registered as a degraded namespace that raises a clear `RuntimeError` instead of disappearing, so `helpers.df`/`helpers.pdf`/`helpers.retry` exist in every environment.
  - **Lua**: new `crypto.random_uuid`; `path.join` accepts the canonical varargs signature (`path.join('a','b')`) in addition to the parts table; `json.pretty` no longer misclassifies every object as an array (it returned `[]` for `{"a":1}`); the turn parser strips interactive prompt prefixes before sentinel matching so a `> <<LUAREPL:...>>` frame is not lost.
  - **Discovery caps**: the Julia/SBCL/Shell `[HELPERS]` catalogs no longer truncate at 30/40 lines, which hid `helpers.sh.has`, `helpers.crypto.*`, `state_*`, `sys_*` and `time_*` from the one-shot gate.
  - **JS**: `helpers.sh.run` accepts numeric-string/options-object timeouts, maps a real timeout to exit code 124 and preserves partial output; `helpers.psutil.list_processes` returns the clean `[null, error]` tuple instead of throwing `TypeError` when the process table is unreadable.
  - **Julia**: the `PolyreplHelpers` module gains `helpers.fs/json/path/sh/crypto` namespaces (plus `sh.has`, `json.pretty`, `sh.has`, `random_bytes`) and the bridge aliases it as `helpers`, so the canonical call shape resolves in Main; a `catalog()/list()/search()/help()` discovery surface is exposed.
  - **SBCL**: canonical dotted symbols (`helpers.fs.read-file`, `helpers.json.pretty`, `helpers.sh.has`, `helpers.crypto.*`) alongside the historical bare names; `json-pretty`; the `sha256` fallback now feeds `sha256sum` through a string stream (the bare string was interpreted as a pathname) and `random-uuid` uses OS entropy via `/dev/urandom`; `random-bytes`, `file-exists`, `mkdir-p` and a varargs `join-paths` fix.
  - **Shell (SHREPL)**: new `proc.sh`, `bench.sh` and `crypto.sh` packs (the plan's missing `proc`/`benchmark`) plus `json_pretty`, `time_iso_now`, `time_sleep_ms`, `sys_pid/cwd/platform/env` and `fs_find/stat/count_lines/copy/move/rm`.
- **Production helper-catalog path (Julia/SBCL).** `package.json#files` ships only `dist/`, so `juliaRepl`/`sbclRepl` read `(helpers catalog unavailable)` from the absent `src/` copy; the tools now prefer `src/` (dev) and fall back to the shipped `dist/<lang>/helpers.*`.

### Added
- **SHREPL runtime helper discovery (RF-SH-006).** The shell REPL now exposes the same self-documenting surface as the other five backends, callable from inside the session: `helpers.catalog` (packs + one-line summaries), `helpers.list [pack]`, `helpers.search <keyword>` and `helpers.help <name>`. The discovery parses the loaded `*.sh` packs at runtime (using the comment line above each function as its summary) and understands the `POLYREPL_HELPERS_DIR` exported by the bridge/backend prelude; internal `__*` helpers are never listed. The one-shot `[HELPERS]` section appends the discovery hint so the agent learns the entry points on the first turn, and every shell helper gained a one-line summary comment.
- `docs/HELPERS_PARITY.md` — canonical helper -> native symbol matrix for all six REPLs.
- Batteries: `tests/unit/repl/helper-parity.test.ts` (6-language coverage), `tests/unit/python/helpers_canonical_parity.test.py`, `tests/integration/helpers-canonical-lua.test.ts`, `tests/integration/js-helpers-canonical.test.ts`, `tests/unit/shell-helpers-discovery.test.ts` (7 SHREPL discovery cases).

### Validation
- `npx tsc --noEmit` → 0 errors; `npm run build` → 0 errors; `scripts/gen-js-helpers.mjs --check` → JS bundle in sync (44 packs).
- Full `vitest run`: 3335 passed / 1 failed (the pre-existing environmental `ci-test-py-script` venv-provisioning timeout; zero regressions), plus the real-interpreter scenario suites (Lua 5.4/5.5, Python kernel, Julia 1.10, SBCL) green.

## [0.21.1] - 2026-10-16

### Fixed
- **AGENT_STATE is now shared with SHREPL (RF-XLANG-02 / RF-SH-047).** The shell backend only persisted its native `agent_state.sh`, so a key registered in `AGENT_STATE` under SHREPL was invisible to LUAREPL/PYREPL/JSREPL/JULIAREPL/LISPREPL and vice versa. `ShellSession` (`src/shell/bridge.mjs`) now joins the canonical `.agent/snapshots/agent_state.json` map used by the other five runtimes: shared keys are injected existence-guarded (single-quoted data, before the `START` sentinel) on every user turn — so a key written by another REPL mid-session appears without respawn — and each framed turn dumps `AGENT_STATE` as NUL-separated raw bytes (`agent_state.sh.kv`, 0600) and merges it back under the sibling `.lock` (atomic temp+rename, 0600, corrupt/missing recovered). The session's own keys win, foreign keys are preserved, structured JSON text is promoted both ways (Lua table `<->` shell string), and the native snapshot contract is unchanged. `sharedState: false` keeps internal learner plumbing turns out of the bridge.
- **Mid-session refresh parity for the pooled JS/Julia/SBCL sessions (RF-XLANG-03).** These sessions only read the canonical map at boot, so a key another REPL wrote while the session stayed alive was invisible until respawn. `JsBackend.sharedRefreshSnippet` + `LuaReplSession.refreshSharedState` (called by `jsreplTool` before each turn), `__polyrepl_load_state!` per frame (Julia) and `refresh-agent-state` per frame (SBCL) now fill ONLY missing keys (local state always wins); a broken map is a silent no-op and a refresh failure is journaled (`shared_state_refresh_failed`) without breaking the turn.
- **Shell-side canonical-map lifecycle and observability (RF-XLANG-04 / RF-SH-048).** `unset` in the shell now removes the key from the canonical map (tracked previous-key set; foreign keys preserved), the NUL sidecar is consumed exactly once and removed, `[DUMP]` reports `shared=<path> keys=N [removed=N]` (or `shared=ERROR <reason>`; legacy bodies without `shared` stay byte-identical), a blocked/failed merge is surfaced in `result.sharedState` and journaled as `shell_shared_state_merge_failed`, and the bounded lock wait is configurable (`sharedStateLockTimeoutMs`, default 2000 ms).
- **Dead-code removal.** `src/repl/backend-julia.ts` and `src/repl/backend-sbcl.ts` had zero consumers and silently ignored `jsonPath` (divergence risk against the live `julia-session`/`sbcl-session` bridges) — deleted. `ShellSession.persistSync` was unused and would have wiped the snapshot from a fresh empty shell — deleted. The discovery modules (`backend-{julia,sbcl}-discovery`) are kept and still used.

### Added
- **Cross-REPL sharing matrix documented** (G5) in `README.md`: native snapshot, mid-session refresh and same-key precedence for all six runtimes, plus the merge/delete/journal invariants.

### Tests added
- `tests/unit/shell-state-sharing.test.ts` (31), `tests/integration/shell-lua-state-sharing.test.ts` (4), `tests/integration/shellrepl-shared-state.test.ts` (4), `tests/integration/js-shared-state-refresh.test.ts` (3), `tests/integration/julia-sbcl-shared-state-refresh.test.ts` (2), `tests/unit/envelope-dump-shared.test.ts` (3) — real bash/Node/Lua/Julia/SBCL subprocesses, hostile quoting, corrupt/locked map, concurrent cross-process writers, delete propagation, sidecar lifecycle, journal/dump observability and sensitivity-verified regression coverage.

### Tests modified (Restriction 15 exception (a) — documented RF amendment RF-XLANG-04)
- `tests/unit/shell-state-sharing.test.ts` (mode 0600 test): the sidecar assertion (`agent_state.sh.kv` exists with 0600) contradicted the new RF-XLANG-04 lifecycle requirement (sidecar consumed and removed per turn); replaced by the canonical-map 0600 assertion + a `buildStateKvCall` hardening assertion. Registered in `AGENT_STATE.tests_modified`.

### Validation
- `bun run lint` (`tsc --noEmit`) → 0 errors; `bun run build` → 0 errors/warnings.
- Targeted suites green; the pre-existing environment failures in this container (pt-BR locale-dependent `DEGRADED` message, one-shot bash perf budget, toolchain PATH, `test:py` load timeout) reproduce identically on the pristine tree.

## [0.21.0] - 2026-10-15
### Added
- **POSIX Shell REPL (SHREPL) as the 6th REPL backend (RF-SH-001..038 + RNF-SH-001..005).** `/polyrepl shell on|off|bash on|sh on` activates the persistent bash session with `.agent/snapshots/agent_state.sh` persistence via `declare -p` + `shopt -p`, restored on respawn. `ShellBackend` (`src/repl/backend-shell.ts`) implements the existing `InterpreterBackend` seam additively (Branch-by-Abstraction, RF-99); `repl-toggle.ts`/`builtin-toggle.ts` expose the subcommand + menu row; `EnvelopeInput.env` accepts `{ lang: "shell" }` and the `[INPUT]` fence renders as `bash`. Default OFF (`__polyrepl_shell_active__`). The five pre-existing routes (Lua/Python/JS/Julia/SBCL) are untouched.
- **Real `shellrepl` execution** (`src/tools/shellrepl.ts` + `ShellSession` in `src/shell/bridge.mjs`): a persistent non-interactive `bash` process keeps plain vars, functions, aliases and cwd across turns (RF-SH-011..014); `AGENT_STATE`/`shopt`/cwd are snapshotted after every turn; timeout/abort SIGTERM/SIGKILL the process group; `exit 0` shuts down gracefully; `.bash.pid` enables stale-orphan reaping (>60 s).
- **Safety + secret hygiene** in the bridge: whitelist env strip (PATH/HOME/LANG/TERM/EDITOR/PWD/SHLVL/_) with a case-insensitive secret regex (P-02); `classifyShellRisk` blocks recursive `rm`, `dd of=/dev/*`, `mkfs`, fork bombs, `chmod 777 /`, `find / -delete` and indirect vectors (`shutil.rmtree`, `awk system()`) unless the approval is armed; `unsafe_confirm: true` (direct `shellrepl` tool param) or `/polyrepl unsafe` (one-shot state flag, consumed by the next shell turn) both unlock exactly one turn (RF-SH-020/021 + audit P-07); exclusive-create flock with stale reclaim + `flock -w 5` in the real persist path (P-03).
- **Immediate `/polyrepl on|off` (RF-SH-039).** The activation guard now hard-enforces the persisted `__polyrepl_tool_active__` flag (re-adds/removes `polyrepl` on every hook pass, so a host tool-set rebuild cannot silently undo the switch), the command threads `ctx.cwd` and writes/read the SAME project root, and a new `tool_call` hook (`polyreplToolCallGate`) blocks a still-declared tool mid-turn while OFF. `/polyrepl on` restores the tool in the same command frame.
- **Full learner/JEV parity for shell (RF-SH-026/027).** Shell turns now run `runLearnerPipeline` + `recordLearnerTurn` like Lua/Python/JS/Julia/SBCL: `[CONTEXT]` via `AGENT_STATE.context` shell snippets, `[SITUATION]`, `[RECOMMENDED_ACTIONS]`, `[LEARNING]`, `[REFLECTION]`, telemetry, (environment, action, score) pair, consolidation and the journal `turn` event (`language:"shell"`). `classifyShellFailure` maps `command not found` / path/permission / syntax errors to `DEGRADED:` (journal `shell_degraded`, `details.degraded`). Language unions (`ContextLanguage`, `ReflectionLanguage`, `SituationEvidence`, `LearnerPipelineLanguage`), `AGENT_STATE_BACKENDS`, the Python `envcapture` denylist and the TS situation mirror all accept/strip `shell`.
- **Persistence widened + memory guard (audit P-08).** The snapshot now also round-trips `set -o` options, functions and aliases; retained stdout is capped (`outputTruncated`) so a runaway producer cannot grow the Node heap; 50-line heredoc coverage added. Panel `REPL_CHOICES` includes `shell`.
- **Discoverability, guard wiring and routing coverage.** `/polyrepl unsafe` is listed in the text menu, the interactive panel commands page and the usage strings (RF-SH-042); the per-turn activation guard is now real and root-aware (`src/repl/builtin-guard.ts`) and invoked by all six backend tools (RF-SH-043); a routing test proves `polyrepl` with the persisted `shell` hint executes through `shellrepl` (RF-SH-044); `backend-shell.ts` composes the bridge sentinel/state helpers instead of duplicating their literals (RF-SH-045); `spawnShellSync` no longer double-sources the snapshot; RNF-SH-001/005 timing envelopes covered by `tests/unit/shell-perf.test.ts`.
- **Canonical validation closed (2026-10-15).** The full gate was reproduced in a CI-parity environment (Lua 5.5, Python 3.14/uv, SBCL 2.2.9, Julia 1.10.10, procps, jj): `vitest` **3269/3269 passed** (349 files) and `bun run test:py` **86 Python files passed**; `tsc --noEmit` and `bun run build` 0 errors. `scripts/test-python.sh` gained `POLYREPL_TEST_PYTHON_VENV` (reuse a pre-provisioned test venv) and now installs `typesafe-sdk` for the Jev Python batteries; `docs/CI.md` documents both knobs and the Linux-only matrix.

### Changed
- **SHREPL is now the default REPL after install on Linux (RF-140 amended 2026-10-15 by explicit user instruction).** `DEFAULT_REPL` resolves to `"shell"` on Linux and remains `"python"` elsewhere (macOS ships bash 3.2 without associative arrays; Windows has no bash). A fresh install with no persisted hint bootstraps `__polyrepl_last_used_language__: "shell"` at `session_start`; an existing user hint is never clobbered (`/polyrepl python on` or `/polyrepl lua on` switches back). The panel cycle and all no-hint routing follow the platform default.

### Fixed
- **SHREPL session recovery (docs/SHREPL_SESSION_ERROR.html):** `parseBridgeOutput` now strips degenerate AND non-degenerate nested sentinel pairs (`START` immediately followed by `END` no longer desynchronizes the parser); `ShellBackend._probeVersion` compiles again (static `spawn` import); `ShellBackend.discover` follows the documented bash5.1 > bash5 > bash4 > dash > sh priority and accepts `SHREPL_BASH`; `buildTurnChunk` emits real newlines instead of bash `printf %n`; the `AGENT_STATE` array is associative in every surface.

### Tests added
- `tests/unit/shell-session.test.ts` (15), `tests/unit/shell-safety.test.ts` (10), `tests/unit/repl-toggle-shell.test.ts` (8), `tests/integration/shellrepl-execute.test.ts` (5); expanded `backend-shell` (14), `shell-bridge-protocol` (7), `shell-bridge-env-strip` (3), `shell-bridge-flock` (3), `shell-bridge-spawn` (4), `shellrepl-tool` (3), `polyrepl-shell-dispatch` (1). Full matrix: `docs/REQUIREMENTS_SHELL.md`.

### Tests modified (Restriction 15 exception (b) — assertions contradicted RF-SH contracts)
- `tests/unit/shell-bridge-env-strip.test.ts` (RF-SH-029b): expected blacklist semantics (`totally_normal` kept) contradicting audit P-02/RF-SH-029a whitelist; assertion amended to `undefined` with in-file evidence.
- `tests/unit/backend-shell.test.ts` (RF-SH-007b): required the literal `AGENT_STATE=` in `restoreSnippet`; hydration is done by `source`, so the assertion now requires the quoted source line + the `declare -A AGENT_STATE` re-arm.
- `tests/unit/polyrepl-panel-model.test.ts` (RF-330-PANEL-3): the REPL cycle choice list gained `shell` (new requirement RF-SH-040); the assertion now expects `[lua, python, js, julia, lisp, shell]`.
- `tests/unit/polyrepl-panel-gate.test.ts` (RF-330-PANEL-11): the REPL cycle now covers all six backends, so the expected sequence gained `shell` before the wrap back to `python`.

## [0.20.1] - 2026-10-15

### Fixed
- **Lua REPL output hygiene: readline echo stripped (RF-ECHO).** A readline-linked Lua interpreter (distro lua5.4 and a readline-built lua5.5) echoes the submitted physical chunk back to stdout. The echo leaked into `[OUTPUT]` and made `parseContextReadOutput` decode the chunk as a previous context — the first turn took the merge path (`CTX-MERGED`) and `tests/integration/context.test.ts` failed. `stripReplNoise` now removes the echoed FIRST line (line-level detection; readline duplicates a character at every wrap boundary, so byte-exact matching is impossible) and normalises CR. 3 new tests in `tests/unit/protocol-frames.test.ts`; `session.ts` passes the sent line on all four resolution paths.
- **RF-12 session boundary vs per-session opt-in.** `session_start` always enforces the shipped default (builtins off), while a persisted `/polyrepl builtin on` is still honoured by `before_agent_start` and the per-turn guard for the rest of the session (`applyToolActivationGuard(..., { ignoreBuiltinOptIn: true })` at the boundary only). Restores the `tests/integration/registration.test.ts` contract without undoing the toggle fix.
- **Test-runner reproducibility.** `scripts/test-python.sh` honours `POLYREPL_TEST_PY_JOBS` (default 4, CI unchanged) so constrained hosts can lower Python-test parallelism instead of hitting the 15 s subprocess budgets (`python-framework-auto-register` cold imports under 4-way load).

### Added
- **Automatic Julia/SBCL toolchain provisioning (RF-BIN-01..12).** Installing the package now provisions the interpreters behind `juliaRepl`/`sbclRepl` through three fail-soft layers: a detached `postinstall` hook, the background bootstrap at `session_start` (opt-out `POLYREPL_AUTOINSTALL_BINARIES=0`), and `/polyrepl binaries install|status`. Package managers first (`brew`, `apt-get`/`dnf`/`yum` as root, `juliaup`) with pinned official tarballs as fallback (Julia 1.10.10, SBCL 2.4.0); user-scoped toolchains under the XDG data dir, absolute paths recorded and exported as `POLYREPL_JULIA`/`POLYREPL_SBCL`; idempotent, throttled (6 h), process-locked and never fatal. 11 tests in `tests/unit/repl/toolchain-bootstrap.test.ts` (injected download/extract/manager deps).

### Fixed
- **JULIAREPL/LISPREPL turns respond with the canonical envelope (RF-JR-91 / RF-LP-91).** `juliaReplTool.execute` and `sbclReplTool.execute` now render `## [JULIAREPL]` / `## [LISPREPL]` plus `[ENV]/[HELPERS]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]` (including the infrastructure-error path) instead of returning raw text. `buildCollapsedPreview` gained the Julia/Lisp header cases that previously fell through to `[LUAREPL]`. The `[DUMP]` section reports the canonical AGENT_STATE snapshot path.
- **`/polyrepl builtin on|off` and `/polyrepl extension on|off` now stick (RF-TOGGLE-IMMEDIATE).** The explicit choice is persisted under `__polyrepl_builtin_user_pref__` / `__polyrepl_extension_user_pref__` in `.agent/polyrepl-state.json` and the per-turn guard (`session_start`, `before_agent_start`, and the builtinGuard fired inside each polyrepl call) honors it instead of re-deactivating the family on the next turn. `/polyrepl on|off` applies the guard in the same command frame. The guard moved from `src/index.ts` to `src/tools/builtin-toggle.ts` (re-exported) so the command can apply it without a circular import.
- **CLM status uses TOKENS and always shows the mirror (RNF-CLM-TOKENS / RNF-CLM-TOKENS-MIRROR).** `/polyrepl clm status` and the `/polyrepl` panel report `managed`/`injected` as estimated tokens (chars / 4) and the physical `LIVE_CONTEXT.md` path is always surfaced (the panel renders it project-relative to preserve RNF-330-PANEL-8). Byte counters remain in the machine-readable DTO.
- **[HELPERS] catalog is one-shot per SESSION on every backend (RF-HELPERS-ONCE / RF-JR-92 / RF-LP-92).** The gate is now a single shared session-scoped module (`src/repl/helpers-gate.ts`, re-exported by `src/tools/polyrepl.ts`) consumed by Lua/Python/JS/Julia/Lisp; `session_start` and `/compact` re-arm it through the entry point. Previously Julia/Lisp printed the full catalog on EVERY call (no gate), while Lua/Python/JS kept private per-process flags that were never re-armed (and the flag re-armed by `src/index.ts` lived in `polyrepl.ts` but was never consumed — dead code). 4 RED-first tests added in `tests/unit/helpers-gate-session.test.ts`.
- **Julia/Lisp unsupervised-learning + typesafeai parity (RF-JR-93 / RF-LP-93 / RF-JEV-PARITY-01).** `juliaReplTool` and `sbclReplTool` now run the same per-turn pipeline as Lua/Python/JS through the shared `src/repl/learner-pipeline.ts`: `[CONTEXT]` (base64 JSON snippets), `[SITUATION]`, `[RECOMMENDED_ACTIONS]`, `[LEARNING]`, `[REFLECTION]` with JEV `jevDeps`, telemetry, the (environment, action, score) pair and detached consolidation; output truncates at 50 KB / 2000 lines. `ContextLanguage`/`SituationEvidence.language`/`ReflectionLanguage` and the Python `envcapture` denylist accept Julia/Lisp; the JS surface now also loads the `TYPESAFE_API_KEY` credential. Tests: `tests/unit/tools/julia-sbcl-learner.test.ts` (4) + `tests/unit/context-julia-lisp.test.ts` (5).

### Tests modified (Restriction 15 exception (b) — the old tests codified the pre-fix byte unit)
- `tests/unit/polyrepl-panel-clm-status-rows.test.ts` (RF-CLM-PANEL-STATUS-03/04/07): expectations updated from `B`/`0 B` to `tok`/`0 tok` and RF-CLM-PANEL-STATUS-09 added for the mirror row.
- `tests/integration/clm/clm-status-metrics.test.ts` (RF-CLM-STATUS-METRICS-06): text assertion updated from `11 B` to `managed=3 tok`; the `managedBytes: 11` DTO assertion is kept.

### Validation
- `npx tsc --noEmit` → 0 errors
- Focused suites green: `envelope`, `polyrepl-render-collapsed`, `polyrepl-*-toggle`, `clm/status-summary`, `polyrepl-panel-*`, `integration/clm/clm-status-metrics`, `tools/julia-sbcl-repl` (~300 cases).
- `npm run build` → 0 errors; `dist/` refreshed.
- Full `tests/unit` run in this container: 2479 passed / 35 failed — all failures are environmental (no Lua interpreter, no `zstandard`/ipykernel/uv-managed Python, no Julia/SBCL binaries), unrelated to this change.

## [0.18.1] - 2026-10-14

### Changed
- **Julia/SBCL shared state interoperability:** the runtime bridge contract is the raw, uncompressed JSON key/value map at `.agent/snapshots/agent_state.json`; bridge writers merge unrelated keys and use temporary-file replacement, with lock-directory coordination in all five runtime families (Lua, JavaScript, Python, Julia and SBCL). Unsupported runtime-only values are omitted from persisted snapshots instead of making otherwise valid evaluation fail.
- **CLM context projection and session identity:** the context document now parses and validates the full envelope, projects editable message bodies and non-protected removals, rejects stale/duplicate/reordered/forged metadata and protected-boundary mutations, and escapes embedded marker prefixes. CLM tools and lifecycle hooks share one host-session resolver.
- **CI and maintenance docs:** CI provisions `uv` explicitly; JuliaREPL/LISPREPL usage guides and ADRs are added; stale future-dated empty changelog headings were removed.

### Fixed
- **CLM: `MirrorStore` no longer leaks directories (RF-W2).** `MirrorStore.create()` was previously using `mkdtemp` with a UUID slice + PID suffix on every call, creating a fresh `pi-clm-polyrepl-cli-<pid>-<random8>-<random4>/` directory per invocation. Over time this filled `<projectRoot>/.agent/clm/` with hundreds of orphan directories. The fix replaces the random-suffix scheme with a **deterministic per-`sessionId` directory** at `<baseDir>/pi-clm-polyrepl-<safe-id>/`, with reuse when the directory already exists. Parent directory is created with `mkdir({ recursive: true })` so the path works even on first run. 4 RED-first tests added in `tests/unit/clm/mirror-store.test.ts` (default baseDir under `.agent/clm`, deterministic naming, reuse on duplicate `sessionId`, `LIVE_CONTEXT.md` filename). 1 existing F-01 test updated to assert the new reuse contract (logged as Restriction 15 exception (b): the old test codified the bug). **Result: 12/12 tests green in `mirror-store.test.ts`; 274/274 in `tests/unit/clm/`; `tsc --noEmit` clean; `bun run build` clean.** Cleanup: 35 pre-fix orphan directories removed from `.agent/clm/`.

### Validation
- `bunx --no-install vitest run tests/unit/clm/` → 274 passed (33 files, 22s)
- `bunx --no-install tsc --noEmit` → 0 errors
- `bun run build` → 0 errors, 0 warnings, 44 packs generated

### Added
- **Typed `AgentStateDocument` utility (RF-AGENT-STATE-01..08).** `src/repl/agent-state.ts` provides versioned documents, legacy detection/migration, atomic writes and type-tagged wrappers, covered by 8 tests in `tests/unit/repl/agent-state-canonical.test.ts`. This utility is distinct from the active interpreter exchange file: runtime sessions share JSON-shaped values in `.agent/snapshots/agent_state.json` as a raw UTF-8 JSON map. The distinction and remaining boundaries are documented in `docs/GENERAL_FIX_PLAN.md` and `tests/REQUIREMENTS.md`.
- **Helper catalog (RF-HELPER-PARITY-01..06).** New `src/repl/helper-catalog.ts` defines the master catalog of every helper exposed in the REPLs. `hasHelper` and `validateCatalogUniqueness` provide runtime introspection. 6 RED-first tests in `tests/unit/repl/helper-catalog.test.ts`.
- **LuaJIT detection + version probe (RF-LJ-01..03 / RNF-LJ-01).** New `src/repl/luajit-probe.ts` — `detectLuaJit({paths, timeoutMs})` runs `<bin> -v` with SIGKILL on hang, parses the stderr banner via `parseVersion`, returns `{version, path}` or `null`. Ignores non-LuaJIT binaries (e.g. plain Lua). Companion module `src/repl/luajit-integration.ts` provides `chooseLuaInterpreter` for backend selection. 4 RED-first tests in `tests/unit/repl/luajit-probe.test.ts`. Plan reference: `docs/LUAJIT_DEVELOPMENT_PLAN.html` (Marco 1).
- **Julia REPL backend (RF-JR-01..RF-JR-28).** New `src/repl/backend-julia-discovery.ts` (low-level discovery) plus `src/repl/backend-julia.ts` (`JuliaBackend implements InterpreterBackend` — all 14 methods). New `src/tools/juliaRepl.ts` registers `juliaReplTool`. `PolyreplLanguage` and `ReplLanguage` type unions extended to include `"julia"`. Delegate routes `julia → juliaReplTool`. Toggle `/polyrepl julia on|off` is now functional. 3 RED-first discovery tests in `tests/unit/repl/backend-julia-discovery.test.ts`. Plan reference: `docs/JULIAREPL_DEVELOPMENT_PLAN.html` (Marco 1+2).
- **SBCL (Common Lisp 2.4 LTS) REPL backend (RF-LP-01..RF-LP-28).** New `src/repl/backend-sbcl-discovery.ts` plus `src/repl/backend-sbcl.ts` (`SbclBackend implements InterpreterBackend` — all 14 methods). New `src/tools/sbclRepl.ts` registers `sbclReplTool`. Delegate routes `lisp → sbclReplTool`. Toggle `/polyrepl lisp on|off` is now functional. 3 RED-first discovery tests in `tests/unit/repl/backend-sbcl-discovery.test.ts`. Plan reference: `docs/LISPREPL_DEVELOPMENT_PLAN.html` (Marco 1+2).

### Added (Marco 3+ runtime)
- RF-JR-44..48: stateful Julia REPL session (julia-session.ts) with persistent AGENT_STATE across tool calls
- RF-LP-44..48: stateful SBCL REPL session (sbcl-session.ts) with persistent *agent-state* across tool calls
- RF-JR-21..28: juliaRepl tool routes through getJuliaSession()
- RF-LP-21..28: sbclRepl tool routes through getSbclSession()
- Stateful tests moved to tests/scenario/ (require real julia/sbcl binaries)

### Validation
## [Unreleased] - JSREPL (JavaScript REPL) - third language backend

> Status: **partial** (core architecture working; integration tests + docs pending).
> Plan: `docs/JSREPL_PLAN.md`. ADR: `docs/adr/0010-jsrepl-runtime.md`. RF-763..784 + RNF-808..812 added to `tests/REQUIREMENTS.md`.
> Superseded - kept as the JSREPL pre-release record; the feature shipped in `[0.16.0]`..`[0.16.2]`.

### Added
- **JSREPL** — Node.js >= 18 third Adapter behind `InterpreterBackend` (RF-99 consolidation). Zero new npm dependencies.
- New tool `jsreplTool` mirroring `luareplTool`/`pyreplTool` structure. 3-arm delegate in `polyrepl.ts`.
- `/polyrepl js on|off|activate|deactivate` — 3-way mutual exclusion (js on ⇒ lua+python off; js off ⇒ python on).
- `src/js/bridge.mjs` — child-process bridge with sentinel+nonce protocol, `node:vm.runInThisContext` engine, async IIFE for TLA. 6/7 probes passing.
- `src/repl/backend-js.ts` — `JsBackend implements InterpreterBackend` (RF-78/763).
- `src/repl/backend.ts` — `language` literal widened to `"lua" | "python" | "js"`.
- `src/repl/session.ts` — `getHelpersPreamble` accepts `js` (RF-783).
- `src/tools/repl-toggle.ts` — `ReplLanguage` widened, parser updated, `COMPLEMENT_REPL` updated.
- `src/tools/polyrepl.ts` — `PolyreplLanguage` widened, 3-arm delegate, `jsreplTool` imported.
- `scripts/copy-assets.mjs` — `src/js` → `dist/js` added to build assets.
- i18n catalogs — `menu.cmd.js`, `menu.cmd.js.detail`, `repl.usage` updated in `en-us` + `pt-br`.

### Changed
- `AGENTS.md` — TWO language backends → THREE.

### Pending
- Integration tests (`tests/integration/js-*.test.ts`) — bridge end-to-end (RF-765..778, 780, 782).
- `tests/unit/envelope-display-limit.test.ts` — JS truncation cases (RF-777).
- Build verification (`bunx tsc --noEmit` — PASS; `bun run build` — pending).
- Suite verification (`bun run test:all` — pending).

### Tests added
- `tests/unit/backend-js.test.ts` (RF-763)
- `tests/unit/backend-js-candidates.test.ts` (RF-764)
- `tests/unit/backend-js-snapshot.test.ts` (RF-768)
- `tests/unit/js-routing.test.ts` (RF-771)
- `tests/unit/polyrepl-js-command.test.ts` (RF-772)
- `tests/unit/js-i18n.test.ts` (RF-781)
- `tests/unit/no-new-deps.test.ts` (RNF-809)

## [0.18.0] - 2026-10-10
### Changed
- Release 0.18.0: roll-up over the 0.17.x line — CLM integration test + wiring, i18n catalog refresh (en-us, pt-br), `/polyrepl` menu refinements (learning/typesafeai), and a package.json version bump to 0.18.0 (single source of truth via `getPolyreplVersion()`).

## [0.17.0] - 2026-10-09

### Added
- **CLM (Context Lifecycle Manager)** — opt-in runtime subsystem behind `__polyrepl_clm_active__` (`/polyrepl clm on|off`); exposes a `live_context_tool` action surface, mirror store + redactor + buffer pipeline over REPL state, and i18n strings (en-us, pt-br). Default OFF, fully backward-compatible with 0.16.5.

## [0.16.5] - 2026-10-08

### Added
- **Interactive TUI panel for `/polyrepl`** — typing `/polyrepl` now opens a `/clm-parity` interactive terminal UI panel (the previously-static menu is now a navigable surface for language, learning, typesafeai, builtin/extension toggles, libraries and the polyrepl on/off switch).

## [0.16.4] - 2026-10-07

### Added

- **JSREPL helper packs brought to parity (36 packs / 208 helpers, zero new runtime deps)** — `docs/HELPERS_JSREPL.md` planned the capability cliff (7 packs / 52 helpers vs Lua 19 / Python 32). Implemented the full set: sys, proc, crypto, random, math, log, retry, assertion, bench, shell, csv, web, webextract, feeds, pdf, dates, validate, vcs, learn, skills, libs, mcp, watch, df, duck, arrow, pi, rlm_pack — each registered through `helpers.def` so `helper.catalog()` advertises it in `[HELPERS]` and every `[INPUT]` can call it immediately.
- **`scripts/gen-js-helpers.mjs` (+ `--check`)** — regenerates `src/js/helpers/index.js` from the pack sources and fails on drift; `bun run build` runs it first and `tests/unit/js-helpers-bundle-drift.test.ts` locks it.
- **`helpers.unwrap()`** — lets a single-param helper accept both `helpers.csv.parse(text)` and `helpers.csv.parse({ text })` without changing the dispatch rules.
- **JSREPL mid-turn host calls (RF-JSH-17)** — `llm_query`/`rlm_query` now work from JS: the bridge emits a `REQ` frame, keeps the turn pending and resumes on the host's `OK`/`ERR` frame, mirroring the Lua coroutine and the Python kernel bridge. `src/tools/jsrepl.ts` routes through `session.execWithHostCalls()` when RLM is available, and the backend preamble no longer shadows the globals with throwing stubs.
- **MCP discovery at the real pi locations (RF-JSH-16)** — the JS MCP client now reads `~/.pi/agent/mcp-adapter.json` and every `~/.pi/extensions/*/.mcp.json` (plus the project candidates), expands `${VAR}` with `CLAUDE_PLUGIN_ROOT` bound to the extension directory, and supports stdio NDJSON + streamable HTTP with a spawn-error path that returns a tuple instead of hanging.
- **Parity packs (RF-JSH-18)** — `llm` (token budgeting), `stats`, `data`, `ast_engine`, `schedule`, `psutil`, `resource_limit`, `traceback_format` and the Python `dates` surface (iso_to_unix/unix_to_iso/today/shift/relativedelta) bring the JSREPL to 44 packs / ~260 helper functions.
- **JS `[HELPERS]` preamble (RF-JSH-19)** — the JS branch of `getHelpersPreamble()` no longer returns the Lua text: `helpers.preamble.js.{intro,mapping,note}` were added to both catalogs and teach `await`, the tuple contract, the dual call style, `catalog()/list()/help()/search()` and the host-call entry points.
- **Fatal-error escape hatch** — packs may mark an error `jsreplFatal`, which `safeCall` re-throws so `assertion`/`validate.assert` fail loudly instead of returning a tuple that could pass for success.

### Fixed
- **Jev (`/polyrepl typesafeai on`) now works in EVERY REPL (RF-typesafeai-any-repl)** — the Jev snippets are PYTHON, but they were handed to the ACTIVE REPL kernel: a JSREPL turn sent Python source to node (`(Jev unavailable: empty_output)`) and a LUAREPL turn had no kernel at all (`no_kernel`), so only PYREPL ever produced a `[reinforcement]` score. The new `src/repl/jev_python_channel.ts` owns one warm Python interpreter per session (JSON-lines protocol, snippet stdout captured, timeout with lazy respawn, never throws), and `luarepl.ts` / `jsrepl.ts` now bind every Jev kernel — dispatch rerank, reflection gate/escalate and the score provider — to it. 13 new tests (9 unit + 4 integration) cover the warm-interpreter invariant and prove the non-Python REPLs reach a parsed score instead of a transport failure.

- **`[RECOMMENDED_ACTIONS]` now shows exactly `k` items (RF-2024/RF-2025/RNF-2016)** — two defects made the section render fewer items than requested: the item letter came from the payload `rank` (so a skipped line produced gaps like `b)`, `c)`) and any line whose narrative decompressed to the empty string was silently dropped. Letters now follow the rendered position, an empty narrative renders the new `learning.v3.lineNoNarrative` fallback, and `recommend()` only ranks buckets whose action still resolves to a narrative, so a stale `action_id` can no longer steal a top-K slot. When the payload exceeds `RECOMMENDED_BODY_MAX`, each narrative is clamped to a shared per-item budget instead of the tail being cut away.
- **top-K ceiling narrowed to 7 (RF-2024)** — `/polyrepl learning top-k <N>` is clamped to `[1, 7]` (was `[1, 10]`) in both the Python ranker (`TOP_K_MAX`) and the host (`TOP_K_MAX`), with the i18n messages, the requirements row and the docs updated to match.

- **`[HELPERS]` was empty for the JS backend** — `JsBackend.catalogSnippet()` wrote the catalog to bare stdout, so `getHelpersCatalog()` found no RET frame and the envelope fell back to "(helpers catalog unavailable)". It now emits a `<<JSREPL_RET>>` frame.
- **Async output leaked past the capture window** — the JS bridge restored `console` before the turn promise resolved, so anything logged after an `await` (or a raw `process.stdout.write`) reached the wire as a bare line. `runCaptured()` keeps console+stdout patched for the whole turn, passes protocol frames through untouched, and the turn is awaited inside the window.
- **`learn` reads on the 3.x store** — node:sqlite throws on integers above 2^53; rows are now read in BigInt mode and normalised to JSON-safe values, `counts()` reports every table plus the legacy actions/environments aliases, and `learn.query` accepts SELECT/WITH only (read-only DB).

### Tests

- 79 new green tests over 5 vitest files (framework 13, core 27, web 16, project 11, data 10, bundle-drift 2), plus `tests/helpers/js-bridge-harness.ts` (real bridge process, nonce-matched, protocol-leak detection).
- Requirement matrix registered in `tests/REQUIREMENTS.md` under RF-JSH-01..15 / RNF-JSH-01..06.

## [0.16.3] - 2026-10-06

### Fixed

- **JSREPL rendered no `[CONTEXT]` section** — `src/tools/jsrepl.ts` never ran the RF-72..RF-76 rolling-session pipeline that `luarepl.ts`/`pyrepl.ts` run: the envelope was built without `context`, `generateSituation` always received `contextGeneral: ""` and the learner recorded `actionText: ""`. The JS surface now reads the previous general, generates and persists it BEFORE the snapshot dump (Memento), and feeds it to the envelope, to `[SITUATION]` and to the pair record. New JS snippet builders (`buildJsContextReadSnippet`/`buildJsContextWriteSnippet`/`parseJsContextReadOutput`) keep the transfer injection-safe, and `generateContext` normalises with `normalizeSituation` so a hostile sub-LLM answer cannot close the `[CONTEXT]` fence early.
- **Stale protocol frame leaked into `[OUTPUT]`** — the JS OK branch prepended the RAW stdout capture instead of the sanitized text, so a frame left by an already-resolved internal turn rendered as `<<JSREPL:<nonce>:OK:>>`. `stripReplNoise` now drops frame lines (all three backends, `_RET` included) and the JS branch reuses that buffer (RNF-26).
- **`[SITUATION]`/`[CONTEXT]` echoed the JS runtime** — the shared denylist stripped `REPL python`/`REPL lua`/ipykernel/kernel versions but had no JS entries, so every JSREPL narrative kept `REPL de JavaScript`/`JavaScript REPL`/`JSREPL`. Both mirrors (`src/repl/situation.ts`, `src/python/learning/envcapture.py`) now strip `JSREPL`, `JavaScript|JS REPL`, language-qualified REPL spans, `Node.js`, `node <x.y.z>` and `bridge.mjs` (RF-2012-JS).
- **ACTION universe collapsed turns into one row** — `universes.write` is content-addressed (`blake2b(kind + NUL + text)`) with `INSERT OR REPLACE`, so an empty action text collapsed 96 turns into ONE action row (one `action_id` held 106 pairs — the reported "1320 acoes vs 1426 ambientes" divergence). The new `actionTextForTurn` records the context general, else a bounded excerpt of the executed script, and `learn_turn` now rejects an empty action narrative before any write (RF-2001-AT).

### Changed

- **JSREPL envelope carries no `[DUMP]` section** (RF-POLY-02 applied to the JS surface). The snapshot outcome stays observable through `dumpOk` on the `turn` journal event; LUAREPL/PYREPL keep the section.

### Added

- **Tests** — `context-js`, `jsrepl-context`, `protocol-frames`, `jsrepl-output-hygiene`, `learning/learning-repl-strip-js`, `learning-action-text-fallback` (TypeScript) plus `learning_repl_strip_js`, `learning_v3_action_text_guard` (Python); every battery was RED before its fix.
- **Requirements** — `RF-74-JS`..`RNF-23-JS`, `RNF-26`, `RF-POLY-02-JS`, `RF-2012-JS`, `RF-2001-AT`/`RF-2001-AT-GUARD`/`RF-2020-REGIME` registered in `tests/REQUIREMENTS.md`.

## [0.16.2] - 2026-10-05

### Fixed

- **JSREPL: `snapshot restore failed: Error: SyntaxError: Unexpected token ')'`** — `JsBackend.restoreSnippet()` / `dumpSnippet()` (`src/repl/backend-js.ts`) emit their body as ONE physical line (RF-01/RF-768) but embedded `//` line comments; with no newline to terminate them the comment swallowed every following statement, so `new AsyncFunction(...)` threw, the bridge answered `ERR` and `Session.restoreSnapshot()` failed — the JSREPL was unusable in any project that already had a snapshot on disk (the dump snippet was equally broken, so the snapshot was never written either). Emitted comments are now block comments (`/* ... */`); the RF-200/RNF-24 markers are preserved.
- **Cross-REPL restore no longer drops keys** — restore UNIONs the native snapshot, the canonical zstd `agent_state.json` and the live in-process keys (precedence `native < canonical JSON < in-process`) and is fail-safe when either disk source is missing or corrupt (Lua `pcall` parity). The native dump write stays loud on a real I/O failure; the zstd bridge write is fail-safe.

### Added

- **JSREPL snapshot tests** — `tests/integration/js-snapshot-snippets.test.ts` (13 cases) and `tests/integration/jsrepl-snapshot-session.test.ts` (4 cases); all 18 were RED before the fix. They compile AND execute the generated snippets in the real bridge, so the one-physical-line invariant is enforced behaviourally.
- **Requirements** — `RF-200`, `RF-95-JS`, `RNF-24`, `RNF-25` and `RF-795-RESTORE` registered in `tests/REQUIREMENTS.md`.

## [0.16.1] - 2026-09-29

### Fixed

- **`@sinclair/typebox` declared as `peerDependency` with `*` range** (host-provided package; the project does not bundle it). Was previously listed under `dependencies` with `^0.32.0`, which forced consumers to install a duplicate copy. Fix: move to `peerDependencies` with wildcard range matching the existing `@earendil-works/pi-coding-agent` peer convention.

### Added (polyrepl-skills bundle)

- **`polyrepl-skills/`** — visible, copyable bundle of 10 generalized skill behaviors at project root (`skill.py` + `skill.json` + `README.md` per behavior, plus `index.json`).
  - Skills exposed: `fs_state_read`, `read_run`, `run_encode`, `run_exists_remove`, `sh_fs_run_read_search`, `sh_state_run_get`, `sh_state_run_read_count`, `state_run_set_read`, `state_sh_read_run_write` (see `polyrepl-skills/index.json` for the full list and metadata).
  - Private runtime store (`.agent/learning/skills/`) stays 0600; the bundle is 0644/0755 on purpose.
  - Install via `cp -r polyrepl-skills/<slug> /target/`; `helpers.skills.import_()` registers; `helpers.skills.export()` refreshes.

### Added (JSREPL helpers pack — parity with Lua + Python)

- **`src/js/helpers/`** expanded from zero to a full pack mirroring the Lua + Python helpers surface: `framework.js`, `fs.js`, `index.js`, `json.js`, `path.js`, `sh.js`, `state.js`, `text.js`, `time.js`. Same helpers, three languages.

### Internal

- **`src/js/bridge.mjs`** — IIFE wrap fixes, sentinel+nonce protocol hardening, `AsyncFunction` TLA engine retained.
- **`src/repl/`** — `envelope.ts`, `protocol.ts`, `reflection.ts`, `session.ts`, `situation.ts`, `turnchunk.ts` adjustments for the JSREPL third-backend parity path.
- **`src/tools/builtin-toggle.ts`** — dispatcher accepts the `javascript` alias and normalizes `langKey` before `COMPLEMENT_REPL` lookup (no more `[undefined]` tag when typing `javascript off`).
- **`src/tools/jsrepl.ts`** — full tool surface mirroring `luareplTool` / `pyreplTool`.
- **`src/i18n/catalogs/pt-br.ts`** — translations aligned with the new JSREPL surface.
- **`scripts/copy-assets.mjs`** — `src/js` → `dist/js` already in build pipeline.

### Gates

- tsc --noEmit: 0 errors
- bun run lint: 0 errors
- bun run build: 0 warnings
- vitest: full suite green; new integration coverage at `tests/integration/js-bridge-iife-wrap.test.ts`, `tests/integration/js-helpers-pack.test.ts`, `tests/integration/jsrepl-envelope.test.ts`, `tests/integration/jsrepl-tool.test.ts`, plus unit coverage at `tests/unit/envelope-js.test.ts`, `tests/unit/js-turn-chunk.test.ts`, `tests/unit/polyrepl-js-hint.test.ts`, `tests/unit/polyrepl-menu-layout.test.ts` all pass.

---

## [0.16.0] - 2026-09-29

### Added (JSREPL — third language backend, fully integrated)

- **JSREPL is now a fully routable third backend** via the consolidated `polyrepl` tool.
  - `/polyrepl js on|off|activate|deactivate` switches the consolidated tool to the Node.js (>= 18) backend; lua+python auto-off.
  - `/polyrepl javascript on` is an alias for `/polyrepl js on` (RF-794).
  - Notify tag `[JSREPL]` (complement of `lua|python` per COMPLEMENT_REPL map; RF-335/RF-793).
- **`/polyrepl` menu redesigned as TODO-aesthetic extension surface** (RF-792, RNF-818):
  - Box-drawing frames (┌ ─ ┐ │ └ ┘) for STATUS + COMMANDS blocks.
  - Aligned columns; ✓/✗ color-blind-safe status indicators (WCAG 1.4.1).
  - `[ ]` TODO-checkbox marker on every command line (true TODO list style).
  - One `notify()` call preserved (RF-906 — bare `/polyrepl` is read-only).
  - `### Status` / `### Commands` markdown headings preserved for existing RF-330 contract tests.
- **i18n catalogs** (en-us + pt-br): `menu.subtitle` now mentions "three languages (lua|python|js)";
  `usage.root` + `usage.unknown` include `js|javascript`; new `menu.tip` ("bare /polyrepl is read-only") and
  `menu.status.activeOfTotal` ("active/total" label).

### Internal

- `src/tools/repl-toggle.ts`: `handleReplSubcommand` maps `parts[0] === "javascript"` → `"js"` before
  ReplLanguage resolution; `ReplLanguage` already includes `"js"` since 0.15.1.
- `src/tools/builtin-toggle.ts`: dispatcher accepts `"javascript"`; tag-lookup normalizes `langKey`
  before `COMPLEMENT_REPL[langKey]` (prevents `[undefined]` when user types `javascript off`).
- `AGENTS.md`: project state now reads as **3 REPLs** (Lua + Python + JS) — was 2.

### Gates

- tsc --noEmit: 0 errors
- bun run lint: 0 errors
- bun run build: 0 warnings
- vitest: 211/211 (turn 1) → 134/134 (turn 2) → 99/99 (turn 3) — all green; no regressions on
  polyrepl-js-command (RF-772), repl-toggle-notify (RF-335), polyrepl-menu (RF-330).

---

## [0.15.1] - 2026-09-29

### Added
- **Learner ranker mode knob** (RF-785): `/polyrepl learning mode knn|xmeans` (alias `x-means` normalizes; any case). Persisted as `__polyrepl_learning_mode__` in `.agent/polyrepl-state.json` with the RF-634 merge discipline; default `xmeans`; an unknown value is reported as `invalid` instead of being silently applied. Both locales acknowledge the applied mode (`learning.mode.set`) and the help line lists `mode knn|xmeans`.
- **Cluster-free cosine k-NN recommender** (RF-786, mode `knn`): recommendations come from an exact cosine k-NN over the usable environment latents — X-Means is NEVER invoked (structural guarantee `clusters == 0`, `cluster_id is null`). Intent grouping (RF-2007/RF-2008), the min-samples floor and the `top_k` clamp are kept; ordering is `(-similarity, -score, -freq, -ts)`; `recommend()` still never raises (RNF-2006). Covered by RNF-813 (ranking `< 1500 ms` for <= 100 env rows) and RNF-814 (absent/invalid/corrupt knob degrades to `xmeans`; `v3_status.json` carries the active `mode`).

### Changed
- **Recommendation ordering is similarity-first in BOTH modes** (RF-787; user instruction 2026-09-29): nearest environment first, `score` as tie-breaker, then `freq`/`ts`. This supersedes the score-first ordering clause of RF-2006/RF-2007/RF-2009 — the amendment (verbatim user instruction) is recorded in `tests/REQUIREMENTS.md`; every other clause of those requirements (floor, top-k clamp, cluster locality, intent grouping, stored narrative) is unchanged. `xmeans` keeps the full pipeline (floor -> encoder-space filter -> X-Means -> classify -> cluster-local candidates) with only the final `sorted()` key changed; `knn` skips the clustering stage entirely.
- Version bump 0.15.0 -> 0.15.1 (pre-1.0 phase, SemVer rule 7; PATCH at the maintainer's explicit instruction — noted for the record: this change set carries MINOR signals because it adds the public `mode` subcommand). Propagated to `docs/POLYREPL_FEATURE_LIST.md`, `docs/PENDENCIES_02.md` and the `[ENV]` fixtures in `tests/unit/{learning-section,learning-off-suppression,libs-segment}.test.ts` — non-behavioral fixture propagation (Restriction 15 exception (c), registered in `AGENT_STATE.tests_modified`).
- Test batteries: +19 new tests written RED first (`tests/unit/python/learning_mode_knn.test.py` 11, `tests/unit/learning-mode.test.ts` 8); sensitivity check passed (removing the similarity key from the sort makes 3 of them fail).

## [0.15.0] - 2026-09-26

### Changed
- Version bump 0.14.0 → 0.15.0 (pre-1.0 phase per SemVer rule 7). MINOR bump in the 0.x series. Refreshes the canonical `polyrepl=` key surfaced by `[ENV]` (RF-96) and propagates the new version through the docs that describe the currently-deployed release (`docs/POLYREPL_FEATURE_LIST.md`, `docs/PENDENCIES_02.md`) and the test fixtures (`tests/unit/learning-section.test.ts`, `tests/unit/libs-segment.test.ts`, `tests/unit/learning-off-suppression.test.ts`) — non-behavioral fixture propagation (Restriction 15 exception (c), registered in `AGENT_STATE.tests_modified`).
- **Offline training contract for every auto-encoder (2026-09-26)** — see `Added → Unsupervised learning v3`.

### Added

#### Unsupervised learning v3 — ACTION_UNIVERSE x ENVIRONMENT_UNIVERSE (RF-2001..RF-2014)
- **Two co-evolving latent universes** (RF-2001/RF-2002): every `[CONTEXT]` narrative is embedded (`textvec.embed_text`) and AE-compressed into the project-scoped `ACTION_UNIVERSE` (`.agent/learning/action_universe.jsonl`); the `[SITUATION]` narrative feeds `ENVIRONMENT_UNIVERSE` (`.agent/learning/env_universe.jsonl`). Project-isolated, 2000-char cap, 0600/0700.
- **Pair index** (RF-2004): each turn registers `(env_id, action_id, score)` in `pairs.jsonl`. The score is the `[reinforcement] [score:±N]` value and is MANDATORY (finite, `[-10, +10]`); a missing/out-of-range score REJECTS the pair instead of coercing it.
- **Recommendation engine** (RF-2005..RF-2008): below the 20-pair floor the learner only vectorizes and registers; at or above it, Keras X-Means runs over `ENVIRONMENT_UNIVERSE`, the current environment is classified into the partition and the top-K pairs of that cluster are rendered as their stored ACTION narratives under `[RECOMMENDED_ACTIONS]` (between `[INPUT]` and `[OUTPUT]`), ranked by `(score desc, freq desc, ts desc)`, closed by the advisory notice (RF-2009) — recommendations are NOT obligations.
- **`[SITUATION]` / `[SITUAÇÃO]` section** (RF-2003, amended 2026-09-26 by explicit user instruction): the execution environment is INTERPRETED by an RLM/sub-LLM as natural language, exactly like `[CONTEXT]`. The pre-existing `[ENV]`/`[AMBIENTE]` runtime section is never created, modified or replaced.
- **Learner knobs**: `/polyrepl learning top-k <N>` (1..10) and `/polyrepl learning min-samples <N>` (5..500), persisted in `.agent/polyrepl-state.json` and read by both the host and the Python recommender.
- **Keras backbone with graceful degradation** (RF-2011/RF-2012): `KERAS_BACKEND=torch` pinned before the first import; missing/broken Keras degrades to `ae: degraded` / `xmeans: degraded` — never an exception, never a disabled tool.
- **`[LEARNING]` card extension**: universe/pair counters, cluster count, top-K, the floor progress (`min_samples: <current>/<required>`) and any degradation reason, on the same `LEARNING`/`APRENDIZADO` section.

#### One-shot offline auto-encoder training (RF-AE-KERAS-*)
- **`learning/ae_train.py`** — the ONE training execution of the v3 Keras auto-encoder, offline by construction: `python3 -m learning.ae_train --project-root <root> [--epochs N] [--samples N] [--seed N] [--force]` and the agent-facing `helpers.learn.train_ae()`. One JSON line on stdout; exit 0 for `ok`/`already_trained`, exit 1 otherwise; never raises.
- **Idempotent** (RF-AE-KERAS-IDEMPOTENT): a healthy artifact of the requested architecture is REUSED (`status: already_trained`) and nothing is written; retraining requires `--force`. A missing, corrupt or architecture-incompatible artifact is replaced by a retrain instead of failing.
- **Atomic and verified** (RF-AE-KERAS-ATOMIC/VERIFY): weights and sidecar are written via temp file + `os.replace` (0600 inside 0700) and success is reported ONLY after the artifact is reloaded and a probe vector reproduces the same latent (≤ 1e-5).
- **Self-describing provenance** (RF-AE-KERAS-PROVENANCE): the sidecar carries `schema`, `in_dim`, `latent_dim`, `hidden_dim`, `seed`, `epochs`, `lr`, `n_train`, `n_val`, `val_mse`, `recon_mse`, `train_loss`, `corpus`, `n_corpus`, `trained_at`, `keras`, `backend` and `fingerprint`.
- **Real corpus** (RF-AE-KERAS-CORPUS): the project's own turns (`telemetry.jsonl` → `embed`, 1024-dim capability fingerprints) sampled deterministically and padded with seeded synthetic vectors.
- **Latent-space provenance** (RF-AE-KERAS-SPACE): every universe row records `meta.encoder` (`ae:<fingerprint>` or `fallback:<seed>`) and the recommender clusters ONLY one latent space at a time, so a degraded deterministic projection never mixes with real AE latents. Rows without an identity (explicitly supplied or legacy) stay eligible.
- **Battery** `tests/unit/python/learning_ae_keras_once.test.py` K1-K30, written BEFORE the implementation (RED = missing `ae_train` import).

#### Capability adoption, portability and provisioning
- **Portable behavior bundle `polyrepl-skills/`** (RF-640..RF-649): visible, copyable bundle (`<slug>/skill.py`, `skill.json`, `README.md`, `index.json`), `POLYREPL_SKILLS_DIR` override, `cp -r` as a valid install, hostile-bundle guards (traversal slugs rejected), imported behaviors are first-class (they appear in the `[LEARNING]` card and are invocable by slug).
- **Library manifest + `libs=` segment in `[ENV]`** (S14): the agent knows, every turn, which heavy libraries it can import right now; advisory, re-probed per session, byte-budgeted and sanitized.
- **Synchronous library provisioning + agent orientation** (S19; S18 amended round 7, 2026-09-21): `/polyrepl libraries install|status` provisions the documented libraries synchronously (no background installation any more) and `helpers.libs.route/guide/roles` orient the choice before coding.
- **Session hooks** (S5/S6/S7, RF-701..RF-706): a session start plans a bundle sync regardless of the learner flag; a shutdown plans an export and, with the learner ON, one consolidation attempt — both with argv arrays, never shell strings.
- **Shared learning journal** (S17, RF-696..RF-700): the Python side writes the same `.agent/events.log` the turns use (`bundle_sync`, `proactive_surfaced`, `libs_probe`, `ae_trained`), bounded ASCII, sanitized, fire-and-forget.

### Fixed
- **RF-SESSION-ID — the learner's sessions gate was counting pi restarts**: the telemetry tagged every turn with `proc-<pid>` because the tool context has no `sessionId` field; the real identity lives in `ctx.sessionManager.getSessionId()`. Because the REPL kernel is persistent, 154 turns collapsed into 2 "sessions" and the promotion gates never fired. `resolveSessionId(ctx, pid)` now returns `source` + machine-readable degradation reason, and `TelemetryRecord` gained `session_source`.
- **RF-2013 — the legacy v2 pipeline is no longer driven by production wiring**: `auto_consolidate` and `auto_invoke` ship OFF; persisted v2 configs are migrated ONCE (flipping both flags and writing the `v3_migrated` marker) so a deliberate re-enable stays respected; an invariants battery pins that no TypeScript under `src/repl` or `src/tools` references `auto_invoke`, `learning.invoke` or `invoke.execute`. The v1/v2 modules and batteries stay in the tree as the regression net and rollback path (no legacy test modified or deleted).
- **RF-2014 — learning-owned sections only while the learner is ON**: `[SITUATION]`, `[RECOMMENDED_ACTIONS]` and `[LEARNING]` (including its `off - /polyrepl learning on` hint) are decided by ONE pure function (`learningSectionsFor`); with the flag OFF no capture, no processing and no persistence runs, and stale artifacts on disk never surface. The tool wiring performs no independent learning-visibility logic (RNF-2010).
- **Gate explainability** (RF-GATE-VERDICT / RF-GATE-DIAGNOSIS): `candidate_verdict()` returns `{ok, gate, value, threshold, gap}` instead of a bare bool, and `blocked_by_gate` + `near_misses` reach the operator, so a zero-candidate run is diagnosable instead of silent (closed audit findings F-02/F-03/F-07).
- **Recommendation label alignment**: the X-Means labels were paired with the UNFILTERED environment rows, so a single dropped row shifted every label; the labels are now paired with the rows that were actually clustered.
- **`KerasAE.load` refused nothing**: an artifact without a sidecar was loaded with guessed dimensions (silently skipping every layer whose shape did not match — a wrong latent space that still "worked"). The loader now requires the sidecar dims, and a missing/corrupt/incompatible artifact degrades to the deterministic projection without training.
- **Default OFF for `typesafeai` and unsupervised learning** (2026-09-19, explicit user instruction): `/polyrepl learning off` is the shipped default (RF-636 amended; `learning-flag.ts` fails CLOSED to OFF) and the Jev/TypeSafe score path requires the literal `POLYREPL_JEV_ALL=1`, so neither path can switch itself on.
- **libhub battery reconciled with the synchronous contract** (`install_now`): the obsolete async tests were retired, the dry-run probe became synchronous and the cold-boot vitest budget was raised to 120 s — full suite green.

## [0.14.0] - 2026-09-19

### Changed
- Version bump 0.11.3 → 0.14.0 (pre-1.0 phase per SemVer rule 7). MINOR bump in the 0.x series (ceiling rule resets PATCH on MINOR per rules 7-8). Refreshes the canonical `polyrepl=` key surfaced by `[ENV]` (RF-96), propagates the new version through the test fixtures (`tests/unit/learning-section.test.ts`, `tests/unit/libs-segment.test.ts`), the requirements matrix (RF-96 example in `tests/REQUIREMENTS.md`), and the docs that describe the package as the currently-deployed release (`docs/POLYREPL_FEATURE_LIST.md`, `docs/PENDENCIES_02.md`).

## [0.10.8] - 2026-09-05

### Changed
- Version bump 0.10.5 -> 0.10.8 (pre-1.0 phase per SemVer rule 4). PATCH bump in the 0.10.x series; this release intentionally targets 0.10.8 per the release plan. Refreshes the canonical `polyrepl=` key surfaced by `[ENV]` (RF-96) and propagates the new version through the test fixtures (RF-96 in `tests/REQUIREMENTS.md`) and the envelope-display-limit test fixture (`tests/unit/envelope-display-limit.test.ts`).

### Fixed (PATCH)

- **RF-202 — `[INPUT]` fence language follows the active backend**: Python turns now render a ```` ```python ```` fence (previously hardcoded ```` ```lua ```` — the envelope lied about the backend, which users read as "polyrepl invokes the Lua REPL even with `/polyrepl lua off`"; routing itself was already correct since RF-184).
- **RF-203 — Python helpers as an attribute namespace from the FIRST turn**: `framework.py` gains a `HelpersNamespace` Facade exposing every eagerly-loaded pack as an attribute (`helpers.fs.read_file(...)`, `helpers.sh.run(...)`, …) plus discovery (`helpers.list()`, `helpers.help('<pack>.<fn>')`, `helpers.search('<kw>')`, `helpers.catalog()`). The kernel preamble now binds `helpers` to this namespace instead of the bare registry module (previously `helpers.fs.*` died with `AttributeError: module 'framework' has no attribute 'fs'` on the very first call).
- **RF-204 — language-aware sub-LLM prompts**: the reflection analyst and the context narrator (specific + general-merge) prompts now say "Python REPL" on Python turns instead of the hardcoded "Lua REPL"; `buildGeneralPrompt` gained a `language` parameter threaded by `generateContext`.
- **RF-906 — bare `/polyrepl` is a pure read-only menu (orthogonal builtin/extension toggles preserved)**: removed the legacy RF-130 side-effect that silently deactivated builtins + extensions on every bare `/polyrepl` invocation. With `/polyrepl on`, the user can now independently reach AND maintain any combination of the two families — including `[polyrepl]` only (both off). The user-reported complaint "se eu colocar builtin off, extension é ativada e vice-versa" was the bare-command side-effect undoing explicit user choices. The RF-12 invariant (builtins off by default at every agent turn) is enforced by `session_start` + `before_agent_start` hooks in `src/index.ts` — the bare command does not need to duplicate that responsibility. New exhaustive orthogonal-toggle matrix battery in `tests/unit/polyrepl-orthogonal-toggle.test.ts` (27 cases covering RF-901..RF-912: both-off stable, order-independent, before_agent_start invariance, lockout preservation, idempotency, reverse toggles, master on/off interaction, locale-agnostic). 3 legacy tests updated under Restriction 15 exception (e) — see `AGENT_STATE.tests_modified` for the verbatim user evidence justifying the change.

## [0.10.5] - 2026-09-03

### Changed
- Version bump 0.9.1 -> 0.10.5 (pre-1.0 phase per SemVer rule 4). Note: ceiling rule (rules 7-8) would normally reset PATCH on MINOR bump (target would be 0.10.0); this release intentionally targets 0.10.5 per release plan. Refreshes the canonical `polyrepl=` key surfaced by `[ENV]` (RF-96) and propagates the new version through the test fixtures, requirements matrix (RF-96 in `tests/REQUIREMENTS.md`), and the envelope-display-limit test fixture.

## [0.9.1] - 2026-09-01

### Changed
- Version bump 0.8.3 → 0.9.1 (pre-1.0 phase per SemVer rule 7). Note: ceiling rule would normally reset PATCH on MINOR bump (target would be 0.9.0); this release intentionally targets 0.9.1 per release plan. Refreshes the canonical `polyrepl=` key surfaced by `[ENV]` (RF-96) and propagates the new version through the test fixtures, requirements matrix (RF-96 in `tests/REQUIREMENTS.md`), and the envelope-display-limit test fixture.

## [0.8.3] - 2026-09-01

### Added (MINOR → 0.8.0, PATCH → 0.8.3)
- **i18n menu + notifications helpers (F1..F4)**: `/polyrepl language pt-br|en-us` subdomain; localized menu and command labels; `[PYREPL]/[LUAREPL]` tags on REPL toggles; warning-level suppression for idempotent no-op toggles; `cmd.description`/`tool.description`/`tool.guideline.*` localization.
- **Envelope section label localization (RF-330-b / RF-348)**: `## [ENV]` / `## [HELPERS]` / `## [STATE]` / `## [INPUT]` / `## [OUTPUT]` / `## [REFLECTION]` / `## [CONTEXT]` / `## [DUMP]` / `## [END]` headers now render in the active UI locale (`[AMBIENTE]/[AJUDANTES]/[ESTADO]/[ENTRADA]/[SAÍDA]/[REFLEXÃO]/[CONTEXTO]/[DUMP]/[FIM]` in pt-br) while the parser keeps canonical English labels in `section.label` for wire-format stability. Implemented via a reverse-map built from `CATALOGS` plus a widened `SECTION_MARKER` regex (`[A-ZÀ-ÖØ-Ý]+`) to match accented characters.

### Fixed (PATCH)
- **RF-330 (UX) — bare `/polyrepl` renders ONE notification, not two**: the menu and the deactivation side-effects are now merged into a single `ctx.ui.notify()` call (pi's TUI replaces the previous notification when a new one fires, so two consecutive calls meant the menu was lost to the side-effects toast).
- **RNF-08 (test isolation) — locale cache reset per test**: vitest global setup file (`tests/setup/reset-i18n.ts`) clears the `liveLocaleByRoot` map and forces `en-us` for the project cwd before each test, preventing stale pt-br on `.agent/polyrepl-state.json` from polluting tests that assert English patterns. Added `setLiveLocaleForTests(locale, projectRoot?)` helper.
- **RF-330-b (parser) — `section.label` stays canonical English**: the envelope parser (`parseEnvelopeSections` + `sectionBody`) keeps `section.label` as canonical so the canonical reverse-map resolves `[AMBIENTE]`/`[SAÍDA]`/`[REFLEXÃO]` (etc.) back to `ENV`/`OUTPUT`/`REFLECTION` for parser-stable lookups. `buildCollapsedPreview` was updated to use the bare canonical label for `subtaskSection`.

## [0.7.2] - 2026-09-01

### Changed (PATCH → 0.7.2)
- Pre-1.0 phase: 0.7.2 is a transitive PATCH release on the 0.7.0 line that introduced the canonical `polyrepl=` env key (RF-96) and per-turn dispose (RF-DISPOSE). No public-API breaking change.

## [0.7.0] - 2026-08-30

### Added (MINOR)
- **`polyrepl` tool `timeout_ms` parameter (RF-180..RF-183)**: cap raised from 120_000 ms to 1_800_000 ms (30 min); default 120_000 ms; min 100 ms. Optional, backward-compatible parameter with promptGuidelines documenting the range and when to raise it (npm install, cargo build, multi-step pipelines).
- **Python helper packs expansion (RF-97)**: added `data` (read/write CSV, JSON, select/where/group_by/sort/aggregate/head/tail/unique/count_by), `stats` (mean/median/stdev/variance/percentile/quantile/summary/zscore/normalize/correl/histogram), `validate` (JSON-schema subset over 11 keywords), `dates` (ISO parse/format/diff/shift/unix conversions), `llm` (estimate_tokens/chunk/pack/truncate/head_tail_summary/find_import_block), `pi` (project_config/global_config/list_packages/session_info/apply_env_overrides), `mcp` (servers/tools/call via JSON-RPC 2.0 over stdio), `lcg` (langgraph optional). Stdlib-only; no pandas/numpy/scipy.
- **`polyrepl` sub-LLM task orchestrator (`SUBTASKS` envelope section)**: new `src/repl/orchestrator.ts` plus planner dispatching parallel/sequential runs; envelope gains a `[SUBTASKS]` marker describing the plan and active `subagent dispatch` lanes plus `queued` runs.
- **`polyrepl=` canonical env key (RF-96)**: package version surfaced from `package.json` at module-init time (cached); `LUAREPL_VERSION` / `PYREPL_VERSION` retained as aliases for backward compatibility.

### Fixed (PATCH)
- **RF-99.override routing**: `polyrepl.execute` priority chain is now `explicit ?? (hinted ?? DEFAULT_REPL)`. The persisted hint is the sole source of truth; Lua-syntax input to a Python-active REPL correctly surfaces as a Python SyntaxError (no silent content sniffing).
- **RF-170 + RF-172..RF-174 reflection normalization**: `[REFLECTION]` axis order canonicalized to 5W2H sequence (what, why, where, when, who, how, how_much, simplify, prohibition, reinforcement last); deterministic normalizer `normalizeReflectionAnalysis` deduplicates, reorders, joins wrapped continuations, and guarantees a scored `[reinforcement]` line.
- **`polyrepl` per-turn dispose + `[DUMP]` simplification (RF-DISPOSE, RF-POLY-01/02)**: per-turn resource disposal and TUI collapsed-preview cleanup; removed redundant MCP docs noise.

### Notes
- **Pre-1.0 phase**: API is still 0.y.z; breaking changes would bump MINOR rather than MAJOR (SemVer rule 7). Treat 1.0.0 as the point where the public API is declared stable (rule 8).

## [0.6.0] - 2026-08-29

### Changed (BREAKING — was 0.5.0)
- **Project rename**: `luarepl` → `polyrepl` (npm package, directory, command, docs).
  The Lua REPL TOOL keeps the name `luarepl`; the Python REPL TOOL is `pyrepl`.
  Mutually exclusive — only one REPL is active at a time. The package directory is renamed in lockstep.

### Added (MINOR)
- **TOOL `pyrepl`**: Python REPL execution via live `ipykernel` (Jupyter wire + HMAC). Parallel to `luarepl` but bound to the Python/Jupyter backend; same envelope markers `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[REFLECTION]/[CONTEXT]/[HELPERS]/[DUMP]/[END]`. Default REPL.
- **COMMAND `/polyrepl`**: meta-command replacing `/luarepl`.
  - `/polyrepl lua|python activate|on|deactivate|off` — REPL switching, auto-exclusive (activating one REPL removes the other from the active tool set).
  - `/polyrepl builtin activate|on|deactivate|off` — toggle pi built-in tools.
  - `/polyrepl extension activate|on|deactivate|off` — toggle tools from other extensions/MCP.
  - Default behaviour (no args): help + deactivate built-ins + extensions (legacy).
- **`ensureDefaultRepl()` (RF-140)**: Python is the default REPL on first boot / fresh install. User explicit Lua override is preserved (no silent override).
- **RF-160 [reinforcement] Maximization Policy** documented in `AGENTS.md`; reflected in the helper catalog as `rlm.reinforcement_target`.

### Changed
- **Default REPL = Python**: previously the project was Lua-only by construction; `pyrepl` is now the registered default.

### Fixed
- **PYREPL_RESTORE return value**: was `return True` (always) regardless of `jsonWins`; now `return None`. `tests/unit/m3b2-json-exchange.test.ts` RF-94 (jsonWins=false default) was failing — now green.
- **pyrepl collapsed preview header (RF-93)**: `buildCollapsedPreview(envelope, language)` now takes the active REPL's language and emits `## [PYREPL]` when `language === "python"`. The `pyrepl` tool passes `"python"`; the `luarepl` tool passes `"lua"`. Default is `"lua"` for backward compatibility. Previously, the collapsed TUI frame advertised `[LUAREPL]` even when the active tool was `pyrepl`, which confused operators toggling between REPLs. Sensitivity: the bug was reproduced against the new RF-93 unit tests (`tests/unit/envelope.test.ts`) — RED proven before the fix; GREEN after.
- **pyrepl sub-LLM + helpers parity (RF-94)**: every section that depends on the sub-LLM now works for pyrepl as it did for luarepl.
  - `pyreplTool.execute()` reads `ctx.modelRegistry` and `ctx.model` and wires an `Rlm` via the extracted helper `buildSessionRlm(ctx, projectRoot)` (`src/repl/rlm-wiring.ts`); previously both `generateContext` and `generateReflection` received hardcoded `undefined`, collapsing to the NOTICE_NO_LLM fallback. The helper is shared with `luareplTool` (the gate logic, journal destination and budget options are unchanged).
  - `generateReflection` + `buildReflectionPrompt` and `generateContext` + `buildSpecificPrompt` accept a `language: "lua" | "python"` parameter (default `"lua"`): the deterministic `action:` line reads `"python script"` for python sessions (was always `"lua script"` — a real audit-data bug), and the SCRIPT fence in the sub-LLM prompt is ``` ```python ``` vs ``` ```lua ``` so the analyst model sees the right syntax highlight.
  - `getHelpersCatalog()` (`src/repl/session.ts`) now applies the design-principles preamble (SOLID/DRY/KISS/YAGNI/SoC/Fail Fast + a raw-stdlib → helper mapping) to BOTH languages; previously only Lua sessions got the preamble.
  - `getHelpersPreamble()` is parameterised by language: the Python variant maps `open() → fs.read_file | subprocess.run → sh.run | print() → fs.write_file | json.dumps → json.encode`.
  - Python `framework.py` (`src/python/helpers/`) now loads every helper by absolute file path via `importlib.util.spec_from_file_location`. The previous relative-import form `from . import fs` failed silently when the bridge imported `framework` standalone (helpersDir in sys.path), leaving the registry empty. The path-based loader also sidesteps stdlib-name collisions (notably `time`, which is a CPython builtin — `import time` resolved to stdlib, hiding our `src/python/helpers/time.py`).
  - Sensitivity: 5 RED tests in `tests/unit/{pyrepl-tool,reflection,context,session-helpers-parity,python-helpers-framework}.test.ts` reproduced the symptoms; 5 GREEN after the fix. Full unit suite: 294/294 green (was 277; +17 RF-94 cases).
  - Deferred (RF-95+): Python still ships 7 helper packs (`fs, sh, json, path, time, text, state`) vs luarepl's 19. The 11 missing Lua packs (`web, mcp, crypto, rlm, math, proc, vcs, sys, bench, assertion, random`) are tracked for follow-up RFs.
- **AGENT_STATE cross-REPL sharing (RF-95)**: a key written under luarepl is now readable from a fresh pyrepl session in the same project (and vice versa), without manual export/import.
  - `session.persistSnapshot()` writes both the kernel-native repr (`agent_state.lua` / `agent_state.py`) AND the canonical JSON at `.agent/snapshots/agent_state.json`. The JSON file is the cross-language source of truth — its path is identical for both REPLs.
  - On session start (and on kernel restart, RF-86), the restore prefers the canonical JSON and falls back to the kernel-native repr when JSON is absent or corrupt. The JSON path is wired through `dumpSnippet`/`restoreSnippet` as an opt-in `DumpOpts.jsonPath` / `RestoreOpts.jsonPath` argument; the original `loadfile`+`pcall` semantics (RF-78) are preserved when `jsonPath` is not provided.
  - **Project AGENT_STATE cleaned**: `agent_state.lua` (956 KB legacy snapshot) and `agent_state.py` were deleted per user request. The new canonical JSON will be re-created on the next persist.
  - Lua backend (`src/repl/backend-lua.ts`): dumpSnippet inlines `json.encode(AGENT_STATE)` via the helpers/json library; restoreSnippet JSON-decodes via pcall (corrupt JSON never aborts the restore), then loads the native snapshot in a sandboxed env and merges per-key.
  - Python backend (`src/repl/backend-python.ts`): no source change — `PYREPL_JSON_DUMP` and `PYREPL_RESTORE(json_path, json_wins)` already supported the JSON path (RF-93/94); session.ts now actually wires `jsonPath` to them.
  - Sensitivity: 4 RED tests in `tests/unit/session-snapshot-sharing.test.ts` reproduced the bugs (canonical JSON not written, cross-REPL not bridged, native fallback broken); 4 GREEN after the fix. Full unit suite: 298/298 green (was 294; +4 RF-95 cases; no regressions in RF-78 byte-identity checks).
  - Pre-existing (out of scope for RF-95): integration tests `tests/integration/session.test.ts` snapshot/restore paths fail with `bad argument #2 to 'write'` — a separate bug from RF-95 that was pre-existing in the dumpSnippet. Tracked for follow-up.
- **RF-96 — `[ENV]` line shows the package version under the canonical `polyrepl` key**: the legacy `luarepl=` / `pyrepl=` keys in the `[ENV]` envelope are renamed to a single canonical `polyrepl=<package.version>`. The version is read from `package.json` (single source of truth in `src/version.ts` → `getPolyreplVersion()`, cached at module-init). The existing `LUAREPL_VERSION` and `PYREPL_VERSION` exports are kept as aliases of `getPolyreplVersion()` for backward compatibility. 7 RED tests in `tests/unit/tools-version-alias.test.ts` + `tests/unit/backend-env-line.test.ts` reproduced the bugs (`luarepl=0.1.0` / `pyrepl=` / hardcoded versions); 7 GREEN after the fix; 305/305 unit tests pass; tsc 0 errors. Verified live: `[ENV]` now reads `lua=Lua 5.5 rep=lua5.5 -i polyrepl=0.6.0` and `lang=python py=3.14 ... polyrepl=0.6.0`.
- **Massive pyrepl helper expansion (RF-97)**: 7 new helper modules ship to materially reduce per-turn token cost and bring library-equivalent ergonomics to pure-stdlib pyrepl — no new third-party deps required.
  - `helpers.data` — `read_csv / write_csv / read_json / write_json / select / where / group_by / aggregate / sort_by / head / tail / unique / count_by` (pandas-style, 100% stdlib).
  - `helpers.stats` — `mean / median / stdev / variance / percentile / quantile / summary / zscore / normalize / correl / histogram` (scipy/numpy equivalent).
  - `helpers.validate` — JSON-schema subset validator (`type / required / properties / additionalProperties / items / enum / const / minLength / maxLength / pattern / minimum / maximum / minItems / maxItems`).
  - `helpers.dates` — ISO 8601 parse / format / diff / shift / unix↔iso.
  - `helpers.llm` — `estimate_tokens` (chars/4), `chunk` (word-boundary aware), `pack` (greedy token-budget fit), `truncate`, `head_tail_summary`, `find_import_block`.
  - `helpers.pi` — `project_config / global_config / list_packages / session_info / apply_env_overrides` (read .pi/* + ~/.pi/agent/*).
  - **`helpers.mcp`** — `servers / tools / call` — direct invocation of MCP servers configured in `.pi/mcp.json` (and `~/.pi/agent/mcp.json`) via JSON-RPC 2.0 over stdio. The user can now call ANY MCP tool from pyrepl without round-tripping through the agent.
  - Auto-registration in `framework.py` updated so `framework.catalog()` lists all 15 packs. 12 RED tests in `python-helpers-{mcp,expansion}.test.ts` reproduce the new APIs end-to-end; 12 GREEN; full unit suite **317/317** (was 305; +12 RF-97 cases); tsc 0; build 0.
- **RF-99: luarepl + pyrepl CONSOLIDATED into a single `polyrepl` tool** — the user's main complaint. After the consolidation, the agent no longer confuses which tool to invoke after `/polyrepl lua on` / `/polyrepl python on`: the tool name is ALWAYS `polyrepl` regardless of the active language. Internally, `polyreplTool.execute()` auto-detects the script syntax (Python: `def`/`class`/`import`/`print(` → Python; Lua: `local`/`function`/`end`/`--` → Lua) and routes to the correct backend (Lua interpreter or Jupyter Python kernel). The `language` parameter is opt-in for force-selection. The previously-persisted "last used" language (`.agent/polyrepl-state.json`) primes the auto-detect default. Other RF-99 changes:
  - `src/index.ts`: only `polyreplTool` is `pi.registerTool`'d (luarepl/pyrepl removed).
  - `src/tools/builtin-toggle.ts`: `setBuiltinGuard` / `getBuiltinGuard` moved here from luarepl.ts (it's a product invariant, not a tool-specific one).
  - `src/tools/extension-toggle.ts`: `PROTECTED` set = `["polyrepl"]` (single tool to protect).
  - `src/tools/repl-toggle.ts`: `REPL_TOOL_NAME = { lua: "polyrepl", python: "polyrepl" }` (single tool name); `activateRepl` simplified — no more "exclusivity" between two tools.
  - `src/tools/polyrepl.ts` (NEW): the consolidated `polyreplTool` with `detectLanguage()`, `rememberLanguage()`, `recallLanguage()`, and a `promptGuidelines` array listing the consolidation contract.
  - `tests/unit/polyrepl-command.test.ts`, `tests/unit/repl-default.test.ts`, `tests/unit/extension-toggle.test.ts`, `tests/unit/builtin-toggle.test.ts`: rewritten to use `polyrepl` as the single tool name. RF-100/RF-103 ("polyrepl added if missing") and RF-102/RF-105 ("no-op when already active") rephrased for the consolidated reality.
  - `tests/integration/registration.test.ts`, `tests/integration/global-install.test.ts`, `tests/e2e/sdk-session.test.ts`: same rename.
  - `tests/unit/tools-render-call.test.ts`: completes the RF-98 fix from the previous turn (typed-cast access to Text.text for the test).
  - Sensitivity: 12 RED tests in `tests/unit/polyrepl-command.test.ts` and `tests/integration/registration.test.ts` reproduced the consolidation bugs (auto-exclusive on a now-single tool, double toContain/not.toContain, missing promptGuidelines, test file importing the old `luareplExtension`). All 12 GREEN; full suite 444/444 (was 321; +0 net, since the RF-99 test changes REWROTE the existing test bodies rather than adding new ones); tsc 0; build 0.

### Infra
- Unit suite: 273/273 green across 35 files (added `tests/unit/{polyrepl-command,repl-default}.test.ts`).
- Integration: `pyrepl` 5/5 (real Jupyter kernel); pre-existing `luarepl` integration suite untouched.
- TypeScript: `bunx tsc --noEmit` 0 errors / 0 warnings.

## [0.5.0] - 2026-08-28

### Added (MINOR)
- **Python REPL backend (M3b, RF-79..RF-86, RF-92)**: live `ipykernel` integration
  via a thin ZeroMQ bridge (`src/python/bridge.py`). Discovery chain
  `PYREPL_PYTHON → uv-pinned → system python3`. Hermetic CI via
  `PYREPL_UV_NO_DOWNLOAD=1`.
- **Jupyter wire codec (RF-80)**: hex-framed JSON command/response between TS host
  and bridge; nonce-keyed turn boundaries; classification of iopub messages into
  stream / execute_result / display_data / error / status.
- **State persistence (RF-82, RF-93/94)**: `persistSnapshot()` writes
  `agent_state.py` (native repr) + `agent_state.json` (canonical exchange); restore
  with last-writer-wins. `0600` permissions (RNF-24).
- **Output envelope (RF-84, RF-85)**: stream-order interleaving preserved across
  one turn; syntax vs runtime error classification (`[SYNTAX]` for SyntaxError /
  IndentationError / TabError; `[RUNTIME]` otherwise) with native traceback.
- **Kernel crash resilience (RF-86)**: bridge auto-respawns the kernel on death;
  the next turn restores `AGENT_STATE` from disk and prepends a
  `kernel restarted` notice.
- **Connection-file HMAC signing (RF-92, RNF-25)**: connection file signed
  `hmac-sha256` with a non-empty key; sanitized environment (`PYTHONPATH`,
  `PYTHONHOME`, `PYTHONSTARTUP` stripped; `PYTHONNOUSERSITE=1`); project-root cwd.

### Fixed
- **Orphan process guard**: the kill path now uses `process.kill(-pid, …)` against
  the bridge's process group and walks any in-flight terminate before spawning a
  new child, so a `kill()` mid-`start()` cannot leak an orphan kernel.
- **Bridge message routing**: a stray nonce line on incoming `msg`/`ret` frames
  is now filtered against the active turn before being pushed to `pyBridgeLines`,
  eliminating false-positive classification when multiple turns interleave.

### Known issues
- **RF-82 persistSnapshot deep hang**: when `persistSnapshot()` is called against a
  kernel that has just executed a previous turn, the bridge emits no iopub message
  for ~60 s and `writeAndCollect` times out. Reproduction is reliable; root cause
  is in the bridge ↔ kernel iopub path. A small cleanup of the dump snippet (no
  more local `sys as _sys` rebind) shipped in this release; the underlying hang
  remains open and is tracked under RF-82 in `tests/REQUIREMENTS.md`.

### Infra
- pyrepl integration suite: 10 cases (RF-80 boot, RF-84 stream order, RF-82
  in-kernel state, RF-82 persistSnapshot, RF-85 runtime traceback, RF-85 [SYNTAX]
  classification, RNF-25 isolation, RF-92 HMAC, RF-86 crash respawn, RNF-28 no
  sentinel leak). At 0.5.0 release: 8 / 10 green; the two RF-82/RF-85 failures
  described above.
- Unit suite: 244 / 244 green.
- TypeScript: `bunx tsc --noEmit` 0 errors / 0 warnings.

### Commit log - Jupyter Python REPL core (M3b)

- feat(env): envelope [ENV] now branches on Lua/Python kernel — Lua turns carry { lua, rep, luarepl }; Python/Jupyter turns carry { lang:"python", py, ipykernel, jc, zmq, rep, luarepl }.
- feat(repl): kill() awaits child 'exit' (3s timeout) with killGroup fallback; ensureAlive() awaits terminating before respawn; process.on('exit') + SIGINT handlers SIGKILL every tracked group pid — no more orphan Python children after a session ends.
- feat(jw): BootInfo widened with optional cmd? field (jupyter-wire.ts).
- fix(env): EnvelopeInput.env widened to a Lua-or-Python union; buildEnvelope falls back to env.py when env.lua is absent.
- docs: README + CHANGELOG updated for 0.5.0 (this release).
- chore: tests/integration/pyrepl.test.ts — 8/10 green on real ipykernel 7.3.0 (RF-80/84/82-state/85-runtime/RNF-25/RF-92). Known slow-path issues tracked for follow-ups: RF-82 cold-boot timeout, RF-85 syntax iopub quirk, RF-86 respawn race.

## [0.4.1] - 2026-08-27

### Fixed
- **TUI whole-frame collapse (RF-59)**: ctrl+o left the luarepl result frame tall
  (per-section truncation kept all six envelope sections). `buildCollapsedPreview` now
  emits a compact few-line summary (env, state keys, INPUT/OUTPUT line counts, DUMP
  status, expand hint) so the entire frame collapses like every other pi tool. Expanded
  view and [INPUT] Lua syntax highlighting are unchanged; the full envelope still ships
  to the model context.

## [0.3.0] - 2026-08-26

### Added (MINOR)
- **RLM sub-LLM core (S0/M1)**: `llm_query`/`llm_query_batched` via the host's public `ctx.modelRegistry` facade — zero `pi-ai` import; injectable `FakeBackend` (RNF-14).
  - Depth cap enforced before the network call (RF-15/RNF-10, `RLM_DEPTH_EXCEEDED`); per-turn budget on subcalls/tokens with reset (RF-16/RNF-17, `BUDGET_EXCEEDED`).
  - Journal `sub_llm_start/end/error` with subcall_id/duration/tokens (RF-26); deterministic secrets redactor for `sk-*`/`Bearer`, default-on (RNF-12); registry failure propagates typed without killing the session (RNF-16/S0).
- **M2**: programmatic chunking (`src/rlm/chunking.ts`) + JIT snippet compilation (`src/rlm/jit.ts`).
- **M3**: local memory-store (`src/rlm/memory-store.ts`).
- **M4**: real window telemetry with slope/ETA (RF-27); markdown notes with frontmatter (RF-21); transactional era compaction — ratio ≥10x, failure preserves the working set (RF-20/RNF-18).
- **M7**: reflexion lite — convergence, max_iters, per-iteration journal (RF-22).
- **M8**: resilience — circuit breaker CLOSED/OPEN/HALF_OPEN + clamped p50×1.5 adaptive timeout (RF-23/RF-24).
- **M9**: progress throttle >2s (~1 ev/s, payload intact) (RF-25).
- **M12**: OOLONG-lite benchmark (`bench/oolong-lite.bench.ts`).
- Command `/luarepl extensions activate|deactivate` (RF-28/RF-29/RF-30): toggle tools from OTHER extensions/MCPs with anti-lockout (the `luarepl` tool is protected), idempotent and stateless (derived from getAllTools/getActiveTools).

### Fixed
- `LUAREPL_VERSION` aligned with the manifest: the `[ENV]` envelope reported `0.1.0` while `package.json` was at `0.2.0` — both now at `0.3.0`.

### Infra
- Suite expanded to ~132 tests (unit + integration + e2e), traceable to RF-01..RF-30 / RNF-01..RNF-18 in `tests/REQUIREMENTS.md`.
- Planning docs: `docs/IMPROVEMENTS_REPORT.md`, `docs/IMPROVEMENTS_PLAN.md`, `docs/PENDENCIES.md`.
- Pre-1.0 phase (SemVer rule 7): the public API is not yet declared stable; future breaking changes bump MINOR until 1.0.0.

## [0.2.0] - 2026-08-26

### Added (MINOR)
- Tool `luarepl`: the agent's exclusive action execution environment — persistent Lua REPL with context-as-variable (RLM), print-gating, and active memory.
  - `AGENT_STATE` persists across turns with Memento snapshot/restore (`.agent/snapshots/`).
  - Custom sentinel-nonce protocol; hex-encoded returns; input echo discarded.
  - 50KB / 2000-line truncation with the complete file at `.agent/last-full-output.log`.
  - Append-only episodic journal (`.agent/events.log`) + auditable envelope `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]`.
  - Configurable SIGKILL timeout (`timeout_ms`, default 60s); automatic re-spawn with restore.
- Automatic resolution to the latest stable Lua interpreter (lua5.5→…→lua); override via `LUAREPL_LUA`.
- Cooperative cancellation via `AbortSignal` (RF-09/RNF-05): interrupted turn finishes in <1s; pre-aborted signal fails without spawning.
- E2E layer via real SDK (`createAgentSession`): luarepl activates with built-ins disabled (`noTools:"builtin"`).
- TDD suite: 54 tests (unit + integration + e2e), traceable to RF-01..09 / RNF-01..06 in `tests/REQUIREMENTS.md`.
- v8 coverage: global 94%, `src/tools/**` 94.2% (target ≥90%), `src/repl/**` ~95%.
- MIT license (LICENSE).
- COMMAND `/luarepl builtin activate|deactivate` (RF-10/RF-11): toggles pi's built-in tools — distinct from the `luarepl` TOOL. Idempotent, no closure state.
- RF-12: built-ins DISABLED BY DEFAULT — applied at session_start + per-turn guard (usage invariant).

### Changed
- **Runtime**: **pure** Lua interpreter in `-i` mode — rep.lua/luarepl (luarocks) removed as a runtime dependency (user decision, 2026-08-26).
- AGENTS.md rev 1.2.0 reflecting the new runtime and corresponding troubleshooting.

### Infra
- **M0** milestone reached: tool registered in pi (v0.84.3) + real smoke green (`SMOKE-DONE 42`); the BOOTSTRAP exception expired.
- Repo versioned via colocated jj (git is user-exclusive).

## [0.1.0] - 2026-08-26

- Initial version declared in the manifest (greenfield; no extension code yet).
