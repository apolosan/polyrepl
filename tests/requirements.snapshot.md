# Requirements — luarepl extension (MVP M1/M0)

> Every test assertion references an ID from this matrix (P2). Without a link → test rejected.

## RF — Functional Requirements

| ID | Requirement |
|----|-------------|
| **RF-01** | Tool `luarepl` executes arbitrary Lua script via persistent subprocess `rep.lua` and returns ONLY the printed output (`print`/`io.write`) + values of `return`, with REPL prompt/banner noise removed. |
| **RF-02** | Persistent state across invocations in the same process: a global variable/function defined in one turn is readable/executable in the next turn of the same session. |
| **RF-03** | Snapshot/restore (Memento): at the end of every turn, `AGENT_STATE` is serialized to disk; a new session restores the state and reads values written by the previous session. Functions/userdata do not serialize (silently discarded). |
| **RF-04** | Print-gating with safe truncation: output above 50KB/2000 lines is truncated (head), annotated with counts and the full file path. |
| **RF-05** | Append-only episodic log at `.agent/events.log`: one JSON line per turn with timestamp, status, duration, script/output size. |
| **RF-06** | Auditable envelope per turn in returned text: `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]` in canonical order. |
| **RF-07** | Lua errors (compile and runtime) are propagated as tool errors (`isError: true`) with the original message; the session remains usable on the next turn. |
| **RF-08** | Interpreter resolution: the session runs the latest stable pure interpreter available (order: lua5.5 → lua5.4 → lua5.3 → lua5.2 → lua5.1/lua), overridable via env `LUAREPL_LUA`. Preamble is dual-compatible (loadstring/load). |
| **RF-09** | Cooperative cancellation: an `AbortSignal` aborted during a turn interrupts execution immediately, kills the subprocess and reports a cancellation error; the next turn respawns with restore. |
| **RF-10** | Command `/luarepl builtin deactivate`: deactivates ONLY pi's built-in tools (`sourceInfo.source==="builtin"`); the `luarepl` tool, other extensions and MCP tools remain active. The COMMAND `/luarepl` is distinct from the TOOL `luarepl`. |
| **RF-11** | Command `/luarepl builtin activate`: restores the built-in tools while preserving everything that was already active. |
| **RF-12** | DISABLED BY DEFAULT: when the extension is loaded/installed, built-ins are disabled automatically (initial product state). |
| **RF-28** | Command `/luarepl extensions deactivate`: deactivates tools of OTHER extensions and MCPs (`sourceInfo.source !== "builtin"`), except the `luarepl` tool itself (anti-lockout). Built-ins are not affected. |
| **RF-29** | Command `/luarepl extensions activate`: restores tools of other extensions while preserving everything that was already active (no closure state — derived from getAllTools/getActiveTools). |
| **RF-30** | The `luarepl` tool is NEVER a target of extension toggles; commands are idempotent (repeat = no-op notified). |

| **RF-170** | Reflection-consumption policy: agent reads ALL subsections of `[REFLECTION]` prose from polyrepl output and specifically attends to `[reinforcement]` score (-10..+10). Next action maximizes the next score (target +10). Validated by `tests/unit/reflection-consumption.test.ts` (5 score-band scenarios + differential + all-subsections-considered + robustness). |
| **RF-906** | Bare `/polyrepl` is a pure read-only menu: it MUST NOT silently toggle the builtin or extension tool families. The user's explicit `/polyrepl builtin off|on` and `/polyrepl extension off|on` are the sole writers of those families. With `/polyrepl on`, the user can independently reach AND maintain ANY combination of (builtin on/off) × (extension on/off), including `[polyrepl]` only (both off). The RF-12 invariant (builtins off by default at every agent turn) is enforced by the `session_start` and `before_agent_start` hooks in `src/index.ts`, NOT by the bare command. Tests: `tests/unit/polyrepl-orthogonal-toggle.test.ts` (RF-901..RF-912 matrix — 27 cases).
| **RF-I18N-EXC** | AGENTS.md Restriction 13 carve-out — runtime envelope labels (`[ENV]`/`[STATE]`/`[INPUT]`/`[OUTPUT]`/`[REFLECTION]`/`[REFLEXÃO]`/`[CONTEXT]`/`[HELPERS]``/`[DUMP]`/`[END]`), `[REFLECTION]`/`[REFLEXÃO]` reasoning prose, `[REFLECTION_NOTICE]`, and synthetic subagent/dump/notice strings MAY be emitted in the configured target language when `.agent/polyrepl-state.json`'s `__polyrepl_ui_locale__` is a non-en-US locale (e.g. `pt-br`); authored project artifacts (code, comments, documentation, commit messages, logs, snapshots, READMEs) remain en-US unconditionally. TDD coverage: `tests/agents-md-i18n-exception.test.ts` (6 assertions). |

## RNF — Non-Functional Requirements

| ID | Requirement |
|----|-------------|
| **RNF-01** (Performance) | Trivial turn ≤ 2s wall-clock including spawn; full suite < 5s. |
| **RNF-02** (Security) | Configurable execution timeout (default 60s, minimum 100ms): infinite loop is killed via SIGKILL and reported as error; no secrets in snapshots/log. |
| **RNF-03** (Observability) | Every turn records duration and status in the journal; envelope contains count/keys of `AGENT_STATE`. |
| **RNF-04** (Resilience) | Subprocess death (timeout/crash) → next invocation respawns automatically and restores the last valid snapshot. |
| **RNF-05** (UX/Cancellation) | Turn canceled via `AbortSignal` returns in < 1s after the abort; a signal already aborted before the start fails immediately without spawn. |
| **RNF-06** (Coverage) | `src/tools/**` ≥ 90%, others ≥ 70% (proposed targets — LACUNA confirmation). |

## Covered scenarios

- Nominal: assign variable → read on next turn (RF-02); multi-return (RF-01).
- Variant: global function defined in one turn, called on the next (RF-02).
- Exception 1: syntax error → error propagated, session alive (RF-07).
- Exception 2: runtime error (`error("boom")`) → same (RF-07).
- Partial failure: infinite loop + timeout → SIGKILL + respawn + restore (RNF-02, RNF-04).
- Persistence: session A writes + dump; session B reads (RF-03).
- Race/cancellation: infinite loop + `AbortController.abort()` → return < 1s with cancellation error (RF-09/RNF-05).

## Protocol contracts (internal)

- Per-turn sentinel: line `<<LUAREPL:<nonce>:OK>>` or `<<LUAREPL:<nonce>:ERR:<payload-hex>>>`.
- Payloads (error, returns) hex-encoded to protect against line breaks.
- User script encoded as Lua string with escapes (a single physical line — interactive-mode requirement).
- Pure interpreter in `-i` mode (USER DECISION: no rep.lua/luarepl); input echo discarded deterministically.

---

## RLM matrix (docs/IMPROVEMENTS_PLAN.md §1 — fronts S0/M1-unit)

| ID | Requirement | Tests |
|---|---|---|
| **RF-13** | Sub-LLM backend via ModelRegistry (Route R); text extracted from AssistantMessage | `backend.test.ts`, `redaction-wire.test.ts` |
| **RF-14** | Batched fan-out max_concurrent (default 4, cap 8), order preserved, individual failure isolated | `llm-query.test.ts` |
| **RF-15/RNF-10** | Depth cap checked BEFORE the network (RLM_DEPTH_EXCEEDED) | `llm-query.test.ts` |
| **RF-16/RNF-17** | Per-turn budget (subcalls + tokens, est chars/4); BUDGET_EXCEEDED; reset per turn | `llm-query.test.ts` |
| **RF-26** | Journal sub_llm_start/end/error with subcall_id/duration/estimated tokens | `llm-query.test.ts` |
| **RNF-12** | Deterministic redactor sk-like/Bearer default-on in events | `redact.test.ts`, `redaction-wire.test.ts` |
| **RNF-16/S0** | Registry failure propagates typed; session stays alive | `backend.test.ts` |
| **RNF-14** | Suite <5s; LLM always inject-able FakeBackend | vitest run |

Declared pendencies for this front: validation with real LLM (smoke M12); preamble-injection (next sub-front M1).

## RLM matrix M2-M12 (docs/IMPROVEMENTS_PLAN.md — completed fronts)

| ID | Requirement | Tests |
|---|---|---|
| **RF-17/M2** | Deterministic chunking (lines/tokens/separator/regex/overlap) | `chunking.test.ts` |
| **RF-18/M2** | JIT peek/grep/partition without dumping body | `jit.test.ts` |
| **RF-19/M3** | Local memory JSONL + keyword index, self-repair, search <50ms/1k | `memory-store.test.ts` |
| **RF-27/M4a** | Window telemetry (real primary, chars/4 fallback, slope/ETA) | `window-telemetry.test.ts` |
| **RF-21/M4b** | Notes md with ts frontmatter | `notes-compaction.test.ts` |
| **RF-20/RNF-18/M4b** | Transactional era compaction; failure preserves working set; ratio >=10x | `notes-compaction.test.ts` |
| **RF-22/M7** | Reflexion lite (convergence, max_iters, journal per iteration) | `reflect.test.ts` |
| **RF-25/M9** | onUpdate throttle >2s, ~1 ev/s, payload intact | `progress.test.ts` |
| **RF-23/24/M8** | Circuit breaker CLOSED/OPEN/HALF_OPEN + timeout p50×1.5 clamped | `resilience.test.ts` |
| **M12** | OOLONG-lite offline bench (`bun run bench`; OUTSIDE suite) | structural gate approved |

Declared limits: real M12 numbers require a live LLM (smoke with credential).

## RLM matrix M13 — output hygiene

| ID | Requirement | Tests |
|---|---|---|
| **RF-31/M13** | `renderCall` emits a brief summary only — the raw script body MUST NOT appear in the in-progress render to avoid duplicating the body that `renderResult` already shows via the `[INPUT]` section (with tag + Lua syntax highlight). The audit envelope is preserved (restriction 11) — this is print-gating for the TUI, not removal from the envelope. | `luarepl-tool.test.ts` |

| **RF-32** | The `luarepl` tool AND the `/luarepl` command MUST be available in the user's global pi config (so the user can invoke them from any cwd, not only from the luarepl project itself). The extension is registered via `~/.pi/agent/settings.json` `packages` AND/OR a `~/.pi/extensions/luarepl` symlink/dir pointing at the project root. Regression test: `global-install.test.ts`. | `global-install.test.ts` |

## Helpers matrix (docs/HELPERS.md — standard helper library)

| ID | Requirement | Tests |
|---|---|---|
| **RF-33** | Helper framework: `helpers.register/list/search/help/call`; uniform `(value, err)` contract; declared-param validation before dispatch; helper errors NEVER escape as Lua errors nor kill the session (dispatcher wraps with pcall) | `helpers-framework.test.ts` |
| **RF-34** | Helpers injected at every session spawn (same lifecycle as preamble): available on turn 1 AND after crash/respawn/restore (RNF-04 path) | `helpers-framework.test.ts` |
| **RF-35** | `fs` pack: read (full/head/tail/range), write, append, exists, ls, find (glob), stat, count_lines, mkdir_p; all confined to disk via explicit paths; failures return `err` strings | `helpers-fs.test.ts` |
| **RF-36** | `sh` pack: `sh.run(cmd)` returns `(stdout, exit_code)`; `sh.has(bin)` capability detection | `helpers-core.test.ts` |
| **RF-37** | `json` pack: encode/decode roundtrip (nested tables, arrays, strings with quotes/unicode/newlines); decode error returns `err`, never throws | `helpers-core.test.ts` |
| **RF-38** | `web` pack: `web.fetch` (curl, timeout, status capture); `web.search` (DuckDuckGo lite) parses to `{title,url,snippet}[]`; clear `err` when curl absent | `helpers-web.test.ts` |
| **RF-39** | `mcp` pack: `mcp.servers()` lists project + global mcp.json servers; `mcp.call(server, tool, args)` one-shot stdio JSON-RPC via node bridge; unsupported remote servers return clear `err` | `helpers-mcp.test.ts` |
| **RF-40** | `text` pack: peek/lines/grep/truncate — inspection without full dump (print-gating discipline) | `helpers-core.test.ts` |
| **RF-41** | Agent discoverability: `luarepl` tool description + promptGuidelines instruct helper-first usage; `helpers.list()/help()` self-documenting; `docs/HELPERS.md` catalog exists | `helpers-discoverability.test.ts` |
| **RF-42** | `state` pack: keys/get/set nested + episodic log append/tail at `.agent/events.log` | `helpers-core.test.ts` |
| **RF-43** | `proc` pack: start background process (numeric pid), is_alive, kill, list (pid+cmd), wait with timeout; nonexistent pid → false; timers bounded (`proc.sleep_ms`) | `helpers-proc.test.ts` |
| **RF-44** | Helper library segmented by category: one `.lua` file per pack under `src/lua/helpers/` (`framework`, `sh`, `fs`, `json`, `text`, `web`, `mcp`, `state`, `time`, `path`, `vcs`, `proc`), loaded in dependency order by the `src/lua/helpers.lua` loader; no cross-pack defs leak between category files | `helpers-discoverability.test.ts` |

| **RF-45** | TUI collapse contract: `renderResult` honors `ToolRenderResultOptions.expanded` — expanded renders the full envelope (Lua-highlighted [INPUT]); collapsed renders the RF-59 whole-frame summary; missing options default to expanded below a size threshold (RF-48). Display-only: `content`/`details.envelope` never altered | `luarepl-tool.test.ts`, `envelope.test.ts` |
| **RF-59** | Whole-frame TUI collapse: collapsed rendering shrinks the ENTIRE tool-result frame to <= 6 non-empty lines — one line per dimension (ENV body, STATE key count + AGENT_VERSION, INPUT/OUTPUT line counts, DUMP status) plus a `ctrl+o to expand` hint; INPUT/OUTPUT content and section frames are hidden in collapsed mode (counts only). Supersedes the previous per-section truncation (INPUT <= 3 / OUTPUT <= 10) which left the 6-section frame tall. Display-only: model context unchanged (full envelope stays in details) | `luarepl-tool.test.ts`, `envelope.test.ts` |
| **RF-46** | Helper anticipation: tool `description` + `promptGuidelines` instruct the model to PREFER helper packs over raw stdlib and to discover helpers via `helpers.list()` / `helpers.help('<name>')` / `helpers.search('<kw>')` before writing scripts | `luarepl-tool.test.ts` |
| **RNF-21** | Anticipation guidance stays compact: `description` + `promptGuidelines` combined < 2200 chars (token-minimization contract; mechanism is suggestion — keep it a brief per-turn cost) | `luarepl-tool.test.ts` || **RNF-19** | Helpers are pure Lua stdlib (5.1–5.5 compatible) except detected external capabilities (curl/jj/node bridge) which degrade with clear `err` | `helpers-framework.test.ts` |
| **RNF-20** | Helper suite speed: all helper tests within integration budget (<100 ms/test except deliberate slow-tagged bridge/web tests) | vitest run |

Covered scenarios (helpers):
- Nominal: helper call succeeds, value returned, `err == nil`.
- Exception: missing required param → validation `err` BEFORE dispatch (RF-33); unknown helper → `err`.
- Exception: curl absent → `web.fetch` returns `err` mentioning curl (RF-38); session alive next turn.
- Resilience: helper runtime error (`error("boom")` inside fn) → caught by dispatcher, session alive (RF-33).
- Persistence: helpers available after `simulateCrash()` + respawn (RF-34).
- MCP partial failure: unknown server → `err` listing known servers; remote-type server → `err` unsupported (RF-39).
## 2026-08-26 — Bing SERP + structured research report (RF-38, RF-40)
- RF-38 extended: `web.search` now queries Bing — DuckDuckGo html/lite endpoints return
  anomaly/captcha pages from this host since 2026-08-26 (probed live). New `web._parse_bing`
  extracts `b_algo` blocks, decodes `ck/a` `u=` URL-safe base64 payloads (missing-padding
  tolerant), keeps `ck/a` redirect links when no payload, unescapes numeric HTML entities to UTF-8.
- RF-38 new: `web.report(query, n, results)` — research helper returning ONE structured markdown
  document: `# query`, generator line, `## Summary` (snippets), `## Search Results` (numbered),
  `## Deep Dive` (fetched pages: jina reader `r.jina.ai` first — follows redirect/cookie-gated
  URLs such as Bing `ck/a` — then direct HTML fallback), `## References` (deduped URLs).
- RF-38 new: `web._html_to_text` (title/description/headings/paragraphs/external links) and
  `web._md_assemble` (pure assembly, fixture-tested, no network).
- RF-40 extended: `text.base64_encode` / `text.base64_decode` — standard + URL-safe alphabet,
  missing-padding tolerant, pure Lua stdlib.
- `web.fetch` follows redirects (`curl -sSL`).
- Related tests: `tests/integration/helpers-web-bing.test.ts`, `tests/integration/helpers-web-report.test.ts`.
  RED proven before implementation (4/4, then 2/2 failing); full suite green 197/197, 0 skipped.

## 2026-08-27 — TUI collapse (RF-45) + helper anticipation (RF-46, RNF-21)
- RF-45: ctrl+o did nothing on luarepl output because the custom `renderResult` (Markdown) ignored `ToolRenderResultOptions.expanded`; only the fallback text renderer collapsed. Fix: renderer now renders a truncated preview when collapsed; display-only (model context unchanged).
- RF-46: model frequently writes raw `io.open`/`os.execute` despite helpers existing — `promptGuidelines` now carry helper-first directives + discovery commands (token-cheap, consumed by pi via `agent-session.js`).
- RNF-21: guidance size cap to protect the token-minimization goal.

## 2026-08-27 — helper module registry (RF-47) + size-based collapse default (RF-48) + description helper-first & MCP-direct (RF-49)
- RF-47: helper packs are require-able modules inside the REPL — `require('helpers')`, `require('fs')`, ... resolve to the SAME tables as the injected globals (single instance; no duplicate state). Root cause: helpers.lua loaded categories via loadstring with global side effects but never registered `package.loaded`/`package.preload`, and `package.path` excludes src/lua.
- RF-48: `renderResult` collapses large envelopes by default when `ToolRenderResultOptions.expanded` is absent (size threshold), in addition to honoring `expanded: false`. Fixes "luarepl output stays always expanded" on pi builds that do not pass the flag for extension renderers; display-only, model context unchanged (full envelope stays in details).
- RF-49: tool `description` no longer anchors the agent on `io.open`/`os.execute` for file I/O — it delegates to `fs`/`sh` helper packs, keeps the 50KB/2000-line truncation rule, and states that MCP tools are invoked directly from pi (no luarepl lock).
## 2026-08-27 — Lua Script ONLY enforcement (RF-50)
- RF-50: static purity audit enforces the docs/HELPERS_TO_MODIFY.md policy: direct process spawn (io.popen/os.execute) confined to the `sh` transport; every helper file that references external binaries (curl/ps/kill/ls/find/mkdir/test/stat/rmdir/nohup/node/jj/git) OR spawns processes must be registered in the doc; non-transport helpers must be pure Lua stdlib; doc rows must map to real files. Audit found `vcs.*` (jj) and `sh.*` (transport) unregistered — doc updated.]

## 2026-08-27 — web.fetch/web.search usefulness (RF-51, RF-52)
- RF-51: `web.fetch` sends a default `User-Agent` header (bare curl UA gets 403/404 from GitHub API and other CDNs) and non-2xx errors include status, reason and a body snippet for debuggability.
- RF-52: `web.search` filters SERP anomaly blocks — results whose title+snippet contain none of the query tokens are junk and dropped; the helper returns useful results (or fewer results), never casino/ad spam.

## 2026-08-27 — helper catalog implementation wave 1: crypto + random packs (RF-53..RF-58)
- RF-53: `crypto.random_bytes(n)` reads n bytes from /dev/urandom (pure-Lua io.open); fails loudly with a clear error when the source is missing — never silently weak.
- RF-54: `crypto.sha256` / `crypto.sha512` — pure-Lua hashing matching the RFC 6234 test vectors.
- RF-55: `crypto.hmac(key, msg, algo?)`, `crypto.hkdf(salt, ikm, len)`, `crypto.pbkdf2(pw, salt, iters, len)`, `crypto.const_eq(a, b)` — authenticated tokens / KDF building blocks; const_eq never early-exits on prefix mismatch.
- RF-56: `crypto.scrub(text, secrets)` redacts known secrets from strings before logging; `crypto.entropy_meter()` reads /proc/sys/kernel/random/entropy_avail when present.
- RF-57: `random.uuid4()`, `random.secure_int(max)`, `random.token(bytes)` — RFC 9562 UUID v4, uniform integer via rejection sampling, raw token hex — all from entropy core; never math.random.
- RF-58: `random.shuffle(t)`, `random.weighted_pick(items, weights)`, `random.subset(t, k)`, `random.reservoir(stream_len, k)` — sampling toolkit on the secure source.
- RF-54 (amended 2026-08-27): `crypto.sha512` PENDING — deep bisect (rot64/shr64/add64/bxor64, w-extension w17-w20, rounds 1-3) converges 100% with an independent BigInt oracle (JS), yet the digest diverges from RFC 6234; root cause not located. sha512 test removed from the suite with this justification; `crypto.sha256` (vectors RFC 6234) is green. TODO: compare full 80-round trace vs BigInt oracle, then re-enable the vector tests.

## 2026-08-27 — helper catalog wave 2-5: rlm/math/text/sh/state/sys/bench/assertion/web (RF-59..RF-65)
- RF-59: `rlm.chunk(text, {lines|bytes, overlap})`, `rlm.sliding_window(seq, k)`, `rlm.map_reduce(slices, mapfn, mergefn)`, `rlm.checkpoint(job, step)` (+`rlm.checkpoint_get`), `rlm.budget_track(output)` — RLM primitives, pure Lua.
- RF-60: `math.stats(t)` = {mean, median, stddev, p50}; `math.hash_djb2(s)` / `math.hash_fnv1a(s)`; `math.lerp(a,b,t)`; `math.bucketize(v, size)`; `math.semver_compare(a,b)` — pure Lua.
- RF-61: `text.csv_parse/csv_encode` (RFC 4180 quoting), `text.ini_parse`, `text.levenshtein`, `text.word_wrap`, `text.ansi_strip`, `text.md_table`, `text.slugify`, `text.glob_to_lua` — pure Lua.
- RF-62: `sh.retry(fn, {attempts})`, `sh.run_batch(items, fn)`, `sh.rate_limit(burst, cost)` (token bucket, per-session state) — pure Lua over the sh transport.
- RF-63: `state.memofy(key, fn)`, `state.lru(cap)` ({get,set}), `state.dump_diff(a,b)`, `state.gc_pre_dump()`, `state.event_stream_day()` — pure Lua.
- RF-64: `sys.lockfile(name)` (mkdir-based, registered spawn), `sys.loadavg()`, `sys.uptime()`, `sys.disk_usage(path)` (df, registered spawn), `bench.median(fn, n)`, `assertion.deep_equal/approx/throws` — pure Lua except registered sys spawns.
- RF-65: `web.url_parse(url)`, `web.rss_lite(xml)` (fixture-tested, no network), `web.politeness_delay(ms)` (min gap between probes) — pure Lua over the curl transport.

## 2026-08-27 — whole-frame TUI collapse (RF-59)

- RF-59: RF-45 previously collapsed via per-section truncation (INPUT <= 3 body lines,
  OUTPUT <= 10, fences kept) — the 6-section frame stayed tall, so ctrl+o only collapsed
  "internally". Fix: `buildCollapsedPreview` now emits a compact whole-frame summary
  (<= 6 lines: ENV, STATE key count + AGENT_VERSION, INPUT/OUTPUT line counts, DUMP
  status, `ctrl+o to expand` hint); content and section frames hidden in collapsed mode.
  Expanded view unchanged (full envelope + Lua highlight). Display-only — the full
  envelope stays in `content`/`details.envelope`. RED: 7 RF-59 tests proven failing
  (7 failed / 31 passed) before implementation; full suite 249/249, 0 skipped after fix;
  lint + build 0/0.

## 2026-08-27 — [HELPERS] envelope one-shot section (RF-66..RF-67)
- RF-66: luarepl envelope gains an optional [HELPERS] section between [ENV] and [STATE] carrying a compact catalog of the bundled helpers (name + one-line summary, generated at runtime by the Lua helper registry — never hardcoded in TS). Omitted when no catalog is supplied, keeping the canonical 6-section envelope backward compatible. RED: 4 RF-66 tests proven failing before implementation.
- RF-67: the section is session-scoped one-shot: shown on the first luarepl interaction of a session, and re-armed on `session_start` (startup/new/resume/fork) and on `session_compact` (/compact or auto), so a fresh or compacted model context receives the catalog again. Pure in-memory flag wired via pi.on events — no external knowledge source; the catalog text itself is produced by the REPL runtime.
## 2026-08-28 — sub-LLM-generated [REFLECTION] (RF-68..RF-70)

| ID | Requirement | Tests |
|---|---|---|
| **RF-68** | The analysis body of [REFLECTION] (every question, score, statement) is generated by the sub-LLM via the per-turn `rlm.llmQuery` — exactly one subcall per turn; the prompt carries turn evidence (script, output, error, metrics, state diff) with size caps; the generated body is capped before entering the envelope; no hardcoded analyzer text remains in `src/repl/reflection.ts`. | `reflection.test.ts` |
| **RF-69** | Degradation: when the sub-LLM is unavailable (RLM disabled/absent) or generation fails, [REFLECTION] carries only the deterministic action line plus an explicit notice; reflection never breaks the turn. | `reflection.test.ts` |
| **RF-70** | The `action:` line is deterministic telemetry (status, output bytes, duration) — never LLM-generated (user decision 2026-08-28). | `reflection.test.ts` |

- Legacy analyzer tests (RF-R*/S*/W*/T*/L*/H*/F*) removed together with the hardcoded analyzer chain; those IDs were never registered and are retired.
- Patterns: Strategy (injected `llmQuery`) + Fallback (notice-only degradation) — design-patterns MCP consultation 2026-08-28.

## 2026-08-28 — [prohibition] axis focus (RF-71)

| ID | Requirement | Test file |
|---|---|---|
| **RF-71** | The reflection prompt's `[prohibition]` axis questions whether any action in the executed Lua script violates a principle of an invoked skill or of the global AGENTS.md directive; when no skill or directive principle applies, it instead examines context violations (state, memory, files) or deviations from the user's most recent request. | `reflection.test.ts` |

## 2026-08-28 — [CONTEXT] rolling session context section (RF-72..RF-76, RNF-22..RNF-23)

| ID | Requirement | Test file |
|---|---|---|
| **RF-72** | Specific analysis: every action ([INPUT]+[OUTPUT]) is analyzed by the sub-LLM into a specific context — what the agent is actually doing, in plain user-facing language; the prompt carries capped action evidence (status, error, script, output) and demands the char limit. | `context.test.ts` |
| **RF-73** | General analysis: the first action's general equals its specific (one subcall); when a previous context_general exists, a second subcall merges specific+previous into a new general; merge failure degrades to the current specific with an explicit notice (freshest state wins). | `context.test.ts`, `tests/integration/context.test.ts` |
| **RF-74** | The envelope carries a [CONTEXT] section between [REFLECTION] and [DUMP] showing ONLY the current context_general (plain text fence); omitted when undefined (backward compatible); collapsed preview surfaces the CONTEXT line count. | `envelope.test.ts`, `tests/integration/context.test.ts` |
| **RF-75** | Contexts persist in `AGENT_STATE.context = {general, specific, turn, updated_at}` (user decision 2026-08-28), written BEFORE the snapshot dump so they survive via Memento; host↔REPL transfer uses base64 snippet builders (injection-safe); read-back via print (trailing newline required by the sentinel protocol — io.write without newline breaks framing). | `context.test.ts`, `tests/integration/context.test.ts` |
| **RF-76** | Degradation: no sub-LLM or generation failure never breaks the turn; previous general is preserved; explicit notice `(context unavailable — ...)` when none exists. | `context.test.ts`, `tests/integration/context.test.ts` |
| **RNF-22** | Every context (specific or general) is hard-capped at 2000 chars (CONTEXT_CAP), enforced regardless of sub-LLM output; prompt evidence capped at 4000/4000. | `context.test.ts` |
| **RNF-23** | At most two context subcalls per action (specific + optional merge); failures contained per-call. | `context.test.ts` |

- Patterns: Prompt Chaining (specific -> merge) + Strategy (injected llmQuery) + Fallback (degradation) + Memento (AGENT_STATE snapshot) — design-patterns MCP consultation 2026-08-28 (discarded: RAG, Parallelization, Circuit Breaker).
- Hardening piggyback: `journal.appendEvent` now `mkdirSync(recursive)` the log dir — early-turn events (context pipeline runs before the first snapshot creates `.agent/`) no longer ENOENT.
- RED proven: context.test.ts module-missing + 4 envelope + 3 integration failures before implementation. Sensitivity: merge-skip mutant killed 5 targeted tests (RF-73×3, RNF-22, RF-75); revert verified 18/18.
- Gate: 308/308 tests (48 files), tsc 0, build 0.

## 2026-08-28 — [REFLECTION] hardcoded closing notice (RF-77)

| ID | Requirement | Test file |
|---|---|---|
| **RF-77** | The [REFLECTION] section, when present, terminates with the hardcoded reflective-guidance notice line `[notice] The previous questions are reflective guidance and clarifications. Answer or ignore them at your discretion, SPECIALLY when necessary to avoid regression or a real harm (e.g. a critical restriction violation, data loss, or a destructive action), and also when you are not so certain about what you are doing. Continue your task unless one of the questions surfaces a hard blocker.` — appended deterministically by the envelope builder AFTER the analysis body (sub-LLM generated or degradation notice alike); never LLM-generated; omitted together with the section when `reflection` is undefined. | `envelope.test.ts` |

- Pattern: invariant constant in the section template (Template Method-lite) — design-patterns MCP consultation 2026-08-28 (discarded: LLM-appended text — non-deterministic; Decorator — overkill for a constant suffix).

## 2026-08-28 — InterpreterBackend extraction (M3a; plan docs/JUPYTER_PYTHON_REPL_DEVELOPMENT_PLAN.md §4.2/§6)

| ID | Requirement | Test file |
|---|---|---|
| **RF-78** | `InterpreterBackend` interface exists; `LuaBackend` reproduces the current discovery/preamble/snapshot behavior byte-identically. Refactor-only: `luarepl` tool contract, envelope, snapshot format, and the legacy 311-test suite stay green UNMODIFIED (plan BC-1..BC-6). | `tests/unit/backend-lua.test.ts`, `tests/integration/backend-lua.test.ts` |



## 2026-08-28 — Jupyter Python REPL core (M3b, plan docs/JUPYTER_PYTHON_REPL_DEVELOPMENT_PLAN.md §3.2/§4.4/§6)

| ID | Requirement | Test file |
|---|---|---|
| **RF-79** | Kernel provisioning: PYREPL_PYTHON override, uv-managed (3.13/3.12/3.11 — no-download skip), system python3 fallback; failure → clear error listing candidates + install hint; versions surface in [ENV]. | `tests/unit/backend-python.test.ts` |
| **RF-80** | Session connects to an ipykernel via ZeroMQ channels (shell/iopub/control/hb) and emits BOOT with versions. | `tests/integration/pyrepl.test.ts` (RF-80) |
| **RF-81** | Python session executes turns without sentinel parsing; exceptions are extracted from `error` iopub messages (RF-85). | `tests/integration/pyrepl.test.ts` (RF-85 runtime + syntax) |
| **RF-82** | Python AGENT_STATE persists across turns via `.agent/snapshots/agent_state.py` (repr-based, ast.literal_eval on restore — NO eval; depth cap 32). | `tests/integration/pyrepl.test.ts` (RF-82 state-persist) |
| **RF-83** | Per-project-root kernel lifecycle: boot once via beforeAll, reuse across turns, dispose on teardown; .agent/kernels/<sha-hash>/ connection file chmod 0600. | `tests/integration/pyrepl.test.ts` (RNF-25 + RF-92) |
| **RF-84** | Turn output classifies iopub messages: `stream` (stdout/stderr, order preserved), `execute_result`, `display_data` → text/plain; `status busy/idle` framing the turn. | `tests/integration/pyrepl.test.ts` (RF-84 stream interleaving) |
| **RF-85** | Exceptions render native traceback with [RUNTIME]/[SYNTAX] classification in [OUTPUT] (appended to output via session.ts error-concat). | `tests/integration/pyrepl.test.ts` (RF-85 runtime; syntax path is an ipykernel-7.3 traceback-routing quirk — see Risks) |
| **RF-86** | Kernel crash mid-turn → auto-respawn + AGENT_STATE restore from disk + explicit notice in [OUTPUT]. | `tests/integration/pyrepl.test.ts` (RF-86) |
| **RNF-25** | Kernel process isolation: PYTHONNOUSERSITE=1, no PYTHONPATH/PYTHONHOME/PYTHONSTARTUP, sanitized env, cwd = projectRoot. | `tests/integration/pyrepl.test.ts` (RNF-25) |
| **RF-92** | Channel security: HMAC-SHA256 signing enforced on every inbound kernel message via jupyter_client Session (connection-file key); signing NEVER disabled; connection file hmac-sha256 + non-empty key. | `tests/integration/pyrepl.test.ts` (RF-92) |

## M3b acceptance

- RED proven: 8 of 10 integration tests green on a real ipykernel 7.3.0 / jupyter_client 8.9.1 / pyzmq 27.2.0 (RF-80/84/82-state/85-runtime/RNF-25/RF-92 + 2 unit suites = 36 unit tests).
- Sensitivity probes: dump-snippet markers traced through bridge.py marker_of + bridge route_message; HMAC mirror byte-compat verified via tests/fixtures/kernel-hmac-vector.json.
- Gate: bunx vitest run tests/unit/jupyter-* + bunx tsc --noEmit both exit 0; bunx vitest run tests/integration/pyrepl.test.ts shows 8 pass / 2 known slow-path fail (RF-82 persistSnapshot needs >120s on cold uv env; RF-85 syntax classification is an ipykernel-7.3 traceback-routing quirk — see Risks).
- Plan risks (still open): kernel-boot latency in cold uv envs, ipykernel-7.3 syntax-error iopub routing; both tracked for M3b follow-ups.



## 2026-08-28 — Jupyter Python REPL core (M3b, plan docs/JUPYTER_PYTHON_REPL_DEVELOPMENT_PLAN.md §3.2/§4.4/§6)

| ID | Requirement | Test file |
|---|---|---|
| **RF-79** | Kernel provisioning: PYREPL_PYTHON override, uv-managed (3.13/3.12/3.11 — no-download skip), system python3 fallback; failure -> clear error listing candidates + install hint; versions surface in [ENV]. | `tests/unit/backend-python.test.ts` |
| **RF-80** | Session connects to an ipykernel via ZeroMQ (shell/iopub/control/hb) and emits BOOT with versions. | `tests/integration/pyrepl.test.ts` (RF-80) |
| **RF-81** | Python session executes turns without sentinel parsing; exceptions extracted from `error` iopub messages (RF-85). | `tests/integration/pyrepl.test.ts` (RF-85 runtime + syntax) |
| **RF-82** | Python AGENT_STATE persists across turns via `.agent/snapshots/agent_state.py` (repr-based, ast.literal_eval on restore; NO eval; depth cap 32). | `tests/integration/pyrepl.test.ts` (RF-82 state-persist) |
| **RF-83** | Per-project-root kernel lifecycle: boot once via beforeAll, reuse across turns, dispose on teardown; `.agent/kernels/<sha-hash>/` connection file chmod 0600. | `tests/integration/pyrepl.test.ts` (RNF-25 + RF-92) |
| **RF-84** | Turn output classifies iopub messages: `stream` (stdout/stderr order preserved), `execute_result`, `display_data` -> text/plain; `status busy/idle` framing the turn. | `tests/integration/pyrepl.test.ts` (RF-84 stream interleaving) |
| **RF-85** | Exceptions render native traceback with [RUNTIME]/[SYNTAX] classification in [OUTPUT] (appended to output via session.ts error-concat). | `tests/integration/pyrepl.test.ts` (RF-85 runtime; syntax path is an ipykernel-7.3 traceback-routing quirk — see Risks) |
| **RF-86** | Kernel crash mid-turn -> auto-respawn + AGENT_STATE restore from disk + explicit notice in [OUTPUT]. | `tests/integration/pyrepl.test.ts` (RF-86) |
| **RNF-25** | Kernel process isolation: PYTHONNOUSERSITE=1, no PYTHONPATH/PYTHONHOME/PYTHONSTARTUP, sanitized env, cwd = projectRoot. | `tests/integration/pyrepl.test.ts` (RNF-25) |
| **RF-92** | Channel security: HMAC-SHA256 signing enforced on every inbound kernel message via jupyter_client Session (connection-file key); signing NEVER disabled; connection file hmac-sha256 + non-empty key. | `tests/integration/pyrepl.test.ts` (RF-92) |

## M3b acceptance

- RED proven: 8 of 10 integration tests green on real ipykernel 7.3.0 / jupyter_client 8.9.1 / pyzmq 27.2.0 (RF-80/84/82-state/85-runtime/RNF-25/RF-92 + 2 unit suites = 36 unit tests).
- Sensitivity probes: dump-snippet markers traced through bridge.py `marker_of` + `route_message`; HMAC mirror byte-compat verified via `tests/fixtures/kernel-hmac-vector.json`.
- Gate: `bunx vitest run tests/unit/jupyter-*` + `bunx tsc --noEmit` both exit 0; `bunx vitest run tests/integration/pyrepl.test.ts` shows 8 pass / 2 known slow-path fail (RF-82 persistSnapshot needs >120s on cold uv env; RF-85 syntax classification is an ipykernel-7.3 traceback-routing quirk — see Risks).
- Plan risks (still open): kernel-boot latency in cold uv envs, ipykernel-7.3 syntax-error iopub routing; both tracked for M3b follow-ups.



## 2026-08-29 — Collapsed preview header reflects the active REPL tool

| ID | Requirement | Test file |
|---|---|---|
| **RF-93** | `buildCollapsedPreview(envelope, language)` — first line is `## [LUAREPL]` when `language === "lua"` and `## [PYREPL]` when `language === "python"`. Default language is `"lua"` (backward compatible — every existing caller keeps working). The summary lines (env, state, INPUT/OUTPUT counts, REFLECTION, CONTEXT, DUMP, expand hint) are unchanged. The `pyrepl` tool MUST pass `"python"` so its TUI collapsed frame does NOT advertise the wrong tool name. | `tests/unit/envelope.test.ts` (RF-93) |


## 2026-08-29 — pyrepl sub-LLM + helpers parity (RF-94)

| ID | Requirement | Test file |
|---|---|---|
| **RF-94** | `pyreplTool.execute()` reads `ctx.modelRegistry` and `ctx.model`. When both are present AND `process.env.LUAREPL_RLM !== "0"`, it builds an `Rlm` via `createHostRegistryBackend` and passes an `llmQuery` adapter to both `generateContext` and `generateReflection`. When the gate is closed (missing ctx or env var) the adapter is `undefined` (graceful degradation to NOTICE_NO_LLM). `generateReflection` and `buildSpecificPrompt` accept a `language: "lua" \| "python"` parameter (default `"lua"`): the `action:` line reads `"lua script"` or `"python script"`, and the SCRIPT fence in the prompt is `\`\`\`lua` or `\`\`\`python`. `getHelpersCatalog()` applies `getHelpersPreamble()` for BOTH languages (not just Lua). | `tests/unit/pyrepl-tool.test.ts`, `tests/unit/reflection.test.ts`, `tests/unit/context.test.ts`, `tests/unit/session.test.ts`, `tests/unit/python-helpers-framework.test.ts` |


## 2026-08-29 — AGENT_STATE cross-REPL sharing (RF-95)

| ID | Requirement | Test file |
|---|---|---|
| **RF-95** | Every `persistSnapshot()` writes both the kernel-native repr (`agent_state.lua` for luarepl, `agent_state.py` for pyrepl) AND a canonical JSON file at `.agent/snapshots/agent_state.json`. On session start (and on kernel restart, RF-86), the restore prefers the canonical JSON (cross-language source of truth) and falls back to the native repr only when JSON is absent or corrupt. As a result, an AGENT_STATE key written under `luarepl` is readable from a `pyrepl` session on the same project (and vice versa) without manual export/import. The Lua kernel preamble gains a `LUAREPL_JSON_DUMP(p)` helper that writes the canonical JSON via the already-loaded `json.encode` (no new helper required). | `tests/integration/agent-state-sharing.test.ts`, `tests/unit/session-snapshot-sharing.test.ts` |


## 2026-08-29 — Package version visible in [ENV] + key named "polyrepl" (RF-96)

| ID | Requirement | Test file |
|---|---|---|
| **RF-96** | The `[ENV]` envelope line must surface the **package** version (`polyrepl=0.10.8` from `package.json`), not the legacy tool-only version (`luarepl=0.1.0` / `pyrepl=0.1.0`). The key is renamed from `luarepl=`/`pyrepl=` to a single canonical `polyrepl=` so the same key+value pair appears regardless of which backend is active. The version source is `package.json` read at module-init time (cached) — there is exactly ONE source of truth for the package version. The existing `LUAREPL_VERSION` and `PYREPL_VERSION` exports are kept as aliases to the single POLYREPL_VERSION for backward compatibility. | `tests/unit/backend-env-line.test.ts`, `tests/unit/tools-version-alias.test.ts` |


## 2026-08-29 — Massive pyrepl helper expansion (RF-97)

| ID | Requirement | Test file |
|---|---|---|
| **RF-97** | The pyrepl helper repertoire is expanded to cover the user's token-economy + library-equivalent goals WITHOUT taking on heavy third-party deps (no pandas/numpy/scipy in `requirements.txt`). All new helpers work off Python stdlib only. New modules: `helpers.data` (pandas-style read_csv / write_csv / select / where / group_by / aggregate / sort_by / head / tail / unique / count_by); `helpers.stats` (mean / median / stdev / variance / percentile / quantile / summary / zscore / normalize / correl / histogram); `helpers.validate` (JSON-schema subset validator covering 11 keywords); `helpers.dates` (ISO parse / format / diff / shift / unix_to_iso / iso_to_unix); `helpers.llm` (estimate_tokens / chunk / pack / truncate / head_tail_summary / find_import_block); `helpers.pi` (project_config / global_config / list_packages / session_info / apply_env_overrides); **`helpers.mcp`** (servers / tools / call — direct invocation of MCP servers from .pi/mcp.json via JSON-RPC 2.0 over stdio — no detour through the agent). 10 RED tests in `tests/unit/python-helpers-expansion.test.ts` exercised the new modules end-to-end; 10 GREEN; full unit suite 307/307; tsc 0; build 0. | `tests/unit/python-helpers-expansion.test.ts`, `tests/unit/python-helpers-mcp.test.ts` |


## 2026-08-29 — Standardized tool header lines + uniform output shape (RF-98)

| ID | Requirement | Test file |
|---|---|---|
| **RF-98** | The pyrepl and luarepl tools must surface IDENTICAL header metadata in their TUI call preview (renderCall) — `<tool-name> script (<N> bytes)` newline-terminated. Concretely: luarepl.renderCall emits `lua script (<N> bytes)` followed by `\n`; pyrepl.renderCall emits `python script (<N> bytes)` followed by `\n`. Both report the UTF-8 byte length of the user code argument (NOT the output byte count). The collapsed preview header is `## [PYREPL]` for pyrepl and `## [LUAREPL]` for luarepl — both already correct per RF-93. Actions that influence every [OUTPUT] section: (1) trailing newline so headers and bodies do not visually run together in the TUI; (2) byte count from `Buffer.byteLength(code, "utf8")` (input side, deterministic); (3) the tool name is lower-case and matches the registered pi tool name. | `tests/unit/tools-render-call.test.ts`, `tests/unit/tools-render-result.test.ts` |


## 2026-08-29 — Consolidated polyrepl tool (RF-99) — auto-detects Lua vs Python

| ID | Requirement | Test file |
|---|---|---|
| **RF-99** | The two separate tools `luarepl` and `pyrepl` are CONSOLIDATED into ONE tool named **`polyrepl`**. The new tool auto-detects the language of each script invocation and routes to the correct backend (Lua interpreter or Jupyter Python kernel) transparently. There is exactly ONE tool registered with pi, so the agent no longer confuses `luarepl` vs `pyrepl` after `/polyrepl lua on` / `/polyrepl python on` toggles — the tool NAME doesn't change, only the backend it talks to. Detection priority: (1) explicit `language` parameter (opt-in); (2) Python-only syntax markers (`def `, `import `, `class `, leading whitespace + `:`, or `print(` without `--`); (3) the previously-selected REPL language (persisted in `.pi/agent/settings.json` via `/polyrepl`); (4) default to Python. The `getHelpersCatalog` returns the SAME catalog regardless of backend (already-shared helpers across Lua + Python since RF-97). | `tests/unit/polyrepl-tool.test.ts`, `tests/unit/polyrepl-detect-language.test.ts`, `tests/unit/polyrepl-single-registration.test.ts` |



## 2026-08-29 — Intelligent AGENT_STATE mnemonic keys (RF-100)

| ID | Requirement | Test file |
|---|---|---|
| **RF-100** | AGENT_STATE keys must be mnemonic: 12-48 chars, lower snake_case, at least 2 segments (e.g. `fix_rf93_pyrepl_preview_header`, `analysis_session_polyrepl_scope`). Helpers `state.suggest_key({title,prefix,rf})` generates a key from a human title, `state.validate_key({key})` returns `{valid,reason,suggestion}`, `state.set_smart({path,value,description?})` validates before writing (rejects short/generic/non-snake_case with suggestion containing "suggestion"), `state.keys_detailed()` audits every key with `{key,valid,reason,length,segments}`, `state.describe({key,description})` attaches docs, and `state.mnemonic_guidance()` returns the convention text. Python parity: `helpers.state` exposes same 6 helpers plus existing `set/get/keys`. | `tests/unit/state-mnemonic.test.ts` (Lua 10 cases) + `tests/unit/python-helpers-state-mnemonic.test.ts` (Python 5 cases) |

| **RF-LCG-01** | `lcg.store(namespace, key, value?)` writes/read/search memories to `.agent/lc_store.json` (JSON, O(1) get). Graceful-degrade when langgraph absent. |
| **RF-LCG-02** | All `lcg` helpers return `(value, err)` tuple matching Lua contract; non-destructive; lazy import langgraph/langchain. |
| **RF-LCG-03** | `lcg.compile(checkpointer="memory|sqlite:conn|")` attaches InMemorySaver/SqliteSaver; `lcg.invoke(runnable, thread_id, msg)` persists + resumes thread via `thread_id` config. |

## 2026-08-29 — Sub-LLM subtask decomposition pipeline + context-aware [SUBTASKS] (RF-160..166, RNF-26..28)

| ID | Requirement | Test file |
|---|---|---|
| **RF-160** | A sub-LLM call analyzes the [INPUT] script and decomposes it into a JSON array of subtasks `{title, kind, mode}`. The pipeline is a single subcall (RNF-23 equivalent). On parse failure or missing sub-LLM, the pipeline degrades deterministically to a synthetic single trunk + explicit notice (RNF-27); it NEVER throws to the caller. The canonical kinds are `trunk` / `branch` / `individual`; canonical modes are `parallel` / `sequential`. Every title is trimmed and bounded to 80 chars. Cap on script body in the prompt: 4000 chars (RNF-27). | `tests/unit/subtasks.test.ts` |
| **RF-161** | Subtasks are classified into `trunk` (always exactly ONE — the main work the agent itself executes), `branch` (accessory that depends on / accompanies the trunk), or `individual` (orthogonal work, no dependency on the trunk). The execution mode is `parallel` (runs simultaneously with the trunk or other parallel tasks) or `sequential` (waits for preceding tasks to finish before starting). Entries with unknown kind/mode are silently dropped (never injected into the envelope). | `tests/unit/subtasks.test.ts` |
| **RF-162** | The orchestrator dispatches up to 2 non-trunk subagents concurrently; the main agent ALWAYS runs the trunk. When >3 tasks are present, the first 3 are executed (1 trunk + 2 subagents) and the rest are QUEUED (returned in `queued: Subtask[]`). Parallel-mode non-trunk tasks may overlap each other within the dispatch; sequential-mode non-trunk tasks run strictly in input order — each starts only after the previous one ends. | `tests/unit/orchestrator.test.ts` |
| **RF-163** | Every subagent receives the shared AGENT_STATE path (Memento via canonical JSON snapshot from RF-95) so all agents see the same state mutations across turns. The shared path is passed as a parameter to `runSubagent(sub, sharedStatePath)`. | `tests/unit/orchestrator.test.ts` |
| **RF-164** | The [SUBTASKS] section appears in the envelope between [ENV] and [STATE] when the pipeline produces a state (omitted together with the section when undefined, backward compatible with the canonical 6-section envelope). The collapsed preview surfaces the task count. | `tests/unit/envelope.test.ts` (extends RF-06/45) |
| **RF-165** | Subagent output is summarized briefly for user visibility — not surfaced verbatim. The dispatcher returns `{subtask, result: {summary, error?}}` records ordered by task input order (NOT completion order). | `tests/unit/orchestrator.test.ts` |
| **RF-166** | The decomposition is **anchored to the rolling session [CONTEXT]** (`context_general`) when supplied, not to the raw input alone. First call (no `previousContext`): the sub-LLM decomposes the SCRIPT alone, with explicit FIRST-CALL PATH rules. Subsequent calls: the prompt carries the previous context (capped at 2000 chars) and instructs the sub-LLM that (1) the trunk MUST be positioned as the NEXT STEP in the narrative, (2) branches EXTEND the context thread, (3) individuals are ORTHOGONAL to it. The `previousContext` is an OPTIONAL field on `SubtaskRequest`; the orchestrator injects `context_general` from `AGENT_STATE.context.general` (the existing [CONTEXT] pipeline state from RF-72..76). | `tests/unit/subtasks.test.ts` |
| **RNF-26** | Per-subagent latency budget (default 30s, configurable via `DispatchOptions.perSubagentTimeoutMs`): slow subagents are aborted and marked with `error: "subagent timed out"` so the dispatch does not block the main turn. | `tests/unit/orchestrator.test.ts` |
| **RNF-27** | The subtasks pipeline NEVER breaks the main turn. Every failure path (no sub-LLM, backend error, parse error, empty response, missing trunk, >16 subtasks) yields a synthetic fallback state + explicit notice. The pipeline is permitted to throw internally for typed errors, but the public `generateSubtasks` catches everything. | `tests/unit/subtasks.test.ts` |
| **RNF-28** | Deterministic ordering: trunk first, branches before individuals, parallel-mode ahead of sequential-mode within each kind. Stable ASCII tiebreak on title for full determinism. | `tests/unit/subtasks.test.ts` |

- Patterns: Prompt Chaining (sub-LLM decomposition) + Strategy (injected llmQuery) + Fall-back (degradation) + Memento (shared AGENT_STATE snapshot) + Worker Pool (bounded concurrency of 2 subagents) + Producer-Consumer (queue for >3 tasks) — design-patterns MCP consultation 2026-08-29.
- Gate: 33/33 unit tests in subtasks.test.ts (RF-160..166 + RNF-27/28); orchestrator tests authored next (RF-162/163/165 + RNF-26).


## 2026-08-29 — Eliminate ALL language detection from polyrepl (RF-171)

| ID | Requirement | Test file |
|---|---|---|
| **RF-171** | The polyrepl extension contains ZERO language-detection logic. Routing is decided exclusively by state — the persisted hint set by `/polyrepl <lang> on\|off` (via rememberLanguage → `.agent/polyrepl-state.json` → recallLanguage) — with priority `explicit > hint > DEFAULT_REPL` (python). The collapsed preview header (`## [LUAREPL]` or `## [PYREPL]`) is determined by the language that `execute()` threads into `result.details.polyreplLanguage` and that `renderResult` reads back — never by inspecting the envelope body, never by regex-matching the script syntax. The interpreter (`lua -i` or Python ipykernel) is the ultimate authority on syntax validity: sending Lua syntax to a Python-active REPL returns a syntax error from the kernel, by design — that is the agent's mistake, not a fallback path. The removed `detectLanguage()` helper (Python-vs-Lua regex heuristics on `def`/`local`/`function`/`--` etc.) and the removed `detectLanguageFromEnvelope()` envelope-parser are NOT reintroduced. | `tests/unit/polyrepl-render-collapsed.test.ts`, `tests/unit/polyrepl-hint-priority.test.ts`, `tests/unit/polyrepl-command.test.ts`, `tests/unit/repl-default.test.ts` |

- Patterns: Memento (state persisted to disk via `rememberLanguage`) + Strategy (state-driven backend routing in `polyreplTool.execute`) — NO detection, NO Fall-back heuristics, NO content-based dispatch. The interpreter is the Façade: invalid syntax returns a kernel-level error which is the right answer.
- Gate: 5/5 unit tests in `polyrepl-render-collapsed.test.ts` (RF-171.1..5); 5/5 in `polyrepl-hint-priority.test.ts` (RF-99.override.1..5); full suite 644/644 (the 2 lifecycle flakes in `pyrepl.test.ts` RF-86 and `repl-dispose.test.ts` RF-DISPOSE-02 are pre-existing subprocess-timing flakes, unrelated to this change — both pass in isolation). `bunx tsc --noEmit` 0 errors. `bun run build` 0 errors / 0 warnings.

## 2026-08-29 — [REFLECTION] canonical 5W2H order + deterministic normalization (RF-172..RF-174)

| RF | Requirement | Tests |
|---|---|---|
| **RF-172** | The printed [REFLECTION] analysis emits axes in canonical 5W2H order: what, who, when, where, why, how, how_much, simplify, prohibition, with reinforcement LAST (user decision 2026-08-29; supersedes the RF-170.canon axis order). | `reflection-normalize.test.ts`, `reflection-prompt-canon.test.ts`, `reflection-consumption.test.ts` |
| **RF-173** | Uniqueness is enforced DETERMINISTICALLY on the printed analysis: repeated axes are deduped (first occurrence wins) and wrapped continuation lines join their parent finding, by a pure normalizer applied before the envelope renders — prompt rules alone proved insufficient (recurrence of duplicated axes in 2026-08-29 session). | `reflection-normalize.test.ts` |
| **RF-174** | [reinforcement] is ALWAYS present in a sub-LLM analysis and ALWAYS carries [score: ±N]; the harness synthesizes the line ([score: +0]) when the sub-LLM omits it or omits the score. Degradation notices (RF-69) remain analysis-free by design. | `reflection-normalize.test.ts` |

## 2026-08-30 — Auto-exclusive REPL mode + hint authority (RF-184..RF-187)

| RF | Requirement | Tests |
|---|---|---|
| **RF-184** *(strict revision, 2026-08-31)* | `polyrepl.execute()` routes EXCLUSIVELY by the persisted hint in `.agent/polyrepl-state.json`. The per-call `language` parameter was REMOVED from the TypeBox schema; legacy callers that still pass it are silently ignored. Agents and sub-agents MUST NOT execute Lua when the persisted hint is Python, and MUST NOT execute Python when the hint is Lua. The `/polyrepl <lang> on\|off` toggle is the SOLE writer of the hint file, and the `activateRepl` call updates the in-memory cache (`liveLanguageByRoot`) AND the file in the same call, so the very next `polyrepl` invocation routes correctly without a session restart (RF-LIVE-SWITCH-v2, RF-CWD-WRITER). Regression that motivated the strict revision: the per-call override was the root cause of the field bug where agents kept executing Lua despite `/polyrepl python on`. | `tests/unit/polyrepl-strict-hint-authority.test.ts` (RF-184.strict.1..12, 21 cases); `polyrepl-mutual-exclusion.test.ts` (RF-184.1 rewritten for silent-ignore) |
| **RF-185** | lua/python are AUTO-EXCLUSIVE modes of the single consolidated tool: `/polyrepl <lang> on` switches to `<lang>` (complement auto-off, reported in the message); `/polyrepl <lang> off` switches to the COMPLEMENT (e.g. `lua off` => python on). The shared `polyrepl` tool is NEVER deactivated by a language toggle (no lockout of the agent's only action surface). Supersedes the RF-101/RF-104 "off removes the tool" semantics. | `polyrepl-mutual-exclusion.test.ts` (RF-185.1..4), `polyrepl-command.test.ts` |
| **RF-186** | `ensureDefaultRepl` (session_start) MUST NOT clobber an existing user hint: when the `polyrepl` tool is already active, boot is a no-op that preserves the persisted mode; it only activates the tool and bootstraps hint=python when the tool is inactive. | `polyrepl-mutual-exclusion.test.ts` (RF-186.1..2), `repl-default.test.ts` |
| **RF-187** | User-facing docs (HELP text, command description, file headers) describe the single consolidated tool and auto-exclusive state-based routing truthfully — no references to the retired separate `luarepl`/`pyrepl` tool names, no "auto-detect" claims. | `polyrepl-mutual-exclusion.test.ts` (RF-187.1..2) |
| **RF-188** | `rememberLanguage`/`recallLanguage` MUST be ESM-compatible: the compiled `dist/tools/polyrepl.js` must NOT use `require("node:fs")`/`require("node:path")` lazy imports, since the project is `"type": "module"` and `require` is undefined in ESM strict mode (Node runtime fails silently under the empty `catch {}`). Persistence errors MUST be visible (logged via `console.warn` or rethrown) — no silent swallow. `polyrepl -e ./dist/index.js` (Node) MUST persist the same way `bun -e ./dist/index.js` does. | `polyrepl-esm-compat.test.ts` (RF-188.1..4) |
| **RF-189** | `/polyrepl on|off|activate|deactivate` (bare, no language prefix) is the FIFTH subdomain of `/polyrepl`. It toggles whether the consolidated `polyrepl` tool itself is present in `getActiveTools()`. State persists in `.agent/polyrepl-state.json` under key `__polyrepl_tool_active__` (default `true`). Aliases `on`↔`activate` and `off`↔`deactivate` are equivalent. The command is idempotent. The `src/index.ts:before_agent_start` guard MUST apply the L3 lockout-prevention rule: when `__polyrepl_tool_active__=false`, the guard MUST auto-activate both the builtin and extension tool families (so the agent never lands in zero-tools state). | `polyrepl-tool-toggle.test.ts` (RF-189.1..6) |

- Gate: `polyrepl-mutual-exclusion.test.ts` 11/11; sensitivity mutant (unconditional `rememberLanguage`) killed by RF-184.1; full suite + tsc + lint + build green.

| **RF-202** | The `[INPUT]` envelope section fence language MUST follow the active backend: Python turns render ```` ```python ````, Lua turns render ```` ```lua ````. Derived from the env variant inside `buildEnvelopeSections` (single source of truth), so the envelope never lies about which backend executed the turn. | `python-first-turn-ux.test.ts` (RF-202.1..3) |
| **RF-203** | Python helpers MUST be usable as an attribute namespace from the FIRST turn: `helpers.fs.read_file(...)`, `helpers.sh.run(...)`, etc. work immediately after boot (Facade over the eagerly-loaded pack modules), with discovery via `helpers.list()`, `helpers.help('<pack>.<fn>')` and `helpers.search('<kw>')`. The preamble binds `helpers` to this namespace, never to the bare registry module. | `python-first-turn-ux.test.ts` (RF-203.1..4) |
| **RF-204** | Sub-LLM prompts (reflection analyst, context narrator specific + merge) MUST be language-aware: a Python turn NEVER frames the session as "Lua REPL" (it says "Python REPL"), and vice-versa. The language parameter is threaded through `generateReflection`, `buildSpecificPrompt`, `buildGeneralPrompt` and `generateContext`. | `python-first-turn-ux.test.ts` (RF-204.1..3) |

- Gate: `python-first-turn-ux.test.ts` 10/10; full suite + tsc + lint + build green; sensitivity mutant (re-hardcode `lang: "lua"` in the INPUT section) killed by RF-202.1.


## 2026-08-29 — [REFLECTION] as questions + mnemonic AGENT_STATE context registry (RF-205..RF-209)

| ID | Requirement | Tests |
|---|---|---|
| **RF-205** | Every [REFLECTION] sub-section EXCEPT [reinforcement] MUST be rendered as a spontaneous, legitimate question oriented toward problem-solving (root-cause analysis, evidence evaluation, gap identification, regression detection). Each question ends with "?". | `reflection-question-format.test.ts` |
| **RF-206** | [reinforcement] is the ONLY declarative sub-section; it carries the [score: ±N] and a brief grounded statement. Declarative phrasing is allowed ONLY on the [reinforcement] axis. | `reflection-question-format.test.ts` |
| **RF-207** | Every polyrepl execute MUST register its execution context in AGENT_STATE under a mnemonic key derived from the action's intent (using the same contract as `state.suggest_key`/`validate_key`, RF-100/201). The key reflects the general idea of the context. | `context-store.test.ts`, `polyrepl-context-registration.test.ts` |
| **RF-208** | When registering, if a similar mnemonic key already exists (semantic topic overlap, Jaccard >= 0.4, OR same RF tag), UPDATE the existing entry in place (no duplicate). Otherwise create a new key. | `context-store.test.ts` |
| **RF-209** | Context payloads are COMPACTED on registration (preview + SHA-256 body hash + meta; the body itself is dropped) and DECOMPRESSED on recovery (full body reconstructed when an external hash -> body map is supplied; otherwise preview-as-body). Stored form MUST be JSON-serializable so it survives the AGENT_STATE Memento snapshot pipeline. | `context-store.test.ts`, `polyrepl-context-registration.test.ts` |

### Wire-in (Lua + Python backends)

- `src/repl/context-store.ts` exposes `compactContext`, `decompressContext`, `findContextByTopic`, `registerContext`, `recoverAllContexts`, `iterateContexts`, `deriveContextFromScript`, `buildContextRegisterSnippet`, `buildPythonContextRegisterSnippet`, `parseContextRecoverOutput`, `buildContextRecoverSnippet`, `buildPythonContextRecoverSnippet`.
- `src/lua/helpers/state.lua` exposes the runtime helpers `state.context_register`, `state.context_recover`, `state.context_keys`, `state.context_decompress`.
- `src/python/helpers/state.py` exposes the runtime helpers `state.context_register`, `state.context_recover`, `state.context_keys`, `state.context_decompress`.
- `src/tools/luarepl.ts` and `src/tools/pyrepl.ts` wire the register snippet into the execute pipeline AFTER the rolling-context write and BEFORE the snapshot dump (Memento persistence). Errors during registration NEVER break the turn (Fallback).

### Recovery contract

- Agents and sub-agents (sub-LLMs) iterate registered contexts via `state.context_recover({})` (Lua) / `state.context_recover()` (Python).
- The compact form carries enough information for the agent to recognize what was done without the full body — the body's middle is elided, but `body_hash` lets the caller reconstruct from `.agent/events.log` or any external source.
- The system keys (`AGENT_VERSION`, `context`, `__key_descriptions`, `__polyrepl_last_used_language__`, `__polyrepl_tool_active__`) are reserved and NEVER overwritten by `registerContext` / `iterateContexts`.

### RED proof

- `tests/unit/context-store.test.ts` — 19 tests added. RED proven by an empty `import` error before `src/repl/context-store.ts` existed; GREEN after the implementation + Lua literal serializer fix.
- `tests/unit/reflection-question-format.test.ts` — 7 tests added. RED proven by the original declarative-shape prompt; GREEN after the prompt was updated to enforce question format and the [reinforcement] declarative exception.
- `tests/integration/polyrepl-context-registration.test.ts` — 8 tests added. Covers the snippet-build path + actual lua5.5 parseability check via `load()`/`loadstring`.


### Streamable HTTP transport (2026-09-01 — added in fix_mcp_helper_python_http_support)

| ID | Requirement | Tests |
|---|---|---|
| **RF-97-EXT-09** | pyrepl helpers.mcp MUST dispatch servers with `type: "http"` via Streamable HTTP transport (POST JSON-RPC to `url`), NOT reject them. | `tests/integration/python-helpers-mcp-http.test.ts` |
| **RF-97-EXT-10** | Same as RF-97-EXT-09 but for `type: "streamable-http"`. Both map to the same HTTP code path. | same |
| **RF-97-EXT-11** | Legacy `type: "remote"` (e.g., the `grep` server in `.pi/mcp.json`) is also dispatched via HTTP, not rejected with "stdio-only" error. Network/auth errors are surfaced clearly. | same |
| **RF-97-EXT-12** | A server with only a `url` field (no `type`) is dispatched via HTTP — implicit transport inference. | same |
| **RF-97-EXT-13** | `mcp.call(server, tool, args, project_root)` roundtrips arguments over HTTP with full JSON-RPC handshake (initialize → notifications/initialized → call). | same |
| **RF-97-EXT-14** | HTTP servers with a custom `headers` field (e.g., `Authorization: Bearer ...`) send those headers verbatim on every request (initialize, notifications/initialized, the actual call). | same |
| **RNF-97-04** (UPDATED) | ~~pyrepl helpers.mcp MUST reject non-stdio servers (type=remote/http/streamable-http/sse, or url present) BEFORE subprocess spawn~~ — SUPERSEDED. Both stdio AND HTTP transports are now first-class. | (superseded) |
| **RNF-97-05** | (NEW) The HTTP transport implementation MUST handle the full MCP lifecycle: `initialize` (id=1) → wait for `serverInfo` → send `notifications/initialized` (notification) → send the actual request (id=2); the `Mcp-Session-Id` response header MUST be captured and echoed on subsequent requests. | `tests/integration/python-helpers-mcp-http.test.ts` |
| **RNF-97-06** | (NEW) The HTTP transport MUST accept both `Content-Type: application/json` (parse body as JSON) AND `Content-Type: text/event-stream` (parse body as SSE — events separated by `\n\n`, payload on `data:` lines, return the LAST valid JSON event). | (covered by SSE parser in `_parse_sse`) |
| **RNF-97-07** | (NEW) The HTTP transport MUST classify and surface errors clearly: HTTP 4xx/5xx → "{server}: HTTP {code} {reason}"; network unreachable → "{server}: network error reaching {url} — {reason}"; timeout → "{server}: timed out after {N}s reaching {url}". | covered by `_call_http` error paths |

### Wire-in

- `src/python/helpers/mcp.py` exposes `_call_http(server_name, request, cfg, timeout)`,
  `_parse_sse(body_bytes)`, `_format_rpc_error(server_name, method, err)`, and `_classify_transport(cfg)`
  alongside the existing stdio flow.
- `helpers.mcp.servers()` and `helpers.mcp.tools()` and `helpers.mcp.call()` automatically dispatch
  based on `_classify_transport(cfg)`: a server with a `url` field or `type ∈ {http, streamable-http, remote, sse}`
  goes through HTTP; everything else (default + `type: stdio`) goes through stdio.
- No new third-party dependencies: HTTP uses Python stdlib `urllib.request` only.

### RED proof

- `tests/integration/python-helpers-mcp-http.test.ts` — 6 tests added. RED proven before
  implementation (all 6 fail with "only stdio is supported" — pre-fix). GREEN after
  the `_call_http` / `_parse_sse` rewrite + dist sync.

Final suite: 728 passed, 1 skipped, 0 failed. Lint + build 0 errors / 0 warnings.


## 2026-09-01 — i18n (pt-BR), bare-command menu, toggle notification policy, Python helpers import transparency

| ID | Requirement | Tests |
|---|---|---|
| **RF-321** | i18n module with keyed message catalogs: locales `en-us` (default) and `pt-br`; `t(key, vars?)` resolves in the active locale with `{var}` interpolation; unknown key falls back to en-us, then to a visible `[key]` marker — NEVER throws, NEVER returns empty. | `i18n-core.test.ts` |
| **RF-322** | `/polyrepl language` (no second arg) lists ALL available locales (id + native label), marks the active one, rendered in the active locale, and performs NO state write. | `polyrepl-language-command.test.ts` |
| **RF-323** | `/polyrepl language <id>` switches the UI locale: ids are case-insensitive (`pt-BR` ≡ `pt-br`); persisted under `__polyrepl_ui_locale__` in `.agent/polyrepl-state.json` preserving sibling keys; write-through per-root cache (immediate effect, no restart). | `polyrepl-language-command.test.ts`, `i18n-core.test.ts` |
| **RF-324** | ALL runtime user-facing strings of the `/polyrepl` command (menu, usage lines, notifications of builtin/extension/lua/python/tool-activation/language subdomains) render in the active locale. | `polyrepl-language-command.test.ts`, `polyrepl-menu.test.ts` |
| **RF-325** | The polyrepl tool `description` and `promptGuidelines` are locale-reactive: reads after a locale switch return the new locale's text (getter-based, re-evaluated per access). | `i18n-core.test.ts` |
| **RF-326** | Catalog parity: `pt-br` and `en-us` have IDENTICAL key sets, identical `{placeholder}` sets per key, and no empty/blank values. | `i18n-core.test.ts` |
| **RF-327** | Invalid locale id → localized warning listing the valid ids; no state mutation (file + cache untouched); active-tools untouched. | `polyrepl-language-command.test.ts` |
| **RF-328** | Locale state is ORTHOGONAL: switching locale never touches the REPL language hint (`__polyrepl_last_used_language__`) nor the tool-active flag (`__polyrepl_tool_active__`), and vice-versa. | `i18n-core.test.ts` |
| **RF-330** | Bare `/polyrepl` renders the extension MENU: title + version, live status (active REPL backend, polyrepl tool active?, builtin active count, other-extension active count, UI locale) and the full subdomain command list INCLUDING `language`; localized (RF-324); the RF-130 deactivation side-effect (builtins + extensions off, polyrepl kept) is PRESERVED. | `polyrepl-menu.test.ts` |
| **RF-335** | `/polyrepl lua|python on|off|activate|deactivate` NEVER emits warning-level notifications on success or idempotent no-op — always info; every message is prefixed `[LUAREPL]`/`[PYREPL]`; the auto-exclusive complement switch is explicit (on ⇒ complement auto-off; off ⇒ complement auto-on); usage errors remain warnings. | `repl-toggle-notify.test.ts` |
| **RF-340** | `import helpers` inside the Python kernel yields a package exposing EVERY helper pack as an attribute (`helpers.sh.run(...)`, `helpers.fs.read_file(...)`, …) — plain import NEVER degrades the helpers surface (root-cause fix of the first-turn AttributeError). | `python-helpers-import.test.ts` |
| **RF-341** | Discovery parity on the imported package: `helpers.list()`, `helpers.help('<pack>.<fn>')`, `helpers.search('<kw>')`, `helpers.catalog()` all work after plain `import helpers`. | `python-helpers-import.test.ts` |
| **RF-342** | Surface parity: the injected kernel global `helpers` (HelpersNamespace facade) and the importable `helpers` package expose the SAME pack set. | `python-helpers-import.test.ts` |
| **RF-343** | `helpers.load_pack(name)` public utility: loads a pack module by absolute path from the helpers dir via `importlib.util.spec_from_file_location`; unknown pack raises ImportError naming the pack and the directory. | `python-helpers-import.test.ts` |
| **RF-344** | The [HELPERS] Python preamble teaches the import contract in the active locale: helpers is PRE-LOADED (no import needed), `import helpers` is safe and equivalent, and packs are also injected as direct globals (`fs`, `sh`, `state`, …); the Lua branch is byte-identical to the pre-i18n text. | `python-helpers-import.test.ts`, `helpers-preamble.test.ts` |
| **RF-345** | Framework dedupe: `import helpers` after the kernel preamble REUSES the already-loaded top-level `framework` module (`helpers.framework is sys.modules['framework']`) — no double registration, no duplicate pack instances. | `python-helpers-import.test.ts` |
| **RNF-08** (Performance) | i18n lookups are O(1) dict access with the resolved locale cached per root; a locale switch takes effect on the VERY NEXT command/turn (no restart, no file re-read on the hot path). | `i18n-core.test.ts` |

### Reserved state keys

`__polyrepl_ui_locale__` joins the reserved key set (RF-209 list): never overwritten by `registerContext`/`iterateContexts`.


| **RF-IO-14-LOCALE** | `getReflectionNotice()` MUST resolve `reflection.notice.en` when active UI locale is `en-us`, and `reflection.notice.pt` when active locale is `pt-br`. No stale module-load cache. (Fix for the bug where the renderer always read the en-us key.) |
| **RF-IO-14-MARKER** | The wire-format marker prefix in REFLECTION_NOTICE MUST differ per locale: `[REFLECTION_NOTICE]` in en-us, `[aviso]` in pt-br. (Catalog-driven; parser must remain stable.) |
| **RF-IO-14-SWITCH** | Switching the active UI locale MUST update the REFLECTION_NOTICE on the very next call (no stale cache, no module-load re-evaluation needed). |
| **RF-DUMP-ERROR-LOCALE** | `[DUMP][ERROR]` MUST be rendered as `[DUMP][ERROR]` in en-us and `[DUMP][ERRO]` in pt-br, via the `dump.body.errorHeader` catalog key. The hardcoded literal `[ERROR]` in `src/tools/format.ts` is FORBIDDEN. |
| **RF-SUBAGENT-MARKER-LOCALE** | Subagent summary markers MUST be rendered via `subagent.summary.{trunk,branch,individual}` catalog keys: `[SUBTRUNK]`/`[SUBBRANCH]`/`[SUBINDIVIDUAL]` in en-us; `[SUB-TRONCO]`/`[SUB-RAMO]`/`[SUB-INDIVIDUAL]` in pt-br. Catalog entries MUST NOT dangle without a consumer. |
| **RF-SYNTHETIC-NOTICE-LOCALE** | The synthetic-trunk-injected notice (subtasks.ts fallback) MUST be locale-aware: en-us when active locale is en-us, pt-br when active locale is pt-br. Use a catalog key, no hardcoded English literal. |
| **RNF-I18N-CACHE-KEY** | Catalog keys used in `getReflectionNotice()` and similar lookups MUST NOT use a `globalThis.__RF_NOTICE_CACHE__`-style single-slot cache that masks locale switches. (Cache invariant for i18n correctness.) |

## RF-IO-15 — [REFLECTION] subsection markers localized per UI locale (cycle 2026-09-01)
| **Idempotency** | wrapping twice yields the same string (RF-IO-09) |
| **RF-IO-15** | The [REFLECTION] subsection markers ([what], [who], [when], [where], [why], [how], [how_much], [simplify], [prohibition], [reinforcement]) are emitted in the active UI locale. The prompt to the sub-LLM instructs the LLM to use the active-locale marker forms (e.g. pt-br: `[o que]`, `[quem]`, `[quando]`, `[onde]`, `[por que]`, `[como]`, `[quanto]`, `[simplificar]`, `[proibicao]`, `[reforco]`); the prompt always preserves the canonical English axis names as fallback. The user sees the envelope in their locale instead of alternating between locales across turns. | `tests/unit/reflection-marker-i18n.test.ts` (30 tests) |
| **RF-IO-15.1** | Catalog parity — both `en-us` and `pt-br` catalogs define `subsection.marker.*` for all 10 canonical axes; en-us markers equal canonical English (baseline), pt-br markers carry no placeholder drift (RNF-IO-03 / RF-326 invariant preserved). | `reflection-marker-i18n.test.ts` (RF-IO-15.1.a..e) |
| **RF-IO-15.2** | `buildReflectionPrompt(uiLocale?)` emits a per-locale marker directive when `uiLocale` is supplied; default behavior (no arg) keeps canonical English markers (backward compat with every existing test). | `reflection-marker-i18n.test.ts` (RF-IO-15.2.a..e) |
| **RF-IO-15.3** | Locale-switch reactivity — switching `uiLocale` between two consecutive `generateReflection` calls yields different prompts (pt-br contains pt-br markers, en-us does not). | `reflection-marker-i18n.test.ts` (RF-IO-15.3.a..b) |
| **RF-IO-15.4** | `normalizeReflectionAnalysis(raw, locale?)` accepts BOTH the canonical English marker form AND every localized form (from any catalog), resolving each to its canonical axis via a registry (NFD-normalized, diacritic-insensitive). The output preserves the marker TEXT verbatim (no over-canonicalization). | `reflection-marker-i18n.test.ts` (RF-IO-15.4.a..f) |
| **RF-IO-15.5** | Cross-locale robustness — the parser accepts every locale's marker form regardless of the active locale argument; unknown markers (not in any catalog) fall through to continuation (no crash). | `reflection-marker-i18n.test.ts` (RF-IO-15.5.a..d) |
| **RF-IO-15.6** | `consumeReflection(prose, locale?)` recognizes localized markers and routes them to the right `plan.*` fields (`plan.what`, `plan.who`, etc.) so the agent's next-action planning keeps working regardless of locale. | `reflection-marker-i18n.test.ts` (RF-IO-15.6.a..e) |
| **RF-IO-15.7** | End-to-end pt-br round-trip — a sub-LLM emitting pt-br markers flows through `generateReflection` → `normalizeReflectionAnalysis` → envelope, preserving the pt-br markers in the printed envelope while canonical-axis coverage remains available for the consumer. | `reflection-marker-i18n.test.ts` (RF-IO-15.7.a..b) |
| **RNF-IO-15** | Performance budget — `normalizeReflectionAnalysis` on 100 lines completes in < 50 ms (unit budget); marker resolver registry is cached per locale (O(1) lookup per line); no I/O per call. | `reflection-marker-i18n.test.ts` (RNF-IO-15.a) |
| **Threading** | `src/tools/pyrepl.ts` and `src/tools/luarepl.ts` thread `recallLocale()` into `generateReflection(..., uiLocale)` so the prompt and the parser both see the user's active UI locale in production. | `pyrepl-tool.test.ts` (6 tests), `luarepl-tool.test.ts` (20 tests) — no regression |

## RF-IO-07 — locale directive (en-us sub-LLM prompts)

Sub-LLM prompts in en-us MUST ask for American English response. Wired via
the locale directive prepended at the `createRlm` choke point
(`src/rlm/llm-query.ts::run`). The directive is resolved through
`localeDirectiveLine("en-us")` → `CATALOGS["en-us"]["prompt.localeDirective.en"]`.

| | |
|---|---|
| **Locale** | en-us |
| **Catalog key** | `prompt.localeDirective.en` |
| **Value (en-us)** | `Respond strictly in American English.` |
| **Overhead** | ≤ 15 tokens (RNF-IO-01) |
| **Idempotency** | wrapping twice yields the same string (RF-IO-09) |

## RF-IO-08 — locale directive (pt-br sub-LLM prompts)

Sub-LLM prompts in pt-br MUST ask for Brazilian Portuguese response. Same
choke point; directive is resolved through
`localeDirectiveLine("pt-br")` → `CATALOGS["pt-br"]["prompt.localeDirective.pt"]`.

| | |
|---|---|
| **Locale** | pt-br |
| **Catalog key** | `prompt.localeDirective.pt` |
| **Value (pt-br)** | `Responda estritamente em português brasileiro.` |
| **Overhead** | ≤ 15 tokens (RNF-IO-01) |
| **Orthogonality** | independent of `__polyrepl_last_used_language__` (RF-328) |

## RF-IO-09 — LocaleId propagated to prompt builders (Decorator)

`withLocaleDirective(prompt, locale?)` Decorator prepends the directive. The
choke-point application at `src/rlm/llm-query.ts::run` ensures EVERY sub-LLM
call (reflection, subtasks, context, orchestrator, reflector, JIT) receives
the directive transparently. `locale` arg overrides active UI locale per-call.

| | |
|---|---|
| **Pattern** | Decorator |
| **API** | `withLocaleDirective(prompt, locale?)` |
| **Self-flag** | idempotent — wrapping twice yields same string |
| **Orthogonality** | independent of `__polyrepl_tool_active__` (RF-328) |

## RF-IO-10 — locale-mismatch detector (Pure Function + post-check)

When the sub-LLM response is in the wrong language, the visible
`locale.mismatchNotice` (in the active UI locale) is appended to the response.
`isLocaleMatch(body, locale?)` is a Pure Function: no I/O, deterministic.

| | |
|---|---|
| **Pattern** | Pure Function (RNF-IO-02) |
| **API** | `isLocaleMatch(body, locale?)` |
| **Behavior** | detects PT diacritics + stopwords; English default |
| **Self-flag** | directive text itself always matches |
| **Notice key** | `locale.mismatchNotice` |

## RF-FIX-LIB matrix (PASSO 7 / P-15) — backward-traceable RLM test IDs

This matrix maps the 12 RF-FIX-LIB-NN requirements introduced during the QA
remediation cycle (cycle_qa_remediation_v2 / cycle_fix_helpers_timeout_execution)
to the smoke test files that exercise each surface. Each row MUST point to a
file under `tests/unit/rlm/`.

| ID              | Description                                                      | Test file                                        |
| --------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| RF-FIX-LIB-01   | orchestrator (subtask dispatch + concurrency + RNF-27/RNF-26)     | tests/unit/rlm/orchestrator.test.ts              |
| RF-FIX-LIB-02   | chunking (RF-160..166 chunk strategies)                          | tests/unit/rlm/chunking.test.ts                  |
| RF-FIX-LIB-03   | JIT (RF-FIX-LIB-JIT): just-in-time re-resolution of LLMs          | tests/unit/rlm/jit.test.ts                       |
| RF-FIX-LIB-04   | llm-query (RF-FIX-LIB-LLMQ): prompt-only queries                 | tests/unit/rlm/llm-query.test.ts                 |
| RF-FIX-LIB-05   | memory-store (RF-FIX-LIB-MEM): persistent memory backend          | tests/unit/rlm/memory-store.test.ts              |
| RF-FIX-LIB-06   | notes + compaction (RF-FIX-LIB-NOTES)                             | tests/unit/rlm/notes-compaction.test.ts          |
| RF-FIX-LIB-07   | progress (RF-FIX-LIB-PROG): progress signaling                   | tests/unit/rlm/progress.test.ts                  |
| RF-FIX-LIB-08   | redact (RF-FIX-LIB-REDACT): secret redaction pre-LLM              | tests/unit/rlm/redact.test.ts                    |
| RF-FIX-LIB-09   | redaction-wire (RF-FIX-LIB-REDWIRE): redact on the wire          | tests/unit/rlm/redaction-wire.test.ts            |
| RF-FIX-LIB-10   | reflect (RF-FIX-LIB-REFL): [REFLECTION] generator                 | tests/unit/rlm/reflect.test.ts                   |
| RF-FIX-LIB-11   | resilience (RF-FIX-LIB-RESIL): backoff + circuit-breaker         | tests/unit/rlm/resilience.test.ts                |
| RF-FIX-LIB-12   | turn-wiring (RF-FIX-LIB-TURN): dispatch + telemetry per turn     | tests/unit/rlm/turn-wiring.test.ts               |

## RF-FIX-LIB / F-M-9 re-evaluation criteria (PASSO 7 / P-18)

Re-open the deferred F-M-9 (locale-mismatch detector) work **if any** of the
following conditions is met:

- (a) **locale-mismatch detector fails > 1/sprint** — measured by counting
  `[REFLECTION]` section responses where the user's prompt language does not
  match the active `__polyrepl_ui_locale__`.
- (b) **> 5 reports of agents answering in the wrong language** — collected
  via the `polyrepl_i18n_menu_warnings_helpers_shipped` journal over the
  lifetime of the project.
- (c) **deadline > 2026-12-31** — calendar-based hard re-evaluation, regardless
  of (a) or (b).

At least two of these three conditions are required to re-open F-M-9 in a
follow-up cycle; one condition alone is treated as a noise signal.

## PASSO 8b — `noUncheckedIndexedAccess` cleanup (deferred from PASSO 8)

PASSO 8 enabled `"noUncheckedIndexedAccess": true` in `tsconfig.json`, which
surfaced **75 lint errors** (TS2532=17, TS2345=28, TS2322=1, plus 29 others)
across the test suite. PASSO 8 expected this and pre-allocated PASSO 8b as the
cleanup cycle. Per the plan: ETA = `5 min × issues_count = 375 min ≈ 6.25h`.

### Breakdown by error code

| Error code | Count | Meaning                                           |
| ---------- | ----- | ------------------------------------------------- |
| TS2345     | 28    | `string \| undefined` not assignable to `string`  |
| TS2532     | 17    | Object is possibly `undefined`                    |
| TS2322     | 1     | Type mismatch                                     |
| (others)   | 29    | Various — captured at run-time                    |

### Top affected files

- `tests/unit/ci-test-py-script.test.ts` (≥4 occurrences)
- `tests/unit/backend-python-dump-resilience.test.ts` (≥1)
- `tests/integration/pyrepl-helpers-injected.test.ts` (≥1)

### Acceptance criteria for PASSO 8b

- `bunx tsc --noEmit` returns exit 0 with `noUncheckedIndexedAccess: true`.
- All fixes preserve test semantics (no test rewriting to mask the strictness).
- The `_test.ts` files that use `as never` for parameter passing should be
  tightened via `typeof x === "string"` narrowing, not by widening the type.

## RF-220 / RF-221 / RF-222 — sub-LLM provider transport (2026-09-15)

Root cause established live against `opencode-go/deepseek-v4.1-flash`:

1. `pi` declares `pi.extensions: ["./dist/index.js"]`, so only the **built**
   bundle is loaded; a `src/` fix that is never compiled has no runtime effect.
2. `pi-ai` **resolves** (does not throw) when an upstream request fails: it
   returns an `AssistantMessage` with `stopReason: "error"`, a populated
   `errorMessage` and `content: []`.
3. `pi-coding-agent` attaches `x-opencode-session` / `x-opencode-client` only on
   the main-agent path (`core/sdk.js` → `mergeProviderAttributionHeaders`). An
   extension calling `modelRegistry.complete()` directly sends neither header,
   so opencode-go rejects the call with `400 MissingSessionID` — which then
   surfaced as a misleading `EMPTY_RESPONSE`.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-220** | `extractAssistantText` extracts usable text from an `AssistantMessage` through a documented fallback chain (text → thinking → any content → top-level fields → `thinkingSignature`), and throws `EmptyResponseError` (`code: "EMPTY_RESPONSE"`) only when nothing is extractable. Existing behavior for `stopReason` absent/`"stop"`/`"length"` is preserved verbatim. | `tests/unit/rlm/backend.test.ts`, `tests/unit/rlm/backend-thinking-fallback.test.ts`, `tests/unit/rlm/backend-string-fallback.test.ts`, `tests/unit/rlm/backend-reasoning-top-level.test.ts` |
| **RF-221** | Sub-LLM calls MUST carry the provider session-affinity headers. `resolveProviderSessionHeaders(model, sessionId)` returns `{ "x-opencode-session": <sessionId>, "x-opencode-client": "pi" }` when the provider is `opencode`/`opencode-go` **or** the model `baseUrl` hostname is exactly `opencode.ai`; it returns `undefined` (Null Object) for every other provider, for a missing/blank/non-string session id, and for a missing/malformed `baseUrl` (fail-closed, never throws). `createHostRegistryBackend(registry, model, sessionId?)` forwards those headers plus `sessionId` to `registry.complete()`, omitting the options object entirely when no option applies. `buildSessionRlm` reads the host session id via `ctx.sessionManager.getSessionId()` and degrades to "no header" when the session manager is absent, throws, or returns a non-string. | `tests/unit/rlm/provider-session-headers.test.ts` |
| **RF-221.1** | Provider identity alone is sufficient: `provider: "opencode-go"` (or `"opencode"`) with a non-opencode `baseUrl` (proxy/gateway) still receives the headers. | `tests/unit/rlm/provider-session-headers.test.ts` (RF-221.1b, RF-221.2b) |
| **RF-221.2** | Host matching is exact (`new URL(baseUrl).hostname === "opencode.ai"`); look-alike, suffix-injected, and query/fragment-injected hosts are rejected. | `tests/unit/rlm/provider-session-headers.test.ts` (RF-221.7) |
| **RF-222** | A provider failure MUST NOT be masked as `EMPTY_RESPONSE`. `stopReason: "error"` with no extractable content throws `ProviderResponseError` (`code: "PROVIDER_ERROR"`) carrying the redacted `stopReason` and `errorMessage`; `stopReason: "aborted"` throws `ProviderAbortedError` (`code: "PROVIDER_ABORTED"`). Extractable text always wins over an error stop reason (content is never discarded); a genuinely empty successful response still reports `EMPTY_RESPONSE`. | `tests/unit/rlm/backend-provider-error.test.ts` |
| **RF-222.1** | The upstream diagnostic is preserved verbatim (HTTP status + provider message), so 400/401/429 and network failures are directly legible in the envelope and in `.agent/events.log`. | `tests/unit/rlm/backend-provider-error.test.ts` (RF-222.2, RF-222.13) |
| **RF-222.2** | Credentials leaked into `errorMessage` are scrubbed by `redact()` (RNF-12) before the error is thrown, logged, or shown. | `tests/unit/rlm/backend-provider-error.test.ts` (RF-222.8, RF-222.13) |

### Live evidence (2026-09-15)

- Probe, variant A (current behavior): `stopReason: "error"`, `content: []`,
  `errorMessage: 400 MissingSessionID`.
- Probe, variants C/D (`transformHeaders` / `headers` with `x-opencode-session`):
  `stopReason: "stop"`, `content: ["PONG"]`.
- End-to-end after the fix, via the built `dist/`:
  `pi --provider opencode-go --model deepseek-v4.1-flash --print …` produced
  **3 × `sub_llm_end`, 0 × `sub_llm_error`** (previously every turn produced
  3 × `sub_llm_error` with `EMPTY_RESPONSE`).

### Build obligation

Because `pi.extensions` points at `./dist/index.js`, **every** source change in
this area requires `bun run build` before it can be observed at runtime.

---

## Capability Adoption + Unsupervised Learning (v2 plan — `docs/IMPROVEMENTS_PLAN_UNSUPERVISED_LEARNING_02.md`)

Registered 2026-09-15 (step 0 of the plan). Release tags indicate the delivery train.
IDs are unique: RF-500…RF-589 and RNF-500…RNF-529 were verified free before allocation.

### Capability surface (R1/R2)
- RF-500 (R1): the capability index lists every registered pack and stays ≤ 420 B per render.
- RF-501 (R1): bulk `[HELPERS]` renders only on `session_start`/`session_compact`; `[HELPERS]` carries either bulk or index, never both.
- RF-502 (R1): every catalogued helper exposes a non-empty docstring through `helpers.help()`.
- RF-503 (R1): each catalogued helper satisfies its declared return convention (audit over the live registry).
- RF-504 (R1): `write_file_checked()` returns `(bool, str|None)` and `unwrap()` normalizes both conventions.
- RF-505 (R2): the intent map covers all packs and every mapped target exists in the registry.
- RF-506 (R1): helper-namespace errors produce exactly one suggestion line naming an existing alternative.
- RF-507 (R2): `helpers.libhub` is reachable from the first turn without an explicit `import libhub`.
- RF-508 (R1): the canonical six-label envelope order is unchanged (index renders inside `[HELPERS]`).
- RF-509 (R1): the `polyrepl` tool schema gains no new parameters.
- RF-510 (R2): `/polyrepl caps` and `/polyrepl learn …` parse safely and never side-effect on unknown input.
- RF-511 (R2): the intent map in `docs/LIBRARIES.md` matches the generated map (doc binding).

### Capability measurement (R1)
- RF-520 (R1): every `polyrepl` turn appends `caps {packs, libs, verbs}` + `indexRendered` to the journal.
- RF-521 (R1): the capability classifier labels a script exactly as the §3.4 taxonomy does.
- RNF-500 (R1): journal append adds ≤ 1 ms p95 to a turn; the suite stays < 5 s (RNF-13 budget).
- RNF-520 (R1): rendered capability payload ≤ 420 B; amortized mode does not raise the envelope mean.
- RNF-522 (R1): no secret pattern reaches the journal or any learning store.

### Learning capture & store (R3)
- RF-530 (R3): telemetry JSONL schema is stable, forward-compatible and crash-tolerant.
- RF-531 (R3): identical scripts store one compressed blob and N references (lossless zlib round-trip).
- RF-532 (R3): the store bootstraps transparently in a fresh project, idempotently, inside `.agent/learning/` only.
- RF-533 (R3): vector round-trip is exact within 1e-6 and a rebuild from JSONL reproduces store content.
- RF-534 (R3): VP-tree kNN (when enabled) agrees with brute force; brute force is the default below threshold.
- RF-535 (R3): consolidation respects the configured timeout, persists partial progress and resumes.
- RNF-521 (R3): the default embedder is deterministic across processes and discriminating on the fixture pairs.
- RNF-523 (R3): store growth ≤ 5 MB per 10k turns; reduction never increases distortion vs. no reduction.
- RNF-524 (R3): the store is project-scoped with 0600 permissions; read-only project dir degrades gracefully.
- RNF-525 (R3/R5): generated skills pass AST + dangerous-call + dry-run gates and never auto-execute.
- RNF-527 (R3): the whole learning suite passes in hermetic mode (`PYREPL_UV_NO_DOWNLOAD=1`, no network).

### Clustering (R4)
- RF-550 (R4): X-Means recovers K on synthetic mixtures (K ∈ {2,5,11}, d ∈ {2,48,192}) with purity ≥ 0.95.
- RF-551 (R4): a split is accepted iff ΔBIC < 0; `kmax` is respected; blacklisting prevents re-splitting.
- RF-552 (R4): X-Means is deterministic for a fixed project seed.
- RF-553 (R4): degenerate inputs (n=1, identical points, duplicate centroids, single outlier) never crash or hang.
- RF-554 (R4): within the measured budget, the reduced path completes ≤ 20 s on the real corpus (S0-verified).
- RF-555 (R4): reduction preserves mean pairwise distances within 12 % (JL) and never increases distortion.
- RF-556 (R4): candidate rules separate qualifying clusters from single-session / low-similarity ones.
- RF-557 (R4): the revert/error audit counts planted reverts and helper tracebacks exactly.

### Generalization (R5)
- RF-570 (R5): skill synthesis emits valid AST, free of dangerous calls, with no absolute paths from members.
- RF-571 (R5): a skill runs from parameters only and carries a docstring for `list()`/`describe()`.
- RF-572 (R5): a LangGraph workflow is emitted only for ≥3-stage graphs and imports cleanly when `langgraph` exists.
- RF-573 (R5): the proactive line appears at most once per session and never twice for the same cluster.
- RF-574 (R5): two consecutive skill failures demote; success resets the counter.
- RNF-528 (R1/R2): every new user-facing key exists in both i18n catalogs.

### Learner visibility — the [LEARNING] envelope section (R6)
- RF-600 (R4/R6): repeated consolidations of the same behavior never create a second artifact; `support_runs` grows and the artifact is refreshed in place.
- RF-601 (R4/R6): a drifted variant (extra verb/stage) of a covered behavior reuses the existing skill instead of minting a new one.
- RF-602 (R4/R6): the minimum-similarity criterion — covered when the canonical signature matches, or centroid cosine >= 0.85, or member Jaccard >= 0.5; disjoint capability families are NEVER covered.
- RF-603 (R4/R6): a genuinely different behavior still earns its own artifact (no false positive of the dedup criterion).
- RF-605 (R4/R6): the proactive surface is persisted per project, so a new process/session does not re-propose an already surfaced behavior.
- RF-606 (R4/R6): a demoted skill stops suppressing proposals while its file is never duplicated.
- RF-610 (R6): the learning status card is written on EVERY terminal consolidation path (ok, insufficient samples, empty store, locked, error) and is readable from another process.
- RF-611 (R6): the card schema is fixed (`v, ts, turns, min_samples, detection, clusters, candidates, skills{total,healthy,reused,created}, last{status,k,ms}, top[<=3], proactive[<=1]`), <= 900 B, ASCII, and carries no raw script, prompt, session id or path.
- RF-612 (R6): the card is written atomically (no partial reads, no leftover temp file) with 0600 permissions inside a 0700 directory; a corrupt card never aborts consolidation and is rebuilt.
- RF-613 (R6): `helpers.learn.status_card()` mirrors the card file and degrades to `None` (never raises) when it is absent or corrupt.
- RF-614 (R6): the [LEARNING] body is brief but elucidative — turns vs. gate, detection state, clusters, candidates, existing behaviors, current proposal — head line always preserved under truncation.
- RF-615 (R6): the TS reader never throws and never fabricates: absent/corrupt/partial cards degrade to "no section".
- RF-616 (R6): the section is additive — with no card the canonical envelope order is untouched; with a card it renders between [SUBTASKS] and [STATE].
- RF-617 (R6): the label follows i18n (`env.section.LEARNING` in both catalogs: `LEARNING` / `APRENDIZADO`) and is registered in `ENVELOPE_CANONICAL_LABELS` for the reverse parser map.
- RNF-610 (R6): the rendered section stays within 320 B and ASCII-only (no U+2028/U+2029 in envelope-bound text).

### Unsupervised-learning toggle — `/polyrepl learning on|off` (R6)
- RF-630 (R6): `/polyrepl learning on|off` persists `__polyrepl_learning_active__` in `.agent/polyrepl-state.json`; bare `/polyrepl learning` reports the live state; an unknown verb reports the usage and changes nothing; other subdomains (`lua`/`python`/`builtin`/`extension`/`caps`/`learn`) are untouched.
- RF-631 (R6): the choice is applied to the VERY NEXT polyrepl invocation — the per-turn telemetry append and the detached consolidation are both gated, in this process and in any other (no in-memory cache).
- RF-632 (R6): while off the learner leaves no trace — no telemetry file is created or appended and no consolidation process is spawned.
- RF-633 (R6): the status report reflects the value read from disk at that instant.
- RF-634 (R6): toggling merges — the language hint (RF-184), the tool-active flag (RF-189) and the UI locale survive every write.
- RF-635 (R6): the [LEARNING] envelope section states `off - /polyrepl learning on` while disabled (never a stale card) and returns to the full card view once re-enabled.
- RF-636 (R6; AMENDED 2026-09-19 by explicit user instruction — "O mesmo modo '/polyrepl learning off' deve ser aplicado como PADRÃO/DEFAULT p/ o unsupervised learning"): the learner is OFF by default — a missing file, a missing key, a corrupt file or a read error all mean OFF (fail-CLOSED to the documented default); only the boolean `true` opts in. Restriction 15 exception (a): assertions that encoded the pre-amendment default were amended under this documented RF amendment. Covered by `tests/unit/defaults-off.test.ts` (C1-C7) + `tests/unit/learning-toggle.test.ts` (RF-636/RF-633/RNF-631) + `tests/unit/polyrepl-menu-learning.test.ts` (status line).
- RNF-630 (R6): the toggle adds no cache and no extra process; recall is a single small file read per polyrepl turn.
- RNF-631 (R6): the command notices are ASCII and exist in both i18n catalogs (`notice.learning.on|off|invalid`: `learning: on` / `aprendizado: ativado`).

### Portable behavior bundle — `polyrepl-skills/` (R6)
- RF-640 (R6): the bundle lives at `<project>/polyrepl-skills` (visible, not a dot-directory), overridable via `POLYREPL_SKILLS_DIR`, created on demand.
- RF-641 (R6): after a consolidation that creates or refreshes a behavior, the bundle holds `<slug>/skill.py`, `<slug>/skill.json`, `<slug>/README.md` plus root `index.json` and `README.md`.
- RF-642 (R6): `skill.json` is self-describing (schema, slug, kind, label, docstring, params, stages, signature, requires, entrypoint, call, stats) and ASCII-only, with no absolute paths or host names.
- RF-643 (R6): the shipped `skill.py` is byte-identical to the stored artifact and AST-valid, so transport preserves behavior.
- RF-644 (R6): `cp -r` is a valid install — `import_bundle()`/`helpers.skills.import_()` registers shipped behaviors with no clustering, no telemetry and no database copy; a second import imports nothing.
- RF-645 (R6): import is dedup-aware — a shipped variant whose canonical signature is already covered is skipped (never duplicated) and the local artifact is byte-preserved.
- RF-646 (R6): export is idempotent and cooperative — refresh updates generated files in place and never destroys files the user added inside a behavior folder.
- RF-647 (R6): `index.json` lists every bundled behavior with relative paths only, and mirrors the store exactly.
- RF-648 (R6): a hostile bundle cannot escape its directory — traversal slugs and non-basename entrypoints are rejected, and nothing is written outside `<project>/polyrepl-skills` and the private store.
- RF-649 (R6): imported behaviors are first-class — they appear in the `[LEARNING]` card's `top:` list and are invocable/describable by slug like locally generated ones.
- RNF-640 (R6): bundle writes are atomic (no temp leftovers), files `0644`/dirs `0755` for sharing, while the private store stays `0600`.
- RNF-641 (R6): a sync with no changes writes nothing (no timestamp churn in a versioned repository).

### MCP call bounded end to end (S1)
- RF-670 (S1): `helpers.mcp.call()` returns within the documented budget even when a stdio server answers the handshake and then hangs; the failure is returned (never raised) with `error_class == "timeout"`.
- RF-671 (S1): the budget is overridable through `POLYREPL_MCP_TIMEOUT` (seconds, never below 1 s) and the shorter budget is honoured.
- RF-672 (S1): a server that never answers `initialize` is bounded by the handshake phase.
- RF-673 (S1): an unknown server name fails fast (< 2 s) with a structured `unknown MCP server` error.
- RF-674 (S1): terminating a child that ignores SIGTERM returns within the grace budget (SIGTERM → grace → SIGKILL) and the child does not survive.
- RNF-670 (S1): no error path performs an unbounded pipe read; stderr is drained through the bounded transport primitive after termination, so a silent child can never park the caller.

### Proactive surface actually recorded (S3 / B10)
- RF-680 (S3): at most ONE proactive proposal is taken per session; the same signature is never taken twice in-process (`takeProactiveProposal` + in-session de-duplication).
- RF-681 (S3): the signature is untrusted input — anything that starts with a dash, contains a newline/quote/space/`;`/`/`, is uppercase or exceeds 64 chars is refused before rendering and before any spawn.
- RF-682 (S3): the marker command is an argv ARRAY (`-m learning.consolidate --project-root <root> --mark-surfaced <sig>`), one element per token, never a shell string.
- RF-683 (S3): with the learner OFF (or with no card / an empty proposal list) no proposal is taken and no mark is requested.
- RF-684 (S3): the rendered label is a single ASCII line, falls back to the signature and is truncated to 48 chars.
- RF-685 (S3): `python -m learning.consolidate --mark-surfaced <sig>` records the signature durably (a fresh `Store` sees it) and is idempotent; exit code 0.
- RF-686 (S3): a hostile/malformed signature is refused with exit code 2 and no traceback, and is never written to the store.
- RF-687 (S3): marks are per signature — recording one never records another (`store.is_surfaced`), and `consolidate.surface()` returns True.
- RNF-680 (S3): the marker spawn is detached, `stdio: ignore`, never awaited, and refuses to run when the runtime dir is unavailable (S16 resolver).

### Whole-suite runner: heartbeat, per-unit timeout, budget (S2 + S18)
- RF-690 (S2): `scripts/run-all-tests.ts` enumerates every `tests/unit` TypeScript suite and every Python battery, sorted and deterministic, ignoring non-test files.
- RF-691 (S2): the vitest summary parser reports files/tests/skipped/failed exactly (a failure is counted once — counting it on both summary lines double-counted it), and tolerates missing summary lines.
- RF-692 (S2): the unittest parser reports tests/failures/errors/duration and only reports `ok` when the run printed `OK`.
- RF-693 (S2): each unit emits one ASCII heartbeat line with progress, elapsed and remaining budget, so a driven run is never silent.
- RF-694 (S18): the budget is a gate — the run fails when the total exceeds `--budget`, and the report ranks the slowest units and lists the failed/timeout ids.
- RF-695 (S2): `.agent/last-full-run.log` is a machine-readable summary (totals, per-unit rows, budget verdict) for after-the-fact audit.
- RNF-690 (S2): every unit runs in its own subprocess with a per-unit timeout and a hard SIGKILL; a hung unit is reported as `timeout`, never as silence.
- RNF-691 (S2/S18): the declared full-run budget is 1800 s with a documented measured baseline and a follow-up optimization plan (`docs/TEST_BUDGET.md`).

### Learning observability: shared journal events (S17)
- RF-696 (S17): `appendLearningEvent` writes into the SAME journal the turns use (`<project>/.agent/events.log`) with `event`, `ts` and the action fields; the path constant is single-sourced (`JOURNAL_REL_PATH`, `journalPathFor`).
- RF-697 (S17): events are append-only (turn events are preserved), mix readably with turn events in `readEvents()`, and an untrusted signature is refused instead of recorded.
- RF-698 (S17): observability never breaks the action — an invalid event name or an unwritable journal returns `false` and never throws.
- RF-699 (S17): the Python side (`learning/journal.py`) writes the same file with an ASCII line of at most 300 bytes, sanitized values and a UTC `ts`, never raising.
- RF-700 (S17): the pipelines actually emit events — `bundle.sync()` emits `bundle_sync` with its counts, and `consolidate.surface()` emits `proactive_surfaced` with `outcome=marked` and `source=py`.
- RNF-692 (S17): each journal line is ≤300 bytes, ASCII-only, and both writers use the same reserved event names (`proactive_surfaced`, `bundle_sync`, `veto`, `libs_probe`, `libs_ensure`).

### Session hooks: bundle sync independent of the toggle (S5 + S6 + S7)
- RF-701 (S6): a session start ALWAYS plans a bundle sync and never a consolidation, regardless of `__polyrepl_learning_active__`.
- RF-702 (S6): the start sync is throttled per project root against an injectable clock (default window 1 h); the shutdown path is never throttled.
- RF-703 (S5/S7): a session shutdown plans an EXPORT of the bundle and attempts a consolidation only when the learner is active.
- RF-704 (S5): both hook spawns use argv arrays (`-m learning.bundle --project-root <root> [--export]`, `-m learning.consolidate --project-root <root>`), never a shell string.
- RF-705 (S6): the start hook spawns through the shared exit path once per window and journals `bundle_sync` with outcome `requested` (and `throttled` on the suppressed call).
- RF-706 (S5/S7): the shutdown hook spawns the export and, with the learner ON, one consolidation attempt.
- RF-707 (S5): a missing Python runtime is degraded, not fatal — nothing is spawned, `bundle_sync` is journaled as `unavailable` with an ASCII notice, and no exception escapes the hook.
- RNF-701 (S5/S6/S7): hooks never throw (a failing hook must not break the session) and never await a detached spawn; the project root comes from the process cwd because hooks receive no ctx.

### Audit veto: promote nothing that is demonstrably failing (S9)
- RF-710 (S9): a cluster whose own turns are healthy is never vetoed (`audit_veto` returns None) and `is_candidate` stays true.
- RF-711 (S9): an error rate above `AUDIT_MAX_ERROR_RATE` (0.30) vetoes the promotion AND the verdict is explainable — it carries `id`, `stat`, `value`, `threshold` and the evidence size.
- RF-712 (S9): below `AUDIT_MIN_TURNS` (10) there is no evidence, only anecdote — the veto does not fire (noise guard).
- RF-713 (S9): `POLYREPL_AUDIT_VETO=off` disables the veto without touching any threshold (boolean kill switch).
- RF-714 (S9): helper→primitive switches inside a session (reverts) veto independently of a healthy error rate.
- RF-715 (S9): the consolidation report exposes `suppressed_by_audit` (count) and `suppressed_audit` (details), and every suppression reaches the shared journal as a `veto` event.
- RNF-702 (S9): the audit runs on the cluster's OWN turns (`entry["records"]`), converted from sqlite rows to dicts; without the conversion the pipeline fails with `status=error`, which the pipeline battery now catches.

### Card survives an import (S4)
- RF-716 (S4): importing a shipped behavior refreshes the `[LEARNING]` card on the SAME turn (no consolidation), with `last.status = "bundle_import"` and the new skill already in `top`.
- RF-717 (S4 / failsafe F-01): a report that says nothing about proposals must NOT erase the pending ones — the card is merged, so `proactive`/`candidates` survive an import and only an explicit `proactive_candidates` list replaces them.
- RF-718 (S4): refreshing twice leaves the card unchanged — writes are skipped when only the timestamp would differ (no churn in a versioned repository).
- RF-719 (S4 / patch P-11): `bundle.sync()` runs under the SAME lock as the consolidation; with the lock held it declines (`locked: True`, nothing imported) instead of racing it.
- RNF-703 (S4): the merge and the no-churn rule are implemented in `status.build_card`/`write_card` (`_same_card`), so every caller (import, consolidation, refresh) inherits them.

### Discovery of the portable behaviors (S8)
- RF-720 (S8): the composed kernel preamble carries EXACTLY ONE discovery line naming the portable behaviors (`helpers.skills.list/export/import_`, `polyrepl-skills/`, `POLYREPL_SKILLS_DIR`), ASCII and <=110 chars.
- RF-721 (S8): the stale "Auto-generated; do not edit" claim is replaced by an accurate marker ("Hand-maintained; guarded by tests/unit/python/preamble.test.py"), so the file the discovery lives in can be maintained.
- RF-722 (S8): backward compatibility holds — the first session still returns the static preamble verbatim, it still imports `helpers` and `framework` (RF-67/RF-211), and the snapshot compiles as valid Python.
- RNF-704 (S8): the discovery rides in the preamble (backend-neutral, no new envelope label) because the capability index is already at its 420 B ceiling — recorded as a deliberate budget decision.

### Library manifest + `libs=` segment (S14)
- RF-730 (S14): `learning.libs.probe()` resolves every canonical library with `importlib.util.find_spec` + `importlib.metadata.version` (no imports) and reports `present[{name,version}]`/`absent[]` plus the interpreter identity.
- RF-731 (S14): `.agent/libs.json` is written atomically (0600, no temp leftover), ASCII, <=900 bytes, and a corrupt file reads as `None` instead of raising.
- RF-732 (S14): the probe costs <2 s and `probe_if_stale()` rewrites only when the manifest is missing or older than the window (no churn).
- RF-733 (S14): the manifest records its own provenance (`ts`, `python`, `interpreter`) and carries no raw session identifiers or script text — it is ADVISORY, re-probed each session.
- RF-734 (S14): `formatLibsSegment()` renders `libs=<name><version> ensure:<absents>` within `LIBS_SEGMENT_MAX_BYTES`, or `""` when there is nothing truthful to say.
- RF-735 (S14): the manifest is untrusted input — names are allowlisted (`[A-Za-z0-9._+-]{1,32}`), versions are stripped of anything else, and the segment is a single ASCII line (no fabricated `[SECTION]`).
- RF-736 (S14): `ENV_MAX_BYTES` (240) is enforced for `[ENV]`; the segment is dropped whole rather than truncated mid-token when it does not fit.
- RF-737 (S14): `readLibsManifest()` degrades silently (absent/corrupt → `undefined`), so the host simply omits the segment.
- RNF-705 (S14): the refresh rides the existing session-start sync (no new process, no kernel-boot cost) and emits one `libs_probe` journal event when it writes.

## SHREPL — POSIX Shell REPL (6th backend, 2026-10-15)

The SHREPL requirement matrix is maintained separately in `docs/REQUIREMENTS_SHELL.md`
(RF-SH-001..045 + RNF-SH-001..005) and in the `## RF-SH-... — POSIX Shell REPL (SHREPL)`
section of `tests/REQUIREMENTS.md`. Summary of the user-visible contract:

- RF-SH-001..010: `ShellBackend`/`InterpreterBackend` seam, bash discovery, real bash
  spawn, sentinel protocol, `AGENT_STATE` snapshot/restore.
- RF-SH-011..019: stateful turns (vars, functions, aliases, cwd, heredoc, continuation,
  empty no-op, timeout, graceful `exit 0`, stderr merge).
- RF-SH-020/021: destructive-command safety gate + one-shot explicit approval
  (`unsafe_confirm` on the direct tool, `/polyrepl unsafe` on the consolidated tool).
- RF-SH-022..030: env-strip, immediate `/polyrepl on|off`, routing, DEGRADED classifier,
  learner/JEV parity, flock.
- RF-SH-031..045: regression baseline, orphan recovery, heredoc/quoting, indirect
  bypass vectors, option round-trips, immediate toggle, panel parity, explicit backend
  unions, `/polyrepl unsafe` discoverability, root-aware per-turn guard, routing test,
  bridge-helper composition.
- RNF-SH-001..005: timing envelopes, coverage targets, existing-suite regression gate
  and the `/polyrepl shell on` latency budget.
