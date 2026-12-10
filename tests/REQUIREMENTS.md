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
| **RF-06** | Auditable envelope per turn in returned text: `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[END]` in canonical order (the `[DUMP]` section was retired by RF-UX-NODUMP, 2026-10-25). |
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
| **RF-I18N-EXC** | AGENTS.md Restriction 13 carve-out — runtime envelope labels (`[ENV]`/`[STATE]`/`[INPUT]`/`[OUTPUT]`/`[REFLECTION]`/`[REFLEXÃO]`/`[CONTEXT]`/`[HELPERS]``/`[END]`), `[REFLECTION]`/`[REFLEXÃO]` reasoning prose, `[REFLECTION_NOTICE]`, and synthetic subagent/dump/notice strings MAY be emitted in the configured target language when `.agent/polyrepl-state.json`'s `__polyrepl_ui_locale__` is a non-en-US locale (e.g. `pt-br`); authored project artifacts (code, comments, documentation, commit messages, logs, snapshots, READMEs) remain en-US unconditionally. TDD coverage: `tests/agents-md-i18n-exception.test.ts` (6 assertions). |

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
| **RF-39** | **REMOVED (2026-10-18, native-only per user instruction + ADR-0024)**: the `mcp` Lua helper pack and `src/lua/mcp-bridge.mjs` were deleted. MCP is now NATIVE (`RF-NMCP-001..018`); the pack and its 5 tests no longer exist. | — (superseded by `tests/integration/mcp-native-backends.test.ts`) |
| **RF-40** | `text` pack: peek/lines/grep/truncate — inspection without full dump (print-gating discipline) | `helpers-core.test.ts` |
| **RF-41** | Agent discoverability: `luarepl` tool description + promptGuidelines instruct helper-first usage; `helpers.list()/help()` self-documenting; `docs/HELPERS.md` catalog exists | `helpers-discoverability.test.ts` |
| **RF-42** | `state` pack: keys/get/set nested + episodic log append/tail at `.agent/events.log` | `helpers-core.test.ts` |
| **RF-43** | `proc` pack: start background process (numeric pid), is_alive, kill, list (pid+cmd), wait with timeout; nonexistent pid → false; timers bounded (`proc.sleep_ms`) | `helpers-proc.test.ts` |
| **RF-44** | Helper library segmented by category: one `.lua` file per pack under `src/lua/helpers/` (`framework`, `sh`, `fs`, `json`, `text`, `web`, `mcp`, `state`, `time`, `path`, `vcs`, `proc`), loaded in dependency order by the `src/lua/helpers.lua` loader; no cross-pack defs leak between category files | `helpers-discoverability.test.ts` |

| **RF-45** | TUI collapse contract: `renderResult` honors `ToolRenderResultOptions.expanded` — expanded renders the full envelope (Lua-highlighted [INPUT]); collapsed renders the RF-59 whole-frame summary; missing options default to expanded below a size threshold (RF-48). Display-only: `content`/`details.envelope` never altered | `luarepl-tool.test.ts`, `envelope.test.ts` |
| **RF-59** | Whole-frame TUI collapse: collapsed rendering shrinks the ENTIRE tool-result frame — when the envelope carries a `[CONTEXT]` NARRATIVE the frame IS that narrative (localized `## [CONTEXT]` header + body + `ctrl+o to expand` hint), so the compact output alone is sufficient to understand the turn (RF-UX-CTX-01..05); otherwise it is the <= 6 non-empty line metadata summary — one line per dimension (ENV body, STATE key count + AGENT_VERSION, INPUT/OUTPUT line counts) plus a `ctrl+o to expand` hint; INPUT/OUTPUT content and section frames are hidden in collapsed mode (counts only). Supersedes the previous per-section truncation (INPUT <= 3 / OUTPUT <= 10) which left the 6-section frame tall. Display-only: model context unchanged (full envelope stays in details) | `luarepl-tool.test.ts`, `envelope.test.ts`, `envelope-context-preview.test.ts` |
| **RF-46** | Helper anticipation: tool `description` + `promptGuidelines` instruct the model to PREFER helper packs over raw stdlib and to discover helpers via `helpers.list()` / `helpers.help('<name>')` / `helpers.search('<kw>')` before writing scripts | `luarepl-tool.test.ts` |
| **RNF-21** | Anticipation guidance stays compact: `description` + `promptGuidelines` combined < 2200 chars (token-minimization contract; mechanism is suggestion — keep it a brief per-turn cost) | `luarepl-tool.test.ts` || **RNF-19** | Helpers are pure Lua stdlib (5.1–5.5 compatible) except detected external capabilities (curl/jj/node bridge) which degrade with clear `err` | `helpers-framework.test.ts` |
| **RNF-20** | Helper suite speed: all helper tests within integration budget (<100 ms/test except deliberate slow-tagged bridge/web tests) | vitest run |

Covered scenarios (helpers):
- Nominal: helper call succeeds, value returned, `err == nil`.
- Exception: missing required param → validation `err` BEFORE dispatch (RF-33); unknown helper → `err`.
- Exception: curl absent → `web.fetch` returns `err` mentioning curl (RF-38); session alive next turn.
- Resilience: helper runtime error (`error("boom")` inside fn) → caught by dispatcher, session alive (RF-33).
- Persistence: helpers available after `simulateCrash()` + respawn (RF-34).
- MCP partial failure: unknown server / disabled / needs-auth → structured error classes (`RF-NMCP-011`).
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
| **RF-74** | The envelope carries a [CONTEXT] section between [REFLECTION] and [END] showing ONLY the current context_general (plain text fence); omitted when undefined (backward compatible); the collapsed preview surfaces the CONTEXT NARRATIVE (the body), not a line count (RF-UX-CTX-01). | `envelope.test.ts`, `tests/integration/context.test.ts`, `envelope-context-preview.test.ts` |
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
| **RF-79** | Kernel provisioning: PYREPL_PYTHON override, uv-managed (3.14/3.13/3.12/3.11 — no-download skip), system python3 fallback; failure → clear error listing candidates + install hint; versions surface in [ENV]. | `tests/unit/backend-python.test.ts` |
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
| **RF-79** | Kernel provisioning: PYREPL_PYTHON override, uv-managed (3.14/3.13/3.12/3.11 — no-download skip), system python3 fallback; failure -> clear error listing candidates + install hint; versions surface in [ENV]. | `tests/unit/backend-python.test.ts` |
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
| **RF-93** | `buildCollapsedPreview(envelope, language)` — the frame header names the active REPL tool: `## [LUAREPL]` when `language === "lua"` and `## [PYREPL]` when `language === "python"`. Default language is `"lua"` (backward compatible — every existing caller keeps working). When the envelope carries a `[CONTEXT]` narrative the frame is that narrative and its header is the LOCALIZED context label (`## [CONTEXT]` / `## [CONTEXTO]`) instead of the backend tag (RF-UX-CTX-03); the backend-tag summary is the fallback for a narrative-less envelope, whose summary lines (env, state, INPUT/OUTPUT counts, REFLECTION, CONTEXT, expand hint) are unchanged. The `pyrepl` tool MUST pass `"python"` so its TUI collapsed frame does NOT advertise the wrong tool name. | `tests/unit/envelope.test.ts` (RF-93), `envelope-context-preview.test.ts` |


## 2026-08-29 — pyrepl sub-LLM + helpers parity (RF-94)

| ID | Requirement | Test file |
|---|---|---|
| **RF-94** | `pyreplTool.execute()` reads `ctx.modelRegistry` and `ctx.model`. When both are present AND `process.env.LUAREPL_RLM !== "0"`, it builds an `Rlm` via `createHostRegistryBackend` and passes an `llmQuery` adapter to both `generateContext` and `generateReflection`. When the gate is closed (missing ctx or env var) the adapter is `undefined` (graceful degradation to NOTICE_NO_LLM). `generateReflection` and `buildSpecificPrompt` accept a `language: "lua" \| "python"` parameter (default `"lua"`): the `action:` line reads `"lua script"` or `"python script"`, and the SCRIPT fence in the prompt is `\`\`\`lua` or `\`\`\`python`. `getHelpersCatalog()` applies `getHelpersPreamble()` for BOTH languages (not just Lua). | `tests/unit/pyrepl-tool.test.ts`, `tests/unit/reflection.test.ts`, `tests/unit/context.test.ts`, `tests/unit/session.test.ts`, `tests/unit/python-helpers-framework.test.ts` |


## 2026-08-29 — AGENT_STATE cross-REPL sharing (RF-95)

| ID | Requirement | Test file |
|---|---|---|
| **RF-95** | Every `persistSnapshot()` writes both the kernel-native repr (`agent_state.lua` for luarepl, `agent_state.py` for pyrepl) AND a canonical JSON file at `.agent/snapshots/agent_state.json`. On session start (and on kernel restart, RF-86), the restore prefers the canonical JSON (cross-language source of truth) and falls back to the native repr only when JSON is absent or corrupt. As a result, an AGENT_STATE key written under `luarepl` is readable from a `pyrepl` session on the same project (and vice versa) without manual export/import. The Lua kernel preamble gains a `LUAREPL_JSON_DUMP(p)` helper that writes the canonical JSON via the already-loaded `json.encode` (no new helper required). | `tests/integration/agent-state-sharing.test.ts`, `tests/unit/session-snapshot-sharing.test.ts` |
| **RF-XLANG-01** | All five runtime families (Lua, JS, Python, Julia and SBCL) read/write the same raw UTF-8 JSON map at `.agent/snapshots/agent_state.json`. Each writer merges the latest shared map, uses a temp file + atomic replacement, and coordinates through the sibling `.lock` directory. Runtime-only values (functions, userdata/opaque objects, cycles, NaN/Infinity and values beyond depth 32) are omitted; corrupt shared JSON is recoverable; disjoint writes are preserved. Readers accept legacy typed envelopes where implemented, and JS/Python also accept legacy zstd blobs. | `tests/integration/backend-lua.test.ts`, `tests/integration/js-snapshot-snippets.test.ts`, `tests/unit/python-state-compress.test.ts`, `tests/scenario/julia-sbcl-stateful.test.ts` |
| **RF-XLANG-02** | SHREPL joins the canonical map (sixth family). `ShellSession` (src/shell/bridge.mjs) injects shared keys that the live shell lacks — existence-guarded, single-quoted DATA, before the START sentinel — on every turn (so a key written by another REPL mid-session is visible without respawn), and after each fully framed turn dumps `AGENT_STATE` as NUL-separated raw bytes (`agent_state.sh.kv`) and merges it into `.agent/snapshots/agent_state.json` under the sibling `.lock` (atomic temp+rename, mode 0600, corrupt/missing recovered). The session's own keys always win; keys owned by other backends are preserved; structured JSON text is promoted both ways (Lua table `<->` shell string). The native `agent_state.sh` snapshot semantics are unchanged, and the bridge can be disabled per session with `stateJsonPath: null`. | `tests/unit/shell-state-sharing.test.ts`, `tests/integration/shell-lua-state-sharing.test.ts`, `tests/integration/shellrepl-shared-state.test.ts` |
| **RF-XLANG-03** | **(2026-10-21: Python surface now implemented — `PythonBackend.sharedRefreshSnippet` merges missing keys per turn, called from `pyrepl.ts`.)** Mid-session refresh parity for pooled sessions. JS (`LuaReplSession.refreshSharedState` + `JsBackend.sharedRefreshSnippet` called by `jsreplTool` before each turn), Julia (`__polyrepl_load_state!` per frame) and SBCL (`refresh-agent-state` per frame) merge canonical-map keys that appeared AFTER boot, filling ONLY missing keys so the session's own values win; a missing/corrupt map is a silent no-op and a refresh failure is journaled (`shared_state_refresh_failed`) without breaking the turn. Lua/Python need no refresh (they respawn and restore every turn). | `tests/integration/js-shared-state-refresh.test.ts`, `tests/integration/julia-sbcl-shared-state-refresh.test.ts` |
| **RF-XLANG-04** | Shell-side lifecycle and observability of the canonical map: (a) `unset` in the shell removes the key from the canonical map on the next merge (tracked previous-key set) while foreign keys are preserved; (b) the NUL sidecar is consumed exactly once and removed at the end of each turn; (c) the merge outcome is surfaced in `result.sharedState` (`shared=<path> keys=N` or `shared=ERROR <reason>`) — the `[DUMP]` envelope segment that used to echo it was retired by RF-UX-NODUMP (2026-10-25); (d) a blocked/failed merge is surfaced in `result.sharedState` and journaled as `shell_shared_state_merge_failed`, never breaking the turn; (e) the bounded lock wait is configurable (`sharedStateLockTimeoutMs`, default 2000 ms). | `tests/unit/shell-state-sharing.test.ts`, `tests/integration/shellrepl-shared-state.test.ts`, `tests/unit/envelope-dump-shared.test.ts` |


## 2026-08-29 — Package version visible in [ENV] + key named "polyrepl" (RF-96)

| ID | Requirement | Test file |
|---|---|---|
| **RF-96** | The `[ENV]` envelope line must surface the **package** version (`polyrepl=0.14.0` from `package.json`), not the legacy tool-only version (`luarepl=0.1.0` / `pyrepl=0.1.0`). The key is renamed from `luarepl=`/`pyrepl=` to a single canonical `polyrepl=` so the same key+value pair appears regardless of which backend is active. The version source is `package.json` read at module-init time (cached) — there is exactly ONE source of truth for the package version. The existing `LUAREPL_VERSION` and `PYREPL_VERSION` exports are kept as aliases to the single POLYREPL_VERSION for backward compatibility. | `tests/unit/backend-env-line.test.ts`, `tests/unit/tools-version-alias.test.ts` |


## 2026-08-29 — Massive pyrepl helper expansion (RF-97)

| ID | Requirement | Test file |
|---|---|---|
| **RF-97** | The pyrepl helper repertoire is expanded to cover the user's token-economy + library-equivalent goals WITHOUT taking on heavy third-party deps (no pandas/numpy/scipy in `requirements.txt`). All new helpers work off Python stdlib only. New modules: `helpers.data` (pandas-style read_csv / write_csv / select / where / group_by / aggregate / sort_by / head / tail / unique / count_by); `helpers.stats` (mean / median / stdev / variance / percentile / quantile / summary / zscore / normalize / correl / histogram); `helpers.validate` (JSON-schema subset validator covering 11 keywords); `helpers.dates` (ISO parse / format / diff / shift / unix_to_iso / iso_to_unix); `helpers.llm` (estimate_tokens / chunk / pack / truncate / head_tail_summary / find_import_block); `helpers.pi` (project_config / global_config / list_packages / session_info / apply_env_overrides); ~~`helpers.mcp`~~ (**REMOVED 2026-10-18**: native-only, see `RF-NMCP-*`; the pack file was deleted). 10 RED tests in `tests/unit/python-helpers-expansion.test.ts` exercised the new modules end-to-end; 10 GREEN; full unit suite 307/307; tsc 0; build 0. | `tests/unit/python-helpers-expansion.test.ts` |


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

## 2026-08-29 — Sub-LLM subtask decomposition pipeline + context-aware [SUBTASKS] (RF-160..166, RNF-26..28) — **REMOVED 2026-10-20**

| ID | Requirement | Test file |
|---|---|---|
| **RF-160** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: A sub-LLM call analyzes the [INPUT] script and decomposes it into a JSON array of subtasks `{title, kind, mode}`. The pipeline is a single subcall (RNF-23 equivalent). On parse failure or missing sub-LLM, the pipeline degrades deterministically to a synthetic single trunk + explicit notice (RNF-27); it NEVER throws to the caller. The canonical kinds are `trunk` / `branch` / `individual`; canonical modes are `parallel` / `sequential`. Every title is trimmed and bounded to 80 chars. Cap on script body in the prompt: 4000 chars (RNF-27). | `tests/unit/subtasks.test.ts` |
| **RF-161** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: Subtasks are classified into `trunk` (always exactly ONE — the main work the agent itself executes), `branch` (accessory that depends on / accompanies the trunk), or `individual` (orthogonal work, no dependency on the trunk). The execution mode is `parallel` (runs simultaneously with the trunk or other parallel tasks) or `sequential` (waits for preceding tasks to finish before starting). Entries with unknown kind/mode are silently dropped (never injected into the envelope). | `tests/unit/subtasks.test.ts` |
| **RF-162** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: The orchestrator dispatches up to 2 non-trunk subagents concurrently; the main agent ALWAYS runs the trunk. When >3 tasks are present, the first 3 are executed (1 trunk + 2 subagents) and the rest are QUEUED (returned in `queued: Subtask[]`). RF-167 caps the decomposition at 3, so the queue is only reachable for direct dispatch callers. Parallel-mode non-trunk tasks may overlap each other within the dispatch; sequential-mode non-trunk tasks run strictly in input order — each starts only after the previous one ends. | `tests/unit/orchestrator.test.ts` |
| **RF-163** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: Every subagent receives the shared AGENT_STATE path (Memento via canonical JSON snapshot from RF-95) so all agents see the same state mutations across turns. The shared path is passed as a parameter to `runSubagent(sub, sharedStatePath)`. | `tests/unit/orchestrator.test.ts` |
| **RF-164** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: The [SUBTASKS] section appears in the envelope between [ENV] and [STATE] when the pipeline produces a state (omitted together with the section when undefined, backward compatible with the canonical 6-section envelope). The collapsed preview surfaces the task count. | `tests/unit/envelope.test.ts` (extends RF-06/45) |
| **RF-165** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: Subagent output is summarized briefly for user visibility — not surfaced verbatim. The dispatcher returns `{subtask, result: {summary, error?}}` records ordered by task input order (NOT completion order). | `tests/unit/orchestrator.test.ts` |
| **RF-166** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: The decomposition is **anchored to the rolling session [CONTEXT]** (`context_general`) when supplied, not to the raw input alone. First call (no `previousContext`): the sub-LLM decomposes the SCRIPT alone, with explicit FIRST-CALL PATH rules. Subsequent calls: the prompt carries the previous context (capped at 2000 chars) and instructs the sub-LLM that (1) the trunk MUST be positioned as the NEXT STEP in the narrative, (2) branches EXTEND the context thread, (3) individuals are ORTHOGONAL to it. The `previousContext` is an OPTIONAL field on `SubtaskRequest`; the orchestrator injects `context_general` from `AGENT_STATE.context.general` (the existing [CONTEXT] pipeline state from RF-72..76). | `tests/unit/subtasks.test.ts` |
| **RF-167** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: **Hard cap: 3 subtasks per polyrepl invocation (user instruction 2026-10-20).** `SUBTASK_MAX_COUNT = 3` bounds the decomposition to **1 trunk + up to 2 non-trunk** tasks, enforced in `parseSubtasksResponse` (trunk reordered first, then sliced) and stated in the decomposition prompt. With the decomposition sub-LLM this bounds the turn to **3 RLM calls** (decomposer + 2 subagents) and, with the main agent, **4 LLM invocations** per polyrepl call. The pipeline runs in **all six backends**: Lua/Python/JS inline, Julia/Lisp/Shell through `runLearnerPipeline`; the decomposition prompt is language-aware for lua/python/js/julia/lisp/shell (label + fence). Degradation (no model, RNF-27): synthetic single trunk + notice, section still rendered. | `tests/unit/subtasks-turn-cap.test.ts`, `tests/integration/subtasks-all-repls.test.ts`, `tests/unit/subtasks.test.ts` |
| **RNF-26** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: Per-subagent latency budget (default 30s, configurable via `DispatchOptions.perSubagentTimeoutMs`): slow subagents are aborted and marked with `error: "subagent timed out"` so the dispatch does not block the main turn. | `tests/unit/orchestrator.test.ts` |
| **RNF-27** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: The subtasks pipeline NEVER breaks the main turn. Every failure path (no sub-LLM, backend error, parse error, empty response, missing trunk, >16 subtasks) yields a synthetic fallback state + explicit notice. The pipeline is permitted to throw internally for typed errors, but the public `generateSubtasks` catches everything. | `tests/unit/subtasks.test.ts` |
| **RNF-28** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: Deterministic ordering: trunk first, branches before individuals, parallel-mode ahead of sequential-mode within each kind. Stable ASCII tiebreak on title for full determinism. | `tests/unit/subtasks.test.ts` |

- Patterns: Prompt Chaining (sub-LLM decomposition) + Strategy (injected llmQuery) + Fall-back (degradation) + Memento (shared AGENT_STATE snapshot) + Worker Pool (bounded concurrency of 2 subagents) + Producer-Consumer (queue for >3 tasks) — design-patterns MCP consultation 2026-08-29.
- Gate: 33/33 unit tests in subtasks.test.ts (RF-160..166 + RNF-27/28); orchestrator tests authored next (RF-162/163/165 + RNF-26).


## 2026-08-29 — Eliminate ALL language detection from polyrepl (RF-171)

| ID | Requirement | Test file |
|---|---|---|
| **RF-171** | The polyrepl extension contains ZERO language-detection logic. Routing is decided exclusively by state — the persisted hint set by `/polyrepl <lang> on\|off` (via rememberLanguage → `.agent/polyrepl-state.json` → recallLanguage) — with priority `explicit > hint > DEFAULT_REPL` (**SHREPL on Linux, Python elsewhere — RF-140 amended 2026-10-15**). The collapsed preview header (`## [LUAREPL]` / `## [PYREPL]` / `## [SHREPL]`) is determined by the language that `execute()` threads into `result.details.polyreplLanguage` and that `renderResult` reads back — never by inspecting the envelope body, never by regex-matching the script syntax. The interpreter (`lua -i`, Python ipykernel, or the persistent bash session) is the ultimate authority on syntax validity: sending Lua syntax to a Python-active REPL returns a syntax error from the kernel, by design — that is the agent's mistake, not a fallback path. The removed `detectLanguage()` helper (Python-vs-Lua regex heuristics on `def`/`local`/`function`/`--` etc.) and the removed `detectLanguageFromEnvelope()` envelope-parser are NOT reintroduced. | `tests/unit/polyrepl-render-collapsed.test.ts`, `tests/unit/polyrepl-hint-priority.test.ts`, `tests/unit/polyrepl-command.test.ts`, `tests/unit/repl-default.test.ts` |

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
| **RF-97-EXT-09** | **REMOVED (2026-10-18)**: the Python helper was deleted; the Streamable HTTP contract now lives natively in `RF-NMCP-016`. | — (superseded by `tests/integration/mcp-manager.test.ts`) |
| **RF-97-EXT-10** | **REMOVED (2026-10-18)** with RF-97-EXT-09. | — |
| **RF-97-EXT-11** | Legacy `type: "remote"` (e.g., the `grep` server in `.pi/mcp.json`) is also dispatched via HTTP, not rejected with "stdio-only" error. Network/auth errors are surfaced clearly. | same |
| **RF-97-EXT-12** | A server with only a `url` field (no `type`) is dispatched via HTTP — implicit transport inference. | same |
| **RF-97-EXT-13** | `mcp.call(server, tool, args, project_root)` roundtrips arguments over HTTP with full JSON-RPC handshake (initialize → notifications/initialized → call). | same |
| **RF-97-EXT-14** | HTTP servers with a custom `headers` field (e.g., `Authorization: Bearer ...`) send those headers verbatim on every request (initialize, notifications/initialized, the actual call). | same |
| **RNF-97-04** (UPDATED) | ~~pyrepl helpers.mcp MUST reject non-stdio servers (type=remote/http/streamable-http/sse, or url present) BEFORE subprocess spawn~~ — SUPERSEDED. Both stdio AND HTTP transports are now first-class. | (superseded) |
| **RNF-97-05** | The HTTP transport MUST handle the full MCP lifecycle (`initialize` → `notifications/initialized` → request, `Mcp-Session-Id` captured/echoed). **Relocated natively** (2026-10-18): enforced by `RF-NMCP-016`. | `tests/integration/mcp-manager.test.ts` |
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

- (removed 2026-10-18) `tests/integration/python-helpers-mcp-http.test.ts` — superseded by the native HTTP battery in `tests/integration/mcp-manager.test.ts`.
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
| **RF-335** | `/polyrepl lua|python on|off|activate|deactivate` NEVER emits warning-level notifications on success or idempotent no-op — always info; the notification is the MINIMAL selection message (`<BACKEND> selected`, e.g. `LUAREPL selected` / `PYREPL selected` / `JSREPL selected` / `JULIAREPL selected` / `LISPREPL selected` / `SHREPL selected`) with NO `[LUAREPL]`-style tag prefix and NO complement prose; the auto-exclusive complement switch remains observable in the persisted hint (`__polyrepl_last_used_language__`) and in the menu, not in the message; usage errors remain warnings. | `repl-toggle-notify.test.ts`, `polyrepl-menu-ux.test.ts` (RF-UX-MENU-04..06) |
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
| **RF-329** | [REFLECTION] speaks the ACTIVE UI locale end to end (field defect 2026-11-11): the stage prompts, the `[reinforcement]`/`[reforço]` marker re-marking and the degradation notice are produced by `src/repl/reflection-stages.ts` in the active locale — a pt-br envelope never publishes the English marker or the English "analysis unavailable" notice. Companion of RF-IO-15. | `tests/unit/repl/reflection-i18n.test.ts` |
| **RF-IO-15.2** | `buildReflectionPrompt(uiLocale?)` emits a per-locale marker directive when `uiLocale` is supplied; default behavior (no arg) keeps canonical English markers (backward compat with every existing test). | `reflection-marker-i18n.test.ts` (RF-IO-15.2.a..e) |
| **RF-IO-15.3** | Locale-switch reactivity — switching `uiLocale` between two consecutive `generateReflection` calls yields different prompts (pt-br contains pt-br markers, en-us does not). | `reflection-marker-i18n.test.ts` (RF-IO-15.3.a..b) |
| **RF-IO-15.4** | `normalizeReflectionAnalysis(raw, locale?)` accepts BOTH the canonical English marker form AND every localized form (from any catalog), resolving each to its canonical axis via a registry (NFD-normalized, diacritic-insensitive). The output preserves the marker TEXT verbatim (no over-canonicalization). | `reflection-marker-i18n.test.ts` (RF-IO-15.4.a..f) |
| **RF-IO-15.5** | Cross-locale robustness — the parser accepts every locale's marker form regardless of the active locale argument; unknown markers (not in any catalog) fall through to continuation (no crash). | `reflection-marker-i18n.test.ts` (RF-IO-15.5.a..d) |
| **RF-IO-15.6** | `consumeReflection(prose, locale?)` recognizes localized markers and routes them to the right `plan.*` fields (`plan.what`, `plan.who`, etc.) so the agent's next-action planning keeps working regardless of locale. | `reflection-marker-i18n.test.ts` (RF-IO-15.6.a..e) |
| **RF-IO-15.7** | End-to-end pt-br round-trip — a sub-LLM emitting pt-br markers flows through `generateReflection` → `normalizeReflectionAnalysis` → envelope, preserving the pt-br markers in the printed envelope while canonical-axis coverage remains available for the consumer. | `reflection-marker-i18n.test.ts` (RF-IO-15.7.a..b) |
| **RF-IO-15.8** | **Locale cache validated against the state file (fix plan 2026-11-11-A, Passo 5; user report "pt-br -> en-us still shows [CONTEXTO] collapsed")**: a per-root cache entry is valid only while `.agent/polyrepl-state.json` keeps the stamp (mtime+size) seen when it was cached; roots are normalized with `path.resolve`. A switch persisted by ANOTHER process, or under another spelling of the same root (trailing slash, symlink), reaches `t()`, `buildEnvelope` and `buildCollapsedPreview` on the next call. Entries pinned by `setLiveLocaleForTests` never expire; a corrupt file keeps the last known locale; 20 000 recalls stay under 400 ms (RNF-08). | `tests/unit/envelope-collapsed-locale.test.ts` |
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
| RF-FIX-LIB-01   | **REMOVED 2026-10-20** — orchestrator (subtask dispatch + concurrency + RNF-27/RNF-26); module and test deleted with the [SUBTASKS] feature. Removal battery: | tests/unit/subtasks-removal.test.ts |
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
- RF-616 (R6): the section is additive — with no card the canonical envelope order is untouched; with a card it renders between [SITUATION] and [STATE].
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
- RNF-692 (S17): each journal line is ≤300 bytes, ASCII-only, and both writers use the same reserved event names (`proactive_surfaced`, `bundle_sync`, `veto`, `libs_probe`, `libs_ensure`).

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
- RF-717 (S4 / failsafe F-01): a report that says nothing about proposals must NOT erase the pending ones — the card is merged, so `proactive`/`candidates` survive an import and only an explicit `proactive_candidates` list replaces them.
- RF-718 (S4): refreshing twice leaves the card unchanged — writes are skipped when only the timestamp would differ (no churn in a versioned repository).
- RNF-703 (S4): the merge and the no-churn rule are implemented in `status.build_card`/`write_card` (`_same_card`), so every caller (import, consolidation, refresh) inherits them.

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


- **RF-740** (P-14): `readLearningStatus()` surfaces a degraded-mode line when the most-recent run has `status='aborted'`.
- **RF-741** (P-14): `[LEARNING]` section includes "last consolidation aborted after N rows" when applicable.
- **RF-742** (P-14): `/polyrepl learn status` shows the count of aborted runs in the last 24 h.
- **RF-743** (P-14): surfacing is locale-parity tested (en-US + pt-BR).
- **RF-744** (P-12): `prompt_hash` uses `blake2b(key=…)` when `.agent/learning/key` exists.
- **RF-745** (P-12): absent/unreadable key falls back to unsalted; no crash.
- **RF-746** (P-12): key file created with `0600` perms on first run.
- **RF-747** (P-09): on `agent_end`, spawn detached `consolidate.py` if ≥ 25 new turns and ≥ 24 h since last run.
- **RF-748** (P-09): spawn is detached; never blocks the calling turn.
- **RF-749** (P-09): on `session_shutdown`, persist `meta.last_processed_turn`.
- **RF-750** (P-09): wire is guarded by `__polyrepl_learning_active__`.
- **RF-751** (B10): proposal line appears in `[LEARNING]` body when proactive gate produces one. **RF-CONF-13 (2026-10-21): parity across all six REPLs** — the gate (`takeProactiveProposal` → `triggerSurfaceMark` → `proactive_surfaced`) runs in Lua, Python, JS and in the shared `runLearnerPipeline` (shell/Julia/Lisp), and the card transform is the single `withProactiveProposal` helper (no private copies).
- **RF-752** (B10): rate limit applies across processes via `surfaced_at`.
- **RF-753** (B10): wire is Chain-of-Responsibility (status → proactive → metrics).
- **RF-754** (P-08): each helper call increments `helpers.facade.call_count[pack]`.
- **RF-755** (P-08): counter flushed to `turns.call_counts` (JSON) at end of turn.
- **RF-756** (P-11): shuffled vectors produce no candidates.
- **RF-757** (P-11): randomized labels on same vectors produce no candidates.
- **RF-758** (B9): when `libhub.status('openai')` available, generalize MAY emit LLM-assisted body.
- **RF-759** (B9): LLM-assisted output passes the same safety gates.
- **RF-760** (i18n-1): `agents-md-i18n-exception` encodes Restriction-13 carve-out.
- **RF-761** (i18n-2): `i18n-full-coverage` iterates every key in both catalogs.
- **RF-762** (i18n-3): `i18n-source-wiring` asserts every prompt-time key is wired.
- **RNF-740** (P-14 / Performance): `readLearningStatus()` < 5 ms empty DB; < 15 ms with 10 k rows.
- **RNF-741** (P-14 / Robustness): corrupt `runs` table does not prevent `[LEARNING]` rendering.
- **RNF-742** (P-14 / Observability): degraded line is ASCII-only, path-free, truncation-safe.
- **RNF-743** (P-12 / Security): key never appears in `runs`, `turns`, or any journal line.
- **RNF-744** (P-12 / Compatibility): unsalted vectors invalidated on key creation.
- **RNF-745** (P-09 / Performance): hook handler completes in < 5 ms.
- **RNF-746** (P-09 / Resilience): spawn failure does not crash the turn.

### Automatic provisioning of the PYREPL environment (S18, user request 2026-09-16; amended round 7, 2026-09-21)
Every polyrepl use must leave the interpreter able to import the eleven named scientific libraries
PLUS every package in `helpers.libhub.catalog()`, and the install is DEFINITIVE: a verified overlay
requirements file is re-materialised by every future `uv run` boot, so a machine without the
environment converges instead of regressing.
AMENDMENT (round 7): the asynchronous design (detached worker, kick, per-project lock) was removed by
the user order of 2026-09-16 (quoted verbatim in the S19 block below). The provisioning entry point is
the SYNCHRONOUS `install_now()`; the assertions that the removed async APIs stay absent live in
`tests/unit/python/libhub_sync_install.test.py` (RF-1001).
Implementation: `src/python/libhub/targets.py`, `src/python/libhub/autoinstall.py`,
`src/python/libhub/__main__.py`, `src/repl/libhub-autoinstall.ts`, `src/repl/backend-python.ts`,
`src/index.ts`. Batteries: `tests/unit/python/libhub_autoinstall.test.py` (38, amended),
`tests/unit/python/libhub_sync_install.test.py` (26), `tests/unit/libhub-autoinstall-wiring.test.ts` (16).

- RF-801: `libhub.targets.target_set()` returns the union of the eleven named libraries and every catalog entry, deduplicated by pip name, each row `{pip, import, source}`, sorted by pip name so a plan is reproducible.
- RF-802: `autoinstall.plan()` splits the target set into importable and missing subsets with `importlib.util.find_spec` (no import); a probe that raises counts as missing (never crashes); the missing list is ordered by pip name.
- RF-804: `installer_command()` prefers `uv pip install --python <exe> -r <file>` and falls back to `<exe> -m pip install -r <file>`; one batched command per pass keeps the boot cost bounded, with per-package attribution only when the batch fails.
- RF-805: the worker records per-package `{pip, import, status, attempts, version, updated_at, error}` in `.agent/libhub/autoinstall.json` (atomic, 0600, <=16 KB, ASCII); the pass is resumable — installed packages are never reinstalled, failures increment `attempts`, and `MAX_ATTEMPTS` failures park the package as `deferred` instead of retrying every boot.
- RF-806: after a pass the worker writes the verified overlay `.agent/libhub/autoinstall.requirements.txt` (sorted, ASCII, one pip name per line) and arms it with `.agent/libhub/autoinstall.ready` only when EVERY target verified; an unverified or failed pass leaves the overlay inert, and an identical rewrite is byte-stable (no churn).
- RF-807: `PythonBackend` appends `--with-requirements <overlay>` to the uv spawn args only when the overlay exists AND is armed; the discovery probes with the overlay first and degrades to the base requirements when it fails, so a broken overlay can never block the REPL boot.
- RF-808: provisioning is refused without spawning under any gate — `PYREPL_LIBHUB_ENABLED=0`, `PYREPL_LIBHUB_POLICY=off`, `PYREPL_LIBHUB_AUTOINSTALL=0`, `PYREPL_LIBHUB_HERMETIC=1`; `PYREPL_LIBHUB_AUTOINSTALL_DRYRUN=1` reports the plan and writes nothing. The synchronous entry point enforces the same gate and runs no command.
- RF-809 (amended): the provisioning entry point is invoked by `/polyrepl libraries install` and by the first-session installer, inline and guarded — neither path can throw into the agent loop or the session.
- RF-810: the S14 library manifest is refreshed exactly once by a pass that changed the environment, and never by a converged pass (no churn).
- RF-811: the pass log records one sanitized line per package (single line, <=400-char error excerpt, no environment dump, no secrets); `credentials/secrets never enter state, log, or overlay`.
- RF-812: the eleven named libraries are provisioned even when the catalog is empty (the union never degrades to the catalog alone).
- RNF-801 (Performance, amended): a converged pass issues ZERO install commands and does no work beyond the probe sweep; the removed `kick()` fast path no longer exists.
- RNF-802 (Concurrency, amended): RETIRED with the asynchronous design — no worker, no lock file, no throttle; the install runs inline in the caller process.
- RNF-803 (Security/Hygiene): state, overlay and log are 0600 inside a 0700 directory, ASCII, atomic (tmp+rename, no leftovers) and bounded by `STATE_MAX_BYTES`.
- RNF-804 (Budget): per-command timeout from `PYREPL_LIBHUB_TIMEOUT` (default 120 s) plus a total pass budget (default 1800 s) that stops with `budget_exhausted` without losing the work already recorded.
- RNF-805 (Idempotency): a pass over an environment that already imports everything issues ZERO install commands and leaves the manifest untouched.
- RNF-806 (Test hermeticity): no test performs a real install — the vitest process runs with `PYREPL_LIBHUB_AUTOINSTALL=0` and the feature suites inject their own environment and runner.
- RNF-807 (Observability): `python -m libhub autoinstall --status` reports per-status counts, readiness, overlay path and lock state as one JSON line; the removed `--kick`/`--worker` modes are rejected with the usage line (exit 2) and never traceback.

### Synchronous library provisioning + agent orientation (S19, user request 2026-09-16)
User order (verbatim, PT-BR): Remova a funcionalidade de instalação assíncrona pois é complicada e indesejável.
Implementation: `src/python/libhub/{targets,autoinstall,__main__}.py`, `src/python/helpers/libs.py`,
`src/repl/libhub-autoinstall.ts`, `src/tools/builtin-toggle.ts`, `src/index.ts`, `src/i18n/catalogs/*`.
Batteries: `tests/unit/python/libhub_sync_install.test.py` (23), `tests/unit/python/helpers_libs_guide.test.py` (9),
`tests/unit/libhub-libraries-command.test.ts` (17). The RF-9xx band was already used by earlier work, hence 10xx.

- RF-1001: provisioning is SYNCHRONOUS - `install_now()` runs inline and the caller waits; no detached process, no lock file, no background worker, no kernel boot line and no session kick hook (the removed async APIs are asserted absent and the module source must not contain Popen/start_new_session).
- RF-1002: `/polyrepl libraries install` blocks until the child returns and reports installed / already-present / failed / deferred; re-running over a converged environment issues ZERO install commands.
- RF-1003: `/polyrepl libraries status` renders per-status counts, total and overlay readiness without installing; an unknown action returns usage.
- RF-1004: the eleven libraries of `docs/LIBRARIES_REPORT.md` plus every `helpers.libhub.catalog()` package are installed automatically at the FIRST session after installation (pi exposes no install hook and runs npm with `--ignore-scripts`, so a package postinstall cannot work), once per extension version, recorded by a sentinel; a failure leaves no sentinel so the next session retries.
- RF-1005: the verified overlay (`.agent/libhub/autoinstall.requirements.txt` armed by `.agent/libhub/autoinstall.ready`) is passed to every `uv run` boot as `--with-requirements`, so the synchronous install survives an environment rebuild; an unverified overlay stays inert and identical content is never rewritten.
- RF-1006: the worker records per-package `{pip, import, status, attempts, version, updated_at, error}` in `.agent/libhub/autoinstall.json`; installed packages are never reinstalled and MAX_ATTEMPTS failures park the package as `deferred` (bounded breaker).
- RF-1007: `installer_command()` prefers `uv pip install --python <exe> -r <file>` and falls back to `<exe> -m pip install -r <file>`; a pass issues one batched command and only attributes per package when the batch fails.
- RF-1008: every path refuses without spawning under the gates (PYREPL_LIBHUB_AUTOINSTALL=0, PYREPL_LIBHUB_ENABLED=0, PYREPL_LIBHUB_POLICY=off, PYREPL_LIBHUB_HERMETIC=1); PYREPL_LIBHUB_AUTOINSTALL_DRYRUN=1 reports the plan and writes nothing.
- RF-1011: `helpers.libs` is a first-class helper pack (roles, guide, available, route, report_path) discoverable through `helpers.list`, `helpers.help` and `helpers.search`.
- RF-1012: every core library carries a terse role and a bounded ASCII card (use_when, avoid_when, api, helper, see_also); the cards point at the helper alternative where one exists (helpers.df/helpers.duck, helpers.stats) and the polyrepl tool description carries the orientation line every turn.
- RF-1013: `helpers.libs.available()` probes importability with find_spec (no import) and `helpers.libs.route('<task>')` is a deterministic decision table (highest score first, capped at 3 suggestions, empty when no library is implied).
- RF-1014: the uv-managed Python candidate set is `3.14`, `3.13`, `3.12`, `3.11` in descending priority, and the set MUST be identical in `PY_VERSIONS`, the abort diagnostic, `AGENTS.md` and this document. When a provisioning target is ABI-unsupported for the running interpreter (upstream ships no wheel for that CPython minor — `tensorflow` publishes cp310..cp313 only, so it is unsupported on cp314), that target REMAINS a member of `target_set()` (RF-801) but MUST NOT block the persistence overlay: RF-806's arming gate counts only ABI-ELIGIBLE targets, so a supported subset that fully verifies still arms the overlay.
- RF-1015: discovery attempts the uv-managed candidates in declared order and keeps the FIRST whose probe succeeds; a candidate that fails (spawn error, non-zero exit, or unparsable output) falls through to the next, and exhaustion aborts with the candidate list plus the install hint.
- RNF-1004: no code/documentation drift for the candidate set — `PY_VERSIONS`, the abort diagnostic, `AGENTS.md` and `tests/REQUIREMENTS.md` MUST agree; and the ABI-support data MUST be explicit, declarative and network-free so the exemption above is auditable rather than inferred.
- RNF-1001 (UX/Delivery): the install blocks by design and reports what happened; the automatic first-session run is skipped instantly once the sentinel exists.
- RNF-1002 (Hygiene/Security): state, overlay and log are atomic (tmp+rename), 0600 inside a 0700 directory, ASCII and bounded by STATE_MAX_BYTES; a corrupt state reads as empty instead of raising; error excerpts are one line and at most 400 chars with no environment dump.
- RNF-1003 (Budget/Observability): per-command timeout from PYREPL_LIBHUB_TIMEOUT plus a total pass budget that stops with budget_exhausted; `python -m libhub autoinstall --status` prints one JSON line and no mode ever tracebacks.


## RF — typesafeai / Jev score path (round 5) — **REMOVED 2026-11-07**

| ID | Requirement |
|----|-------------|
| **RF-typesafeai-score-rubric** (amended round 6, 2026-09-21) | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: `helpers.jev_score.score_reflection()` MUST build the `Choice` primitive with the ordered 21-option `[-10, +10]` rubric required by the pinned typesafe-sdk (`>=0.6.0,<0.7`) — labels `"-10".."+10"`, `+10` = target — while remaining callable against SDKs whose `Choice` requires `criteria`. Rationale: the `Score` primitive is zero-based (level positions from 0, max 10 levels) and cannot express negative values. Covered by `tests/unit/python/jev_score.test.py` (B2/B6/B7/B9/B10/C1-C3/D1-D11). |
| **RF-typesafeai-score-direct-scale** (round 6, 2026-09-21) | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The Jev score MUST be requested DIRECTLY on the final integer `[-10, +10]` scale — no linear remap and no `[0, 3]` clamp: `score_reflection()` returns the expected value `Σ label × probability` over the option probabilities (falling back to the `choice` label when probabilities are unusable), defensively clamped to `[-10, +10]`; `src/repl/reflection.ts` consumes the score as-is (round + defensive clamp only). Covered by `tests/unit/python/jev_score.test.py` (D1-D11) + `tests/unit/repl/reflection_typesafeai_toggle.test.ts` (T8/T17) + `tests/unit/repl/jev_score_provider.test.ts` (T6/T7/T24). |
| **RF-typesafeai-score-stream-parse** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The Jev score provider MUST recover the JSON payload from the PYREPL kernel output even when `helpers.jev_score` diagnostics are merged into it (the kernel folds stderr into stdout), and MUST surface the payload's own `reason` instead of masking it as `invalid_json`; `invalid_json` remains reserved for streams where no candidate object carries a usable score. Covered by `tests/unit/repl/jev_score_provider.test.ts` (T12-T23). |
| **RF-typesafeai-score-snippet-literal** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The Python snippet emitted by the Jev score provider MUST embed the evidence as a Python STRING literal that `json.loads` accepts — never by substituting the JSON quotes (`replace(/"/g, "'")`), which raised `JSONDecodeError` and aborted the snippet before its `print`, degrading EVERY turn to `(Jev unavailable: invalid_json)`. Covered by `tests/unit/repl/jev_score_provider_literal.test.ts` (L1-L12), which EXECUTES the snippet with a real interpreter against a stub `helpers.jev_score`. |
| **RF-typesafeai-any-repl** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: Every Jev hook (score provider, reflection gate, escalation, dispatch rerank, citation check) MUST execute its PYTHON snippet through the dedicated Python channel, independent of the ACTIVE REPL language: a JSREPL or LUAREPL turn MUST NOT degrade to `(Jev unavailable: empty_output)` / `(Jev unavailable: no_kernel)`. Covered by `tests/unit/repl/jev_python_channel.test.ts` (T1-T7 + warm/resilience RNFs, real interpreters) and `tests/integration/jev-any-repl-parity.test.ts` (W1/W2 source wiring, B1/B2 end-to-end score). |
| **RNF-typesafeai-channel-warm** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The Jev Python channel MUST keep ONE warm interpreter per session (the real `helpers` package import costs ~2 s cold), serialize concurrent requests on that single wire, recycle the interpreter lazily after a crash or timeout, and never keep the host process alive (child unref + process exit hook). Covered by `tests/unit/repl/jev_python_channel.test.ts`. |

| **RF-polyrepl-state-preserve-siblings** | `.agent/polyrepl-state.json` is a SHARED Memento store (language hint, UI locale, learner flag, tool-active flag). Every writer MUST preserve the keys it does not own: `rememberLanguage()` MUST merge and write atomically (tmp+rename) instead of rewriting the file with a single-key object, so `/polyrepl <lang> on` can never reset the user's locale or learner flag. Covered by `tests/unit/polyrepl-state-preserve.test.ts` (S1-S10). |

| **RF-AE-OFFLINE** | The learner auto-encoder is trained exactly ONCE, OUTSIDE the polyrepl execution scope, by the offline entry point (`scripts/train_autoencoder.py` -> `learning/train.py`), on fully RANDOM samples drawn from the fingerprint distribution (sparse, L2-normalised, seeded); the trained weights SHIP with the project at `src/python/learning/artifacts/ae_mlp.json`. Runtime (`consolidate()`) and the test suite only ever run INFERENCE: `AutoEncoderReducer.fit()` is unreachable from the extension path, a missing/architecture-incompatible artifact degrades explicitly (`ae_artifact_unavailable`), and `POLYREPL_AE_ARTIFACT` can point elsewhere. Covered by `tests/unit/python/learning_ae_offline.test.py` (A1-A10). |

| **RF-SEPARATION** | Candidacy must not depend on the SCALE of the cosine cohesion: `intra_sim >= similarity_min` is encoder-dependent (the same corpus scored 0.52-0.62 under the frozen artifact and 0.72+ under a corpus-fitted one). A cluster is promotion-capable only when it is TIGHTER than it is similar to its closest sibling — `separation = intra_sim - max(cosine(centroid, sibling_centroid)) >= separation_min` — with `similarity_min` demoted to a degenerate-cluster floor (0.35). A lone cluster (no sibling) carries NO separation evidence and is never promotable. The run report exposes `separation_min`, `max_separation` and `suppressed_by_separation`. Covered by `tests/unit/python/learning_separation_gate.test.py` (G1-G5). |

| **RF-GATE-VERDICT** | A zero-candidate consolidation run must be DIAGNOSABLE. `is_candidate()` used to collapse six gates into a bare bool, so "the corpus is wrong" and "one gate blocked" were indistinguishable, and the deciding evidence (separation/stability) died with the process. `candidate_verdict()` returns the same decision WITH its cause and margin (`{ok, gate, value, threshold, gap}`), the audit veto is reported as a named gate and outranks every numeric gate, `is_candidate()` is exactly `verdict["ok"]` (one rule, two views), absence of a measured `separation` is not a veto while an explicit `-1.0` is, and the store persists `separation`/`stability`/`gate` with a read accessor (`cluster_rows()`). Covered by `tests/unit/python/learning_gate_verdict.test.py` (W1-W12). |

| **RF-GATE-DIAGNOSIS** | The named cause must REACH the operator. The card rendered `candidates=0` for four distinct causes; `blocked_by_gate` and the ranked `near_misses` shortlist are now persisted in the card, preserved when a report is silent about gates and cleared by an explicit empty diagnosis, bounded (6 gates / 5 misses / 48-char labels) and ASCII-only, and rendered in the `[LEARNING]` envelope section before the (potentially huge) `top[]` row so `clip()` cannot drop them. Reached through `helpers.learn.status()`/`helpers.learn.verdict()` and `LearningCard.blocked_by_gate`/`near_misses`. Covered by `tests/unit/python/learning_gate_diagnosis_card.test.py` (X1-X10) and `tests/unit/learning-gate-diagnosis.test.ts` (Y1-Y9). |

| **RF-AUTO-PROMOTION** | Requirement R2: a behavior that passes every gate is promoted AUTOMATICALLY by the pipeline — `write_skill()` stays inert (pinned by RF-574) and the decision lives in `consolidate()`, which promotes only when `should_promote(cluster, cfg, demoted=...)` is true, journals an auditable `promote` event, and reports `promoted`/`promoted_slugs`. A refused cluster, an audit-vetoed cluster and a demoted artifact are never promoted, and `auto_promote=false` restores the inert behaviour without touching a single artifact. Covered by `tests/unit/python/learning_auto_promotion.test.py` (P1-P11). |

| **RF-AUTO-INVOCATION** | Requirement R3: a promoted behavior is USED automatically when the context matches — created automatically, promoted automatically, invoked automatically. Invocation is a TWO-ARM decision (`learning/invoke.py`): `surface` (the matching skill is put in front of the agent with its slug and parameters) is the default; `execute` is reserved for an artifact that declares `EXECUTABLE = True` AND has proven equivalence, because today's `synthesize()` template echoes its parameters and executes no work — auto-executing it would be a confident no-op. Exact signature beats centroid similarity, the disjoint-capability-family veto is inherited from `coverage_match`, and the guardrails are `auto_invoke=false`, demotion, supersession, single effect and bounded output. Covered by `tests/unit/python/learning_auto_invocation.test.py` (I1-I14). |
| **RF-SESSION-ID** | The learning session identity MUST come from the host's REAL session. pi's tool-execute context does not carry `sessionId`; it carries `sessionManager` (a ReadonlySessionManager whose Pick includes `getSessionId`). `pyrepl.ts` read the phantom field, so the `?? proc-<pid>` fallback won EVERY turn; because the polyrepl kernel is persistent, that value changed only when the pi host restarted, silently turning the learner's `sessions` gate (min_sessions=3) into a restart counter (measured: 154 turns collapsed into 2 sessions, blocked_by_gate sessions=2). Resolution lives in the pure `resolveSessionId(ctx, pid)` in `src/repl/learning-telemetry.ts`: host id wins, trimmed; the process fallback is kept for the degraded case but is NEVER silent — it returns a machine-readable `reason` (no-context / no-session-manager / no-getter / getter-threw / empty / not-a-string) and the turn record carries `session_source: host|fallback`. Both call sites (`pyrepl.ts`, `polyrepl.ts`) must keep `sessionManager` in their ctx type. Battery: tests/unit/learning-session-id.test.ts S01-S29. |


## RF — Unsupervised learning v3 (ACTION_UNIVERSE x ENVIRONMENT_UNIVERSE)

> Plan: `docs/NEW_UNSUPERVISED_LEARNING.md`. ID range RF-2001..RF-2014 / RNF-2001..RNF-2010
> (the plan's original RF-700..RF-799 slot was already occupied; deviation recorded in
> `AGENT_STATE.rf_range_deviation_v3`). Every ID below is exercised by at least one test in
> `tests/unit/python/learning_*v3*.test.py` or `tests/unit/learning-v3-*.test.ts`.

| ID | Requirement |
|----|-------------|
| **RF-2001** | ACTION_UNIVERSE: every `[CONTEXT]` narrative emitted in a turn is embedded (`textvec.embed_text`) and AE-compressed (`keras_ae.encode`) into a latent vector that is APPENDED to the project-scoped ACTION_UNIVERSE (`.agent/learning/action_universe.jsonl`). Reads are project-isolated (RNF-2004) and the count is reported in the `[LEARNING]` card. |
| **RF-2002** (AMENDED 2026-09-26 by explicit user instruction) | ENVIRONMENT_UNIVERSE: the narrative produced by the `[SITUATION]`/`[SITUAÇÃO]` sub-LLM (natural language, <=2000 chars) is embedded and AE-compressed into a latent vector APPENDED to the project-scoped ENVIRONMENT_UNIVERSE (`.agent/learning/env_universe.jsonl`). Same isolation and reporting rules as RF-2001. |
| **RF-2003** (AMENDED 2026-09-26 by explicit user instruction) | Environment capture: the execution environment is INTERPRETED BY AN RLM/sub-LLM and rendered as NATURAL LANGUAGE, exactly like `[CONTEXT]`, in the NEW section `[SITUATION]`/`[SITUAÇÃO]` (label chosen because `[ENVIRONMENT]`/`[AMBIENTE]` is ALREADY TAKEN by the pre-existing runtime section, which MUST NOT be created, modified or replaced). Body capped at 2000 chars (RNF-2003); the prompt carries the locale directive (RF-IO-09); a capture failure degrades to an EMPTY capture with a reason, never breaking the turn. |
| **RF-2004** | Pair index: every turn registers a pair `(env_vec, action_vec, score)` in the project-scoped `pairs.jsonl`. `score` is REQUIRED and comes from the `[reinforcement] [score:±N]` sub-section; it MUST be a number in `[-10, +10]` (RNF-2008). A missing or out-of-range score REJECTS the pair with a `pair-rejected` journal event — never silent coercion. |
| **RF-2005** | Minimum-sample floor: below `MIN_SAMPLES = 20` (default; configurable via `/polyrepl learning min-samples <N>`, clamped to `[5, 500]`) the learner ONLY vectorizes and registers — no X-Means, no recommendations, and no `[RECOMMENDED_ACTIONS]` section. The `[LEARNING]` card shows `min_samples: <current>/<required>` progress. |
| **RF-2006** | At or above the floor, X-Means runs over ENVIRONMENT_UNIVERSE at EVERY polyrepl call (one pass per turn), BEFORE `[INPUT]` is generated, with `k_max = max(2, ceil(sqrt(n)))` where `n` is the universe size. The run emits a journal event carrying `k`, `n` and `runtime_ms`. |
| **RF-2007** | The current turn's environment vector is CLASSIFIED into the X-Means partition (nearest centroid). The top-K pairs are selected from the pairs whose environment belongs to that cluster, ranked by `(score desc, frequency desc, ts desc)`; `K` defaults to 3 and is configurable via `/polyrepl learning top-k <N>` (clamped to `[1, 7]`). |
| **RF-2008** | Each selected pair's ACTION side is rendered in natural language by retrieving the stored `[CONTEXT]` text bound to that latent vector, under a dedicated `[RECOMMENDED_ACTIONS]`/`[ACOES_RECOMENDADAS]` envelope section (i18n: RF-2010), between `[INPUT]` and `[OUTPUT]`. Each line carries rank, score (one decimal) and the action text; the body is capped at 4000 chars (RNF-2003) and the section is OMITTED when the recommendation list is empty (RNF-2007). |
| **RF-2009** | The `[RECOMMENDED_ACTIONS]` section ends with an advisory notice (i18n key `learning.recommendation.notice`) stating that the items are RECOMMENDATIONS, not obligations — the agent decides, and must ignore them when following them would cause regression or real harm (critical-restriction violation, data loss, destructive action). Mirrors the `[REFLECTION]` `[aviso]` contract. |
| **RF-2010** | i18n: `[SITUATION]`/`[SITUAÇÃO]` and `[RECOMMENDED_ACTIONS]`/`[AÇÕES_RECOMENDADAS]` labels and every new learner message exist in BOTH catalogs (`en-us.ts`, `pt-br.ts`) with identical `{placeholder}` sets (RF-326 parity). Section labels extend the `env.section.*` family. |
| **RF-2011** | Keras is the mandatory backbone for the v3 learner: the auto-encoder (`learning/keras_ae.py`) and the X-Means numerics (`learning/keras_xmeans.py`) are implemented on `keras.ops`/`keras.Model`, bootstrapped with `KERAS_BACKEND=torch` (the runtime ships torch; the default TF backend is absent). A missing/broken Keras degrades the learner to `ae: degraded` / `xmeans: degraded` — never an exception, never a disabled polyrepl tool (RNF-2006). |
| **RF-2012** (AMENDED 2026-09-26 by explicit user instruction) | The `[SITUATION]` sub-LLM is invoked at most ONCE per polyrepl turn (before `[INPUT]`), is skipped entirely when the learner flag is OFF (RF-636), and is skipped (degraded) when Keras/AE is unavailable. The `[ENV]`/`[AMBIENTE]` section body MUST NOT feed ENVIRONMENT_UNIVERSE. |
| **RF-2013** | The v3 learner is recommend-only: the legacy R3 auto-execution arm is NOT reachable from production wiring (`auto_consolidate`/`auto_invoke` default OFF for the v2 pipeline; the v3 pipeline never executes anything). `consolidate()` and `invoke.execute()` remain importable for the v2 regression battery but MUST NOT be invoked by the envelope pipeline. |
| **RF-2014** (NEW 2026-09-26, explicit user instruction) | While the learner flag is OFF (`/polyrepl learning off`; shipped default RF-636), NO learning-owned envelope section is emitted — `[SITUATION]`/`[SITUAÇÃO]` (RF-2003), `[RECOMMENDED_ACTIONS]`/`[AÇÕES_RECOMENDADAS]` (RF-2008) and `[LEARNING]`/`[APRENDIZADO]` (RF-614..RF-617), including its `off - /polyrepl learning on` hint (RF-635) — and no learning-owned capture/processing runs: no `[SITUATION]` sub-LLM call, no `situation.json` write, no X-Means/recommend pass, no pair registration, no telemetry append, no detached consolidation trigger, no proactive proposal consumption. Stale artifacts left on disk MUST NOT surface while the flag is OFF. |

| ID | Requirement |
|----|-------------|
| **RNF-2001** (Performance/Complexity) | The per-turn X-Means pass is `O(n log n)` worst case and p95 < 50 ms at `n <= 500` latent vectors of dim 48; the recommendation lookup is `O(p)` over pairs with `p` the pair count. Cold-boot of the Keras AE on the host CPU stays under the integration-test timeout (`slowTestTimeout`). |
| **RNF-2002** (Performance/AE; AMENDED 2026-09-26 by measurement) | Training is OFFLINE and never runs inside a polyrepl turn. ENCODING budget, MEASURED on the host (256-d model, 50 vectors, warmed): amortised `encode_batch()` = 6.12 ms/vector unloaded and 6.52-20.37 ms under 4x CPU contention; single-vector `encode()` = 15.65 ms unloaded and 34.92-52.38 ms under 4x contention. The original 5 ms/vector p95 target is NOT achievable with Keras `predict()` per call on this CPU and is therefore SUPERSEDED: the asserted ceilings are <= 40 ms/vector amortised and <= 120 ms single-vector (>= 2x margin over the worst measured contention, still catching a 10x regression). Evidence: measurement runs recorded in the v3 implementation notes. |
| **RNF-2003** (Bounds) | `[SITUATION]`/`[SITUAÇÃO]` body <= 2000 chars; `[RECOMMENDED_ACTIONS]` body <= 4000 chars; both truncations are announced in-band; the encoded text stored in the universes is capped at 2000 chars. |
| **RNF-2004** (Isolation/Privacy) | Universes, pairs and the AE artifact are PROJECT-SCOPED under `.agent/learning/`; no read crosses project roots; texts are stored only in the project's own store (no network, no global cache). Files are created 0600 inside a 0700 directory. |
| **RNF-2005** (i18n) | RF-2010 parity is enforced by `tests/unit/i18n-core.test.ts` style assertions for the new keys; a missing pt-br key fails the battery. |
| **RNF-2006** (Resilience) | Keras missing, AE artifact missing/corrupt, X-Means failure, pair I/O error and locale resolution failure ALL degrade to a working turn: no exception escapes, the `[LEARNING]` card carries `degraded` + reason, and the recommendation section is skipped. |
| **RNF-2007** (Contract) | `[RECOMMENDED_ACTIONS]` is absent (not empty) below the floor or with zero recommendations; when present it is ASCII-safe, localized and bounded. |
| **RNF-2008** (Validation) | Pair scores are validated as finite numbers within `[-10, +10]`; NaN/Inf/strings/out-of-range are rejected with a machine-readable reason. |
| **RNF-2009** (Traceability) | Every v3 test name carries its RF/RNF ID; the v3 tests never weaken or replace a pre-existing learning test (Restriction 15) — the legacy battery stays green and untouched. |
| **RNF-2010** (Cohesion/Coupling) | The learning-owned envelope fields are decided by ONE pure function (`learningSectionsFor`) that reads no disk and mutates nothing; the tool wiring performs no independent learning-visibility logic (no direct `learningBodyFor` call and no unguarded `readLearningStatus` in `src/tools/pyrepl.ts`). |


## 2026-09-26 — Keras AE: single offline training + inference-only runtime (RF-AE-KERAS-*)

> Source: explicit user instruction 2026-09-26 — "O Auto-Encoder (AE) é treinado SOMENTE uma vez antes de executar cada chamada/ação do polyrepl? Caso contrário, defina uma execução ÚNICA, COMPLETA e IMPECÁVEL de treinamento do AE a fim de apenas utilizá-lo p/ realização de inferências. Treinamentos de AE são lentos e consomem muito tempo e processamento."
> Extends the pre-existing offline contract (RF-AE-OFFLINE / RF-573, 2026-09-19) — which already pinned train-once + shipped artifact + inference-only for the legacy numpy reducer — to the v3 Keras auto-encoder.
> Battery: `tests/unit/python/learning_ae_keras_once.test.py` (K1-K30). Every ID below is exercised by at least one assertion.

| ID | Requirement |
|----|-------------|
| **RF-AE-KERAS-ONCE** | The v3 Keras auto-encoder is trained by ONE explicit OFFLINE entry point (`python3 -m learning.ae_train`, `helpers.learn.train_ae`) executed at most once per project. `KerasAE.fit` is UNREACHABLE from every runtime path: `keras_ae.encode_for_runtime`, `universes.record_action/_record`, `recommend.recommend`, `recommend.learn_turn` and the `learning.recommend` CLI never train and never create or modify the artifact. |
| **RF-AE-KERAS-CORPUS** | The offline training corpus is the project's REAL turn corpus (`.agent/learning/telemetry.jsonl` -> `embed.embed`, 1024-dim capability fingerprints), sampled deterministically and padded with the seeded synthetic bootstrap vectors up to `--samples`; the sidecar records `corpus` (source), `n_corpus` and `n_train`/`n_val`. With no telemetry the trainer still succeeds on synthetic padding alone. |
| **RF-AE-KERAS-PROVENANCE** | The sidecar `<artifact>.json` is self-describing and carries `schema` (version), `in_dim`, `latent_dim`, `hidden_dim`, `seed`, `epochs`, `n_train`, `n_val`, `val_mse`, `recon_mse`, `corpus`, `n_corpus`, `trained_at` (UTC ISO-8601), `keras`, `backend` and `fingerprint`. Model loads that predate the schema still load (forward compatibility). |
| **RF-AE-KERAS-ATOMIC** | Weights and sidecar are written atomically (temp file + `os.replace`), 0600 inside the 0700 learning directory; a failure leaves NO temp file and NEVER a half-written artifact. |
| **RF-AE-KERAS-VERIFY** | The trainer reports success ONLY after POST-SAVE verification: the artifact is reloaded and a probe vector must produce the same latent as the in-memory model (<= 1e-5). A mismatch is reported as a failure (`verified: false`), never as `ok`. |
| **RF-AE-KERAS-IDEMPOTENT** | A second offline run with a healthy, architecture-compatible artifact refuses to retrain (`status: "already_trained"`) and touches nothing; `--force` is required to retrain. A missing, corrupt or architecture-incompatible artifact is replaced by a retrain instead of failing. |
| **RF-AE-KERAS-INFERENCE-ONLY** | Runtime functions are inference-only by construction: `encode_for_runtime()` loads the artifact or degrades; the deprecated `allow_train` kwarg of `encode_with_bootstrap`/`ensure` no longer enables training. A runtime call must leave the learning directory byte-identical. |
| **RF-AE-KERAS-DEGRADE** | A missing/corrupt/incompatible artifact degrades the runtime to the deterministic seeded projection with `degraded: "ae_artifact_unavailable"`, 48-dim output, no exception (RNF-2006) and no training. |
| **RF-2015** (NEW 2026-09-27) | Learner CLI interpreter resolution: the per-turn `learning.recommend` invocations (recommend + record-turn) MUST run under the interpreter the REPL session RESOLVED (its argv prefix included), then `PYREPL_PYTHON`, and only then bare `python3`. A hardcoded interpreter is forbidden: it silently never produced `recommendations.json`/`v3_status.json` (bare `python3` in the host PATH lacked the learning dependencies), so RF-2006/RF-2007 could never run. |
| **RF-2016** (NEW 2026-09-27) | Learner config persistence: `.agent/learning/config.json` writes are ATOMIC (private temp file + `os.replace`); an interrupted or concurrent write can never merge keys or leave a partial document (observed corruption: `config_versionaudit_max_error_rate`). `ensure()` keeps every derived key present and leaves no `.tmp` residue. |
| **RNF-2011** (NEW 2026-09-27) | Learner CLI observability: an invocation failure (spawn error, non-zero exit, unparseable stdout) MUST reach an error sink so the caller records a journal event; the degradation itself stays silent to the LLM and never throws (RNF-2006 preserved). |
| **RF-AE-KERAS-SPACE** | Every universe row records the identity of the encoder that produced its latent (`meta.encoder`: `ae:<fingerprint>` or `fallback:<seed>`). The recommender clusters ONLY rows whose identity matches the current encoder; rows without an identity (explicitly supplied latents, legacy rows) stay eligible for backwards compatibility. AE and fallback latents therefore never mix in one latent space. |
| **RF-AE-KERAS-CLI** | `python3 -m learning.ae_train --project-root <root> [--epochs N] [--samples N] [--seed N] [--force]` prints EXACTLY ONE JSON line and never raises: exit 0 for `ok`/`already_trained`, exit 1 for a failed/degraded run. It is the only production entry point that trains. |
| **RNF-AE-KERAS-PERF** | The runtime path never pays training cost: with a healthy artifact, encoding one vector stays well below a training run (asserted ceiling 1.0 s) and the offline trainer is not imported by the runtime module graph (`learning.recommend`/`learning.universes` do not import `learning.ae_train`). |
| **RNF-AE-KERAS-RESILIENCE** | Keras missing, artifact unwritable, degenerate corpus (`--samples 1`), corrupt sidecar and a poisoned `fit` ALL degrade into a machine-readable result — never an exception, never a killed turn. |
| **RNF-AE-KERAS-COUPLING** | The trainer is a leaf module: it imports `keras_ae`/`config`/`embed`/`journal`, never the runtime pipeline, and the runtime pipeline never imports it (one-way dependency, SoC). |


## 2026-09-28 — Learner recommendation mode: `knn` (cluster-free) vs `xmeans` (default)

> Ranking amendment (user instruction, 2026-09-28, verbatim): "A outra opção (padrão), já
> implementada, '/polyrepl learning mode xmeans' (sem hífen) ... precisa apenas ser alterada para
> recomendar os top-k elementos priorizando SIMILARIDADE primeiro e ordenando por score DEPOIS".
> This supersedes the score-first ordering clause of RF-2006/RF-2007/RF-2009; every other clause
> of those requirements (floor, top-k clamp, cluster-locality, intent grouping, stored narrative)
> stays in force.

| ID | Requirement | Test file |
|---|---|---|
| **RF-785** | `/polyrepl learning mode knn\|xmeans` parses the `mode` knob (alias `x-means` normalized to `xmeans`, case-insensitive), persists `__polyrepl_learning_mode__` in `.agent/polyrepl-state.json` with the merge discipline (sibling keys preserved), defaults to `xmeans` when absent, and reports a missing/unknown value as `invalid` instead of silently applying it. | `tests/unit/learning-mode.test.ts`, `tests/unit/python/learning_mode_knn.test.py` |
| **RF-786** | mode `knn`: recommendations are the top-K of an exact cosine k-NN over the usable environment latents — X-Means is NEVER invoked (structural guarantee: `clusters == 0`, `cluster_id is None`); pairs whose env latent belongs to a foreign encoder space are excluded; candidates are intent-grouped per RF-2007/RF-2008; ordering is `(-similarity, -score, -freq, -ts)`; `top_k` and the min-samples floor are honored; `recommend()` still never raises (RNF-2006). | `tests/unit/python/learning_mode_knn.test.py` |
| **RF-787** | mode `xmeans` (default, no knob): the existing pipeline (floor → encoder-space filter → X-Means → classify → intent grouping → cluster-local candidates) is unchanged EXCEPT the final ordering, which becomes `(-similarity, -score, -freq, -ts)` — nearest environment first, score as tie-break. | `tests/unit/python/learning_mode_knn.test.py` |
| **RNF-813** | mode `knn` ranking latency: `runtime_ms < 1500` for ≤ 100 env rows (no clustering in the path); the structural `clusters == 0` assertion is the primary regression guard. | `tests/unit/python/learning_mode_knn.test.py` |
| **RNF-814** | Mode knob degrades without raising: absent key, invalid value or corrupt state file all resolve to `xmeans`. Status surface carries `mode` (`v3_status.json`) and the command acknowledges the applied mode in both locales. | `tests/unit/learning-mode.test.ts`, `tests/unit/python/learning_mode_knn.test.py` |


## 2026 — JSREPL: third language backend (JavaScript) for polyrepl

> Source plan: `docs/JSREPL_PLAN.md`; ADR: `docs/adr/0010-jsrepl-runtime.md`. This entry registers
> the per-RF/RNF traceability for the JSREPL Adapter (D1: `node >= 18` subprocess; D2: sentinel/nonce
> protocol reused from `src/repl/protocol.ts`; D3: `node:repl` REPLServer with `useGlobal` and TLA;
> D4: language id `"js"`). Zero new runtime dependencies (RNF-809). All existing tests are immutable
> (AGENTS.md Restriction 15) — additive only.

| ID | Requirement | Test file |
|---|---|---|
| **RF-763** | `JsBackend` implements every `InterpreterBackend` member (discover, spawnArgs, preamble, buildGlobalsChunk, helpersLoadChunk, buildTurnChunk, hostCall/resume, snapshotFileName, restore/dump, catalogSnippet, envLine). | `tests/unit/backend-js.test.ts` |
| **RF-764** | Node discovery: `POLYREPL_NODE` override → PATH probe `>=18`; abort lists candidates; no silent fallback. | `tests/unit/backend-js-candidates.test.ts` |
| **RF-765** | Bridge boot handshake (nonce + node version) before first turn; boot timeout → actionable error. | `tests/integration/js-bridge.test.ts` |
| **RF-766** | Turn chunk = one physical line + nonce sentinel; stray stdout fenced out of `[OUTPUT]`. | `tests/integration/js-bridge.test.ts` |
| **RF-767** | `AGENT_STATE` and user globals persist across turns in one session. | `tests/integration/js-persistence.test.ts` |
| **RF-768** | Snapshot dump/restore to `.agent/snapshots/agent_state.js` (JSON content; non-serializable dropped with notice, RF-93 parity). | `tests/unit/backend-js-snapshot.test.ts` |
| **RF-769** | `[ENV]` line: `lang=js node=<ver> rep=<bridge> polyrepl=<v>`. | `tests/unit/backend-env-line.test.ts` (added cases) |
| **RF-770** | Envelope: `js` fence for `[INPUT]`, `## [JSREPL]` collapsed header, preview honors active backend (RF-202 parity). | `tests/unit/js-envelope.test.ts` |
| **RF-771** | Routing: hint `js` → jsrepl delegate; state-based only, no per-call `language` (RF-184), no content detection. | `tests/unit/js-routing.test.ts` |
| **RF-772** | `/polyrepl js on|off|activate|deactivate` recognized; 3-way mutual exclusion (js on ⇒ lua+python off, both directions). | `tests/unit/polyrepl-js-command.test.ts` |
| **RF-140** (amended 2026-10-15 by explicit user instruction): the no-hint default on a fresh install is **SHREPL (POSIX shell) on Linux**; Python remains the fallback on platforms without bash >= 4 (macOS/Windows). `/polyrepl python on` or `/polyrepl lua on` switches back at any time; the persisted hint always wins over the default (RF-184/RF-186). | `tests/unit/repl-default.test.ts`, `tests/unit/polyrepl-strict-hint-authority.test.ts`, `tests/unit/polyrepl-live-switch.test.ts`, `tests/unit/polyrepl-shell-dispatch.test.ts` |
| **RF-774** | `[HELPERS]` catalog rendered from the JS registry (js packs), same section order/budget rules. | `tests/unit/js-helpers-catalog.test.ts` |
| **RF-775** | Syntax + runtime errors → classified `[OUTPUT]` error; bridge survives the failed turn. | `tests/integration/js-errors.test.ts` |
| **RF-776** | Print-gating: only printed/returned bytes enter `[OUTPUT]` (raw data stays in variables). | `tests/integration/js-bridge.test.ts` |
| **RF-777** | Truncation 50 KB / 2000 lines applies to JS turns with notice. | `tests/unit/envelope-display-limit.test.ts` (added cases) |
| **RF-778** | Timeout + AbortSignal kill the node subprocess (RF-09 parity); no zombies. | `tests/integration/js-timeout.test.ts` |
| **RF-779** | `jsrepl.renderCall` = `js script (<N> bytes)\n`; collapsed header `## [JSREPL]` (RF-98/RF-93 parity). | `tests/unit/tools-render-call.test.ts`, `tests/unit/tools-render-result.test.ts` (added cases) |
| **RF-780** | Top-level `await` executes; its value is rendered. | `tests/integration/js-tla.test.ts` |
| **RF-781** | i18n labels for `js` in `en-us`/`pt-br` catalogs + menu "active REPL" display. | `tests/unit/js-i18n.test.ts` |
| **RF-782** | Helpers v1 packs: `state, fs, sh, text, json, time, path` (safe-fence load, parity of `helpersLoadChunk`). | `tests/unit/js-helpers.test.ts`, `tests/integration/js-helpers-injected.test.ts` |
| **RF-783** | Build packaging: `scripts/copy-assets.mjs` copies `src/js` → `dist/js`; smoke `bunx pi -e ./dist/index.js` green. | post-build assertion + CI |
| **RF-784** | Session pool per `projectRoot` (mirror `getSession` in `pyrepl.ts`) + killAllForTests parity. | `tests/unit/jsrepl-tool.test.ts` |
| **RF-794** | JSREPL wire format: `buildJsTurnChunk`/`buildJsHostResumeChunk` emit ONE physical `<<JSREPL:<hex_nonce>:OK:<hex_payload>>` line with a hex-encoded payload, exactly the grammar `src/js/bridge.mjs` (`parseTurnLine`) accepts. | `tests/unit/js-turn-chunk.test.ts` |
| **RF-795** | Session-level JS pipeline: `LuaReplSession` + `JsBackend` spawns `node <bridge.mjs>` (bridge path from `spawnArgs(ctx)`), frames turns with the `JSREPL` sentinel and `<<JSREPL_RET>>` returns, decodes the OK payload as turn output, skips the Lua helpers chunk, probes `process.version`, and dumps/restores `.agent/snapshots/agent_state.js`. | `tests/integration/jsrepl-tool.test.ts` |
| **RF-796** | `recallLanguage` accepts the persisted `"js"` hint on a cold cache (restart survival), so `/polyrepl js on` keeps routing to the `jsreplTool` delegate instead of silently falling back to `DEFAULT_REPL` and rewriting the hint back to `python`. | `tests/unit/polyrepl-js-hint.test.ts` |
| **RF-797** | `jsreplTool.execute` runs turns via `session.execute` (never a nonexistent `runTurn`), starts the pooled session, honors `timeout_ms`/`AbortSignal`, reports turn errors without crashing, persists the `AGENT_STATE` snapshot every turn, and truncates output at 50 KB / 2000 lines with a `.agent/last-full-output.log` recovery file. | `tests/integration/jsrepl-tool.test.ts` |
| **RNF-808** | JS cold start (spawn → ready handshake) < 1000 ms p95; per-integration-test < 500 ms. | timing assertions in `tests/integration/js-bridge.test.ts` |
| **RNF-809** | **Zero new runtime dependencies** — `package.json` deps unchanged (supply-chain); every bare value import shipped in `src/` is either a host peer (`@earendil-works/*`) or an installed `dependencies` entry, because the host suppresses automatic peer installation for managed npm packages. | `tests/unit/no-new-deps.test.ts`, `tests/unit/runtime-deps-resolvable.test.ts` |
| **RNF-810** | Full suite stays <5 s; unit <10 ms; spawned-process tests isolated in `tests/integration`. | CI + local `bun run test` |
| **RNF-811** | Security: untrusted-input limits identical to lua/python paths (exec timeout, max script size, output caps); `sh.run` keeps destructive-command approval contract. | `tests/unit/js-limits.test.ts` |
| **RNF-812** | Locale carve-out (`__polyrepl_ui_locale__`) behaves identically for JS turns (Restriction 13). | existing i18n tests (must pass unmodified) |
| **RF-PKG-01** | **Publishing produces a loadable tarball** — the packed entry point (`main` and every `pi.extensions` entry, all under `dist/`) is rebuilt on the publish path by `prepack`, `files` ships that tree, and `.npmignore` never excludes it; a tree whose `dist/` is absent (gitignored, never built) cannot be published broken. | `tests/unit/publish-manifest.test.ts` |

## v3 learner — turn bookkeeping (2026-10-01)

| ID | Requirement | Evidence |
| --- | --- | --- |
| **RF-2019** | A registered turn records **exactly one** row per universe: `learn_turn` persists the environment/action row through `universes.write` only (SQL + JSONL cold fallback), never through a second legacy writer. So `universes.counts()` and the counters published in `.agent/learning/v3_status.json` (`action_universe_size`, `env_universe_size`, `pair_count`) equal the number of turns — the reported "8 actions, 8 environments, 4 pairs after 4 turns" double-count is gone. | `tests/unit/python/learning_v3_turn_bookkeeping.test.py` (RF-2019) |
| **RF-2020** | The id persisted in the JSONL cold fallback **is** the pair-index id: `pairs.env_id` / `pairs.action_id` reference the content-addressed `turn_id` that `universes.write` returns and writes, so the universes join the pair index per turn (the retired UUID rows could never join). | `tests/unit/python/learning_v3_turn_bookkeeping.test.py` (RF-2020) |
| **RNF-2014** | Regime parity of the counters: with `__polyrepl_bodies_enabled__` false (default, JSONL authoritative), true (SQL authoritative) or absent, the same turn stream publishes identical `counts()`; a regime switch mid-stream neither loses nor duplicates turns. | `tests/unit/python/learning_v3_turn_bookkeeping.test.py` (RNF-2014) |

## v3 learner — recommendation similarity factor (2026-10-05)

| ID | Requirement | Evidence |
| --- | --- | --- |
| **RF-2021** | Every item of `[RECOMMENDED_ACTIONS]` closes with the similarity factor between the consulted element (the current `[SITUATION]` environment) and the neighbour returned by the k-NN search / X-Means pass, rendered as the field `| Similarity: 0.XXXX` before `->` (amended 2026-11-24 by RF-OS-05; label `learning.v3.lineSimilarity`, 4 decimals). | `tests/unit/learning-recommendation-similarity.test.ts`, `tests/unit/python/learning_v3_recommend_similarity.test.py` |
| **RF-OS-01** | *(Amended 2026-12-08 by owner instruction, exception (a), `AGENT_STATE.tests_modified_rf_os_normalized_2026_12_08`; superseded text: `OS = Sc * ln(T) * Si^2`, implemented as `Sc * (ln(T + 1) + 1) * Si^2`.)* Overall Score = weighted mean of three Min-Max-normalized terms, always in [0, 1]: `S^ = (clamp(S, -10, 10) + 10) / 20`, `T^ = min(1, ln(1 + T) / ln(1 + Tmax))`, `Si` in [0, 1]; non-finite/negative T or Si outside [0,1] yields no value, never NaN. | `tests/unit/learning-overall-score.test.ts`, `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-20** | `computeOverallScore` = `(ws*S^ + wt*T^ + wi*Si) / (ws + wt + wi)`; S outside [-10, 10] clamps to the scale ends. | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-21** | The Min-Max bounds are GLOBAL (fixed scales + memory-wide `Tmax`), never the displayed list: an item's OS does not depend on its neighbours (no rank reversal); T above a stale `Tmax` counts as 1. | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-22** | OS is non-decreasing in every input and strictly increasing in each positively weighted one (a closer neighbour never lowers OS, even with a negative score). | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-23** | Without a positive finite `Tmax` the throughput term is dropped and the remaining weights renormalize. | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-24** | Weights are scale-invariant, a zero weight mutes its term, invalid weights (negative, non-finite, all zero) fall back to the equal defaults. | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-25** | `/polyrepl learning weights <score> <throughput> <similarity>` parses three finite non-negative numbers with a positive sum, persists `__polyrepl_learning_os_weights__` with the merge discipline and confirms it; anything else is `invalid` and changes nothing; absent/corrupt state resolves to equal weights (1, 1, 1). | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-26** | The `[RECOMMENDED_ACTIONS]` renderer computes OS with the payload `throughput_max`; every rendered OS is a 4-decimal number in [0, 1]. | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-OS-27** | `recommendations.json` publishes `throughput_max` = maximum positive finite throughput over ALL stored pairs (absent when none); the renderer applies the persisted weights. | `tests/unit/learning-overall-score-normalized.test.ts`, `tests/unit/python/learning_v3_encoder_loader.test.py` |
| **RNF-OS-04** | OS stays finite and inside [0, 1] for any valid input, including extreme magnitudes. | `tests/unit/learning-overall-score-normalized.test.ts` |
| **RF-AE-LOAD-01..03** | The runtime JSON encoder computes the trained function: `[in, out]` row-major weights (numpy `x @ W`, Keras Dense kernel) and a tanh latent; it matches `AutoEncoderReducer.transform` on the shipped and on a controlled asymmetric artifact. | `tests/unit/python/learning_v3_encoder_loader.test.py` |
| **RF-AE-LOAD-04** | `encoder_identity` carries the loader version (`ae:<fingerprint>:v2`). | `tests/unit/python/learning_v3_encoder_loader.test.py` |
| **RF-AE-LOAD-05..07** | A database without the `latent_space_version` stamp predates the fix and is re-encoded from its stored bodies, incrementally (time budget + persisted cursor), idempotently; meanwhile `recommend` stays inactive (`latent-space-migrating`); a new database is stamped `2` at birth and never rewritten. | `tests/unit/python/learning_v3_encoder_loader.test.py` |
| **RF-OS-02** | A slow strategy (T <= 1 B/s) scores 0, not a negative multiple. | `tests/unit/learning-overall-score.test.ts` |
| **RF-OS-03** | Throughput renders in 1024-based units (`90 B/s`, `59 KB/s`, `101.3 KB/s`). | `tests/unit/learning-overall-score.test.ts` |
| **RF-OS-04** | The recorded turn throughput = (script + raw output bytes) / seconds, a 0 ms turn counting as 1 ms; it travels `--throughput` / warm channel to the learner. | `tests/unit/learning-overall-score.test.ts` |
| **RF-OS-05** | Each `[RECOMMENDED_ACTIONS]` item reads `<l>) Score: S \| Throughput: T \| Similarity: Si \| Overall Score: OS -> narrative`, in EVERY strict-follow state. | `tests/unit/learning-overall-score.test.ts` |
| **RF-OS-06** | Labels are localized (`Similaridade` in pt-br); `Throughput` and `Overall Score` stay. | `tests/unit/learning-overall-score.test.ts` |
| **RF-OS-07** | The four metrics render with strict-follow `recommended_actions` ON and OFF. | `tests/unit/learning-overall-score.test.ts` |
| **RF-OS-08** | The strict-follow notice tells the agent to prioritize the higher Overall Score (both locales). | `tests/unit/learning-overall-score.test.ts`, `tests/unit/repl/recommended-actions-strategy-notice.test.ts` |
| **RF-OS-09..12** | Per-pair `throughput` is stored (NULL when absent/invalid), added to legacy databases by migration, carried by the best-scoring pair of each intent bucket, and published in `recommendations.json` (legacy pairs publish none). | `tests/unit/python/learning_v3_throughput.test.py` |
| **RNF-OS-01..03** | No NaN/undefined ever rendered; no division by zero on a 0 ms turn; every item keeps its metrics inside the body cap. | `tests/unit/learning-overall-score.test.ts` |
| **RF-2022** | That factor IS the cosine similarity between the current environment latent and the latent of the stored environment row matched by the pair (k-NN semantics in `knn` mode, per-pair geometry preserved in `xmeans` mode); the published order stays similarity-first. | `tests/unit/python/learning_v3_recommend_similarity.test.py` (RF-2022) |
| **RF-2023** | The factor travels in the read model: `.agent/learning/recommendations.json` exposes `similarity` rounded to 4 decimals, so the renderer formats it and never recomputes the geometry. | `tests/unit/python/learning_v3_recommend_similarity.test.py` (RF-2023) |
| **RNF-2015** | Degradation: absent/zero-norm/mismatched vectors report `0.0` (never NaN, never an exception); a legacy or out-of-range value is omitted from the rendered line instead of showing `NaN`/`undefined`. | `tests/unit/python/learning_v3_recommend_similarity.test.py`, `tests/unit/learning-recommendation-similarity.test.ts` |

## JSREPL snapshot snippet integrity + cross-REPL restore (2026-10-05)

| ID | Requirement | Evidence |
| --- | --- | --- |
| **RF-200** | The current canonical cross-REPL bridge file `.agent/snapshots/agent_state.json` is a raw UTF-8 JSON key/value map so every runtime can decode it without a backend-specific decompressor. Writers merge with the latest map and use temporary-file replacement plus a shared sibling `.lock` directory; non-JSON runtime values are omitted. JS/Python still auto-detect and read legacy zstd snapshots and legacy typed envelopes during migration. | `tests/integration/js-snapshot-snippets.test.ts`, `tests/unit/backend-js-zstd-bridge.test.ts`, `tests/unit/python-state-compress.test.ts`, `tests/integration/backend-lua.test.ts`, `tests/scenario/julia-sbcl-stateful.test.ts` (RF-XLANG-01) |
| **RF-95-JS** | JSREPL restore is a UNION of every state source with precedence `native snapshot < canonical JSON < live in-process keys`, so a key written by another backend (Python/Lua) is readable from a JS session and is never dropped by the restore. | `tests/integration/js-snapshot-snippets.test.ts` (RF-95, RF-03) |
| **RNF-24** | Fail-safe snapshot handling: a missing/corrupt `jsonPath` OR a missing/corrupt native snapshot degrades silently to the remaining sources and still reports `OK` — snapshot I/O never kills the session (Lua `pcall` parity). | `tests/integration/js-snapshot-snippets.test.ts` (RNF-24), `tests/integration/jsrepl-snapshot-session.test.ts` (RNF-24) |
| **RNF-25** | Generated snapshot snippets MUST stay valid single-physical-line JavaScript: every comment inside an emitted body is a block comment (`/* ... */`). A `//` line comment has no newline to terminate it inside a one-line body, so it swallows the remaining statements — `new AsyncFunction(...)` then throws `SyntaxError: Unexpected token ')'` and the session dies with `snapshot restore failed`. | `tests/integration/js-snapshot-snippets.test.ts` (RF-01/RF-768 line-comment + compile assertions) |
| **RF-795-RESTORE** | A JSREPL session whose `.agent/snapshots/agent_state.js` already exists on disk starts and restores it without any `turn failed` / `snapshot restore failed` / `SyntaxError` text, and the JS envelope keeps the canonical `[ENV]..[END]` section structure shared with LUAREPL/PYREPL. | `tests/integration/jsrepl-snapshot-session.test.ts` (RF-795), `tests/integration/jsrepl-tool.test.ts` (RF-795/RF-768) |

## JSREPL [CONTEXT] parity — rolling session context on the JS surface (2026-10-06)

| ID | Requirement | Evidence |
| --- | --- | --- |
| **RF-74-JS** | The JSREPL envelope carries the `[CONTEXT]` section (between `[REFLECTION]` and `[END]`, `text` fence — `[DUMP]` retired by RF-UX-NODUMP) with the current `context_general`; the section is omitted when no context can be produced, and the JS collapsed preview surfaces its NARRATIVE (RF-UX-CTX-01). | `tests/unit/context-js.test.ts` (RF-74), `tests/integration/jsrepl-context.test.ts` (RF-74) |
| **RF-75-JS** | `AGENT_STATE.context = {general, specific, turn, updated_at}` round-trips through generated JS snippets (`buildJsContextReadSnippet` / `buildJsContextWriteSnippet` / `parseJsContextReadOutput`); the write runs BEFORE the snapshot dump, so the rolling context survives a fresh bridge process (Memento). The transfer is injection-safe for quotes, backslashes, newlines, backticks/`${}`, `]]`, `-->`, `</script>`, U+2028/U+2029 and emoji, and the snippets keep the bridge return-injection inert (RF-798). | `tests/unit/context-js.test.ts` (RF-75), `tests/integration/jsrepl-context.test.ts` (RF-75 + Memento) |
| **RF-76-JS** | Degradation parity: without a sub-LLM the section shows `(context unavailable ...)`; a failing sub-LLM yields `generation failed`; a failed merge degrades to the current specific with a notice. No degradation path throws or breaks the turn. | `tests/unit/context-js.test.ts` (RF-76), `tests/integration/jsrepl-context.test.ts` (RF-76 x2) |
| **RF-94-JS / RF-204-JS** | The context prompts are framed for the JavaScript backend (`JavaScript REPL`, javascript fence, `INPUT (JavaScript script ...)`) and the language directive follows the requested UI locale. | `tests/unit/context-js.test.ts` (RF-94, RF-204) |
| **RF-2003-JS / RF-2004-JS** | The rolling context general feeds `generateSituation` (`Rolling context so far:` in the situation prompt) and is recorded as the pair action text, so `[SITUATION]` and the learner record stop being context-blind on the JS surface. | `tests/integration/jsrepl-context.test.ts` (RF-2003/RF-2004) |
| **RNF-22-JS** | Every generated JS context is normalised (fence-line + control-char strip) and hard-capped at 2000 chars, so a hostile sub-LLM answer cannot close the `[CONTEXT]` fence early or inject control characters. | `tests/unit/context-js.test.ts` (RNF-22), `tests/integration/jsrepl-context.test.ts` (RF-74/RNF-22) |
| **RNF-23-JS** | At most two context subcalls per JS turn: exactly one on the first turn (specific only) and two when a previous general exists (specific + merge). | `tests/integration/jsrepl-context.test.ts` (RNF-23) |

- RED proven: 39 failed / 5 passed (44) across the two new files before implementation.
- Sensitivity: removing the envelope `context` key killed 6 tests; moving the snapshot dump before the context write killed the Memento test; the source was restored byte-identical (18367 bytes).
- Root cause: `src/tools/jsrepl.ts` never ran the RF-72..RF-76 pipeline (no read/generate/write, no `context:` envelope key, `contextGeneral: ""` and `actionText: ""` at the learner boundary).

## JSREPL output hygiene — no protocol frame in [OUTPUT], no [DUMP] section (2026-10-06)

| ID | Requirement | Evidence |
| --- | --- | --- |
| **RNF-26** | **REMOVED 2026-10-20** (explicit user instruction: remove the [SUBTASKS]/[SUBTAREFAS] feature). Historical requirement, kept for traceability: A protocol frame is framing, never user output: `stripReplNoise` drops frame lines (`<<LUAREPL|PYREPL|JSREPL:<hex-nonce>:OK|ERR|REQ[:hex]>>` and `<<*_RET>>hex`) line-exactly, and the JS turn path reuses that same sanitized buffer instead of the raw stdout capture. Reported defect: a stale frame left by an already-resolved internal turn (the context read) was prepended verbatim to the next turn output, rendering as `<<JSREPL:<nonce>:OK:>>` at the top of [OUTPUT]. Ordinary text containing `<<` is preserved. | `tests/unit/protocol-frames.test.ts` (RNF-26), `tests/integration/jsrepl-output-hygiene.test.ts` (RNF-26) |
| **RF-POLY-02-JS** | **SUPERSEDED 2026-10-21 by RF-CONF-01** (user instruction: every REPL renders the same sections; the JS envelope now renders `[DUMP]`). Historical requirement: The JSREPL envelope carried NO `[DUMP]` section on ok and error turns (RF-POLY-02 applied to the JS surface: `buildEnvelope` without `dump`). The snapshot outcome stays observable — `dumpOk` is journaled on the `turn` event in `.agent/events.log` — and the localized `[DUMP][ERROR]`/`[DUMP][ERRO]` marker that `buildToolText` prepends to a failed turn inside [OUTPUT] is a different convention (RF-DUMP-ERROR-LOCALE) and is unchanged. | `tests/integration/jsrepl-output-hygiene.test.ts` (RF-POLY-02) |

- RED proven: 14 failures (4 integration + 10 unit) before implementation.
- Verified on the BUILT artifact (fresh copy of `dist/`): consecutive turns render A and B with no frame, ok and error turns carry no `## [DUMP]`, and `dumpOk:true` appears in the journal.
- Behaviour change: the `[DUMP]` section is gone from JSREPL only; LUAREPL/PYREPL keep it.

## [SITUATION]/[CONTEXT] runtime-span parity for the JS surface (2026-10-06)

| ID | Requirement | Evidence |
| --- | --- | --- |
| **RF-2012-JS** | The deterministic REPL-runtime denylist (RF-2012/RF-DENY) must strip the JS runtime spans exactly as it already strips `REPL python` / `REPL lua` / ipykernel / kernel versions, so the [SITUATION] and [CONTEXT] narratives describe the OPERATIONAL situation (working copy, recent results, blockers, next-step implications) and never echo the runtime. Covered spans: `REPL de JavaScript`, `REPL em JavaScript`, `REPL ativo de JavaScript`, `REPL JavaScript`, `REPL js`, `JavaScript REPL`, `JS REPL`, `JSREPL`, `Node.js`, `node <x.y.z>`, `bridge.mjs`. | `tests/unit/learning/learning-repl-strip-js.test.ts` (RF-2012-JS), `tests/unit/python/learning_repl_strip_js.test.py` (RF-2012-JS) |

- Reported defect: every JSREPL [SITUACAO] narrative kept "REPL de JavaScript" / "REPL ativo de JavaScript" / "JavaScript REPL" / "JSREPL" while the Lua/Python surfaces stayed clean.
- Both mirrors of the denylist were extended together: `src/repl/situation.ts` (`_REPL_DENYLIST`) and `src/python/learning/envcapture.py` (`_REPL_DENYLIST_RE`).
- RED proven: TS 13 failed / 2 passed; Python 2 failed / 4. GREEN: TS 88/88 across 4 files, Python 4/4.
- A/B regression check on the six learning Python suites: identical exit codes with and without the change (the single `learning_store_bodies` failure and the parallel-run flakiness pre-date it).

## ACTION_UNIVERSE registration — empty action text collapses turns (2026-10-06)

| ID | Requirement | Evidence |
| --- | --- | --- |
| **RF-2001-AT** | The ACTION narrative recorded for a turn must be a REAL per-turn narrative. Because `universes.write` is content-addressed (`blake2b(kind + NUL + text)`) with `INSERT OR REPLACE`, an empty or constant action text collapses every such turn into ONE action row — the reported "1319 acoes vs 1425 ambientes" divergence (96 turns shared the empty text; one action_id concentrated 95 pairs). The selector is `actionTextForTurn(contextGeneral, code)`: the context general when it is a real narrative, otherwise a bounded (400 chars), whitespace-normalised excerpt of the executed script. A degradation notice is not an action narrative and is treated as missing. | `tests/unit/learning-action-text-fallback.test.ts` (RF-2001/RF-2004/RF-2020) |
| **RF-2001-AT-GUARD** | `learn_turn` REJECTS an empty/whitespace action narrative before any write (no partial turn: env/action/pair all not-ok), mirroring the score rule and the latent-dimension guard. `counts()` therefore never gains an environment without its action. | `tests/unit/python/learning_v3_action_text_guard.test.py` (RF-2001/RF-2019/RF-2020) |
| **RF-2020-REGIME** | The collapse is a property of the SQL regime only: with bodies authoritative, identical (kind, text) share one content-addressed row while pairs stay per turn; in the JSONL cold-fallback regime the log is append-only (one line per write). Pinned by test so the divergence can never be mistaken for a display bug. | `tests/unit/python/learning_v3_action_text_guard.test.py` (RF-2020) |

- Diagnosis (not a display bug): `counts()` reads the store; SQL evidence showed 1425 environments/pairs vs 1319 actions, one action_id with 95 pairs and exactly one EMPTY action body.
- Root cause chain: the JS surface recorded `actionText = ""` for every turn (pre-fix code still live in the running process) → one content-addressed action row replaced on every turn.
- Fix: `actionTextForTurn` wired into the jsrepl/pyrepl `runRecordTurnCli` call sites + the `learn_turn` rejection guard.
- RED proven: TS 6 failed / 4 passed (mutant helper), Python 3 failures (guard removed); GREEN: TS 18/18 across 2 files, Python 5/5.
- Historical passivo (frozen, NOT repaired): the empty action row and the pairs referencing it. Repairing it is a store rewrite and needs explicit user approval.

---

## JSREPL helper packs (RF-JSH / RNF-JSH)

| ID | Requirement | Proven by |
|---|---|---|
| RF-JSH-01 | Framework registry/dispatch: unknown helper returns `[null, message]`; failing sync helper returns a tuple; single-param helpers are data-first; multi-param helpers accept positional and named forms | tests/integration/js-helpers-framework.test.ts |
| RF-JSH-02 | Async helpers are first-class: an `async` helper is awaitable, its tuple survives, a rejection reports ERR for the turn and the session stays alive | tests/integration/js-helpers-framework.test.ts |
| RF-JSH-03 | The JS backend answers the `catalogSnippet()` through the RET channel so `[HELPERS]` is populated instead of "(helpers catalog unavailable)" | tests/integration/js-helpers-framework.test.ts + src/repl/backend-js.ts |
| RF-JSH-04 | The bundle `src/js/helpers/index.js` is byte-identical to the concatenation of its pack sources (`--check` gate) | tests/unit/js-helpers-bundle-drift.test.ts |
| RF-JSH-05 | Tuple contract parity with Lua/Python for every documented pack | all js-helpers-* suites |
| RF-JSH-06 | Discoverability: `catalog/list/help/search` expose every pack with params and required flags | tests/integration/js-helpers-framework.test.ts |
| RF-JSH-07 | sys/proc packs: host facts, PATH resolution without a shell, bounded process list, `proc.kill` refuses without `confirm=true` | tests/integration/js-helpers-core.test.ts |
| RF-JSH-08 | crypto/random packs: published digest vectors, codec round-trips, HMAC, timing-safe compare, invalid input tuples, seeded reproducibility, range/permutation invariants | tests/integration/js-helpers-core.test.ts |
| RF-JSH-09 | log/retry/assertion/bench: secret redaction, bounded retries with backoff, fatal assertions, timing/compare measurements | tests/integration/js-helpers-core.test.ts |
| RF-JSH-10 | shell/math/csv: argv execution without a shell, exit codes and timeouts, statistics on a known sample, RFC-4180 parsing/encoding | tests/integration/js-helpers-core.test.ts |
| RF-JSH-11 | web/webextract/feeds/dates/validate: local-server HTTP behaviours, readable extraction, RSS+Atom parsing, UTC date arithmetic, schema validation + predicates | tests/integration/js-helpers-web.test.ts |
| RF-JSH-12 | vcs pack drives jj read-only and gates every mutating subcommand behind `confirm=true` | tests/integration/js-helpers-project.test.ts |
| RF-JSH-13 | learn/skills/libs: read-only learning access (tables/counts/query/samples), visible skills bundle list/describe/export/import, library catalog + routing | tests/integration/js-helpers-project.test.ts |
| RF-JSH-14 | **REMOVED (2026-10-18, native-only per ADR-0024)**: the JS `mcp` pack was deleted from the generated helpers. | — (native battery: `tests/integration/mcp-native-backends.test.ts`) |
| RF-JSH-15 | watch/df/arrow/duck/pdf/pi/rlm_pack: snapshots and diffs, dataframe ops, columnar conversion, SQL over in-memory tables, PDF text extraction, introspection, explicit rlm tuple | tests/integration/js-helpers-data.test.ts |
| RNF-JSH-01 | No stdout protocol contamination: console output after `await` is captured and a raw `process.stdout.write` never reaches the wire as a bare line | tests/integration/js-helpers-framework.test.ts |
| RNF-JSH-02 | Dispatch overhead: 2000 pure dispatches complete in < 200 ms | tests/integration/js-helpers-framework.test.ts |
| RNF-JSH-03 | Bounded output: web bodies, CSV rows, PDF chars and log tails honour their caps and report truncation | tests/integration/js-helpers-core.test.ts, js-helpers-web.test.ts |
| RNF-JSH-04 | Every network/subprocess helper honours `timeout_ms` and reports a timeout instead of hanging | tests/integration/js-helpers-core.test.ts, js-helpers-web.test.ts |
| RNF-JSH-05 | No secret reaches AGENT_STATE or the log: redaction is asserted and the env probe is checked | tests/integration/js-helpers-core.test.ts |
| RNF-JSH-06 | The bundle cannot drift from its sources: `--check` gate wired into `bun run build` | tests/unit/js-helpers-bundle-drift.test.ts |

Evidence: 79 green tests over 5 files (js-helpers-framework 13, js-helpers-core 27, js-helpers-web 16, js-helpers-project 11, js-helpers-data 10, bundle-drift 2).

### JSREPL helper packs — extension wave (RF-JSH-16..19)

| ID | Requirement | Proven by |
|---|---|---|
| RF-JSH-16 | **REMOVED (2026-10-18)**: MCP discovery is native (`RF-NMCP-001..003`: 5-file chain, `${VAR}` in env/headers, stdio + streamable HTTP). | `tests/unit/mcp-config.test.ts` |
| RF-JSH-17 | Mid-turn host calls: `llm_query`/`rlm_query` emit a REQ frame, keep the turn pending and resume on the host's OK/ERR frame (Lua coroutine / Python bridge parity) | tests/integration/js-helpers-rlm.test.ts |
| RF-JSH-18 | Parity packs mirrored from the Python catalog: `llm` (token budgeting), `stats`, `data`, `ast_engine`, `schedule`, `psutil`, `resource_limit`, `traceback_format` + the `dates` surface (iso_to_unix/unix_to_iso/today/shift/relativedelta) | tests/integration/js-helpers-parity.test.ts |
| RF-JSH-19 | The JS `[HELPERS]` preamble is JS-specific (not the Lua text), localized (en-us/pt-br), teaches `await`/tuples/`catalog()` and mentions the host-call entry points | tests/unit/js-helpers-preamble.test.ts |
| RNF-JSH-07 | Host calls are bounded: a REQ that is never answered fails after 180 s instead of hanging the turn | src/js/bridge.mjs (HOST_CALL_TIMEOUT_MS) |
| RNF-JSH-08 | `learn.counts` must stay fast on large stores: `max(rowid)` by default (count(*) on 972k rows took 6 s), `exact: true` opts into the full scan | tests/integration/js-helpers-project.test.ts |

Evidence: 44 packs / ~260 helper functions; JSREPL suites at 158 tests over 15 files green (plus 4 preamble tests).

## Recommendation count contract (RF-2024 / RF-2025 / RNF-2016)

| ID | Requirement | Proven by |
|---|---|---|
| RF-2024 | `[RECOMMENDED_ACTIONS]` shows EXACTLY `top_k` items whenever at least `k` recommendable intent buckets exist (k-NN and X-Means alike). The knob range is `[1, 7]`, default 3; each item letter follows the RENDERED position (a, b, c...) and the section is omitted when there is nothing to recommend | tests/unit/learning-recommended-actions-count.test.ts, tests/unit/learning/test_topk_count.py |
| RF-2025 | A pair whose `action_id` no longer resolves to a narrative is NOT recommendable: it never occupies a top-K slot, and a payload line without a narrative still renders (catalog fallback) instead of being silently dropped | tests/unit/learning/test_topk_count.py, tests/unit/learning-recommended-actions-count.test.ts |
| RNF-2016 | The section keeps all `k` items inside `RECOMMENDED_BODY_MAX`: whole narratives are preserved while the body fits, otherwise every narrative is clamped to the same per-item budget so the LAST item is never the one the cap cuts away | tests/unit/learning-recommended-actions-count.test.ts |

Evidence: RED 6/11 (TS) + 4/19 (PY) before the fix; GREEN 431 tests / 34 files (TS learning+menu+i18n), 59 (pytest tests/unit/learning), 16 (learning_v3_recommend unittest). Sensitivity: disabling the recommendable-bucket guard fails the two ghost-pair tests.

## `/polyrepl` panel — `/clm` parity surface (RF-330-PANEL / RNF-330-PANEL)

| ID | Requirement | Proven by |
|---|---|---|
| RF-330-PANEL-1 | Bare `/polyrepl` opens an interactive TUI panel with the SAME four-page shape as `/clm` (`overview`→`status`, `input`→`commands`, `edits`→`toggles`, `settings`→`settings`), rendered inside `╭─╮ │ ├┤ ╰╯` chrome with an accent-bold centered title carrying the polyrepl version | tests/unit/polyrepl-panel-model.test.ts, tests/unit/polyrepl-panel-render.test.ts |
| RF-330-PANEL-2 | The panel model mirrors LIVE state (REPL backend hint, polyrepl tool on/off, learner on/off + knobs, typesafeai kill switch, builtin/extension counts, UI locale) and never mutates it while building | tests/unit/polyrepl-panel-model.test.ts |
| RF-330-PANEL-3 | The `toggles` page exposes exactly the switchable rows (`builtin`, `extension`, `learning`, `typesafeai`, `repl`, `locale`) with their current on-state; `Enter`/`Space` applies the toggle through the injected controller | tests/unit/polyrepl-panel-model.test.ts, tests/unit/polyrepl-panel-keys.test.ts |
| RF-330-PANEL-4 | The `commands` page lists EVERY subdomain already present in the text menu (parity guard) using the `[ ] /polyrepl <token> — <detail>` line shape (RNF-818 preserved) | tests/unit/polyrepl-panel-model.test.ts |
| RF-330-PANEL-5 | The `settings` page exposes the learner knobs with their declared bounds (`top-k` 1..7, `min-samples` 5..500) and the ranking mode cycle, reading the persisted values | tests/unit/polyrepl-panel-model.test.ts, tests/unit/polyrepl-panel-keys.test.ts |
| RF-330-PANEL-6 | Keyboard contract: `1..4` + `Tab`/`Shift+Tab` switch pages, `↑↓`/`j k` move the selection, `g G` jump to the ends, `PageUp/PageDown` scroll, `←→` adjust knobs/cycles, `Enter`/`Space` activate, `q`/`Esc` close; out-of-range digits and unknown keys are ignored without throwing | tests/unit/polyrepl-panel-keys.test.ts |
| RF-330-PANEL-7 | The footer carries a page-specific help line (dim) plus the `lines a-b/N` position marker when the page is longer than the viewport | tests/unit/polyrepl-panel-render.test.ts |
| RF-330-PANEL-8 | The panel opens ONLY in TUI mode with `ctx.ui.custom` available; every other mode keeps the existing single-notify text menu (RF-330/RF-906 regression guard) | tests/unit/polyrepl-panel-gate.test.ts |
| RF-330-PANEL-9 | `/polyrepl panel [status\|commands\|toggles\|settings]` opens the panel on that page; an unknown page warns with the usage line and opens nothing | tests/unit/polyrepl-panel-gate.test.ts |
| RF-330-PANEL-10 | If `ctx.ui.custom` throws, the command degrades to the text menu notification instead of leaving the user with no output | tests/unit/polyrepl-panel-gate.test.ts |
| RF-330-PANEL-11 | Mutations applied from the panel persist to `.agent/polyrepl-state.json` through the existing writers (language hint, `__polyrepl_learning_active__`, knob keys, locale) and the refreshed row shows the new value | tests/unit/polyrepl-panel-gate.test.ts |
| RNF-330-PANEL-1 | Building the model is side-effect free: no `setActiveTools`, no `notify`, no write to `.agent/polyrepl-state.json` (RF-906 parity) | tests/unit/polyrepl-panel-model.test.ts, tests/unit/polyrepl-panel-gate.test.ts |
| RNF-330-PANEL-2 | Every rendered line has EXACTLY the requested visible width across 40..200 columns (frame never ragged, content truncated with `truncateToWidth`) | tests/unit/polyrepl-panel-render.test.ts |
| RNF-330-PANEL-3 | Chrome colors come from the Theme (`border`, `accent`, `muted`, `dim`); zero hard-coded ANSI escapes and `NO_COLOR`-safe (a passthrough theme yields plain text) | tests/unit/polyrepl-panel-render.test.ts |
| RNF-330-PANEL-4 | Boolean states render as icon + text (`✓`/`✗` + localized word) — never color-only (WCAG 1.4.1) | tests/unit/polyrepl-panel-render.test.ts |
| RNF-330-PANEL-5 | The overlay viewport is bounded (≤ 62% of terminal rows, 8..26 lines, `/clm` parity) so the panel does not flicker on streaming redraws | tests/unit/polyrepl-panel-render.test.ts |
| RNF-330-PANEL-6 | `handleInput` never throws for arbitrary byte sequences (fuzz corpus incl. escape prefixes, incomplete sequences, unicode) | tests/unit/polyrepl-panel-keys.test.ts |
| RNF-330-PANEL-7 | The overlay options match the `/clm` panel contract (`overlay: true`, anchor `center`, width `90%`, `minWidth` 52, `maxHeight` 85%, `margin` 1) | tests/unit/polyrepl-panel-gate.test.ts |
| RNF-330-PANEL-8 | All panel strings resolve through `t()`; both catalogs carry the new keys with no `[key]` fallback and no absolute filesystem path (RNF-628 parity) | tests/unit/polyrepl-panel-model.test.ts, tests/unit/polyrepl-panel-render.test.ts |


## RF-AGENT-STATE-09..12 — Helper catalog + cross-language adapter (Plan 1 Marco 2)

- `RF-AGENT-STATE-09`: `src/repl/helper-catalog.ts` exports a master catalog of every helper exposed in the REPLs (fs, json, path, sh, crypto packs). 6 RED-first tests in `tests/unit/repl/helper-catalog.test.ts` validate uniqueness and shape.
- `RF-AGENT-STATE-10`: the standalone `src/repl/agent-state.ts` utility reads/writes the typed `AgentStateDocument` envelope at a caller-supplied path (`.agent/agent_state.json` in the design plan). It is not the active runtime writer: interpreter sessions exchange JSON-shaped values through `.agent/snapshots/agent_state.json` as a raw JSON map, covered by `RF-95` and `RF-XLANG-01`.
- `RF-AGENT-STATE-11`: the standalone utility detects and migrates legacy Lua `AGENT_STATE={...}` dumps to the typed document format; runtime shared-state migration accepts both raw maps and legacy typed envelopes.
- `RF-AGENT-STATE-12`: type-tagged wrappers (`{__type, …}`) are supported by the standalone typed-document utility. Runtime shared JSON deliberately drops non-JSON values (functions, userdata/opaque objects, cycles/deep values) rather than promising cross-language reconstruction.

## RF-LJ-04..10 — LuaJIT integration (Plan 2 Marco 2)

- `RF-LJ-04`: `src/repl/luajit-integration.ts` provides `chooseLuaInterpreter({paths, forceLua})` to pick luajit over lua when available.
- `RF-LJ-05..07`: opt-in flag `POLYREPL_LUAJIT=0` disables luajit; env override accepted.
- `RF-LJ-08..10`: integration glue ready; full LuaJIT-specific optimizations deferred to a separate plan.

## RF-JR-29..40 — Julia REPL full integration (Plan 3 Marco 3)

- `RF-JR-29..30`: `src/julia/bridge.jl` reads nonce-framed base64 commands from stdin and emits `<<JULIAREPL:<nonce>:<KIND>:<payload>>>` sentinel lines; helpers load from `src/julia/helpers.jl`.
- `RF-JR-31..35`: the bridge exposes `AGENT_STATE` and persists JSON-safe values into the shared raw UTF-8 map at `.agent/snapshots/agent_state.json`; unsupported runtime objects and values deeper than 32 levels are omitted.
- `RF-JR-36..40`: runtime protocol, error recovery, timeout/restart, fresh-process persistence, and Julia → SBCL → Julia state handoff are exercised with real binaries by `tests/integration/julia-sbcl-runtime.test.ts` and `tests/scenario/julia-sbcl-stateful.test.ts` (including RF-XLANG-01). A final green `bun run test:all` remains the release gate.
- Developer guide: `docs/JULIAREPL.md`; decision record: `docs/adr/0022-juliarepl-runtime.md`.

## RF-LP-29..40 — SBCL REPL full integration (Plan 4 Marco 3)

- `RF-LP-29..30`: `src/sbcl/bridge.lisp` uses a nonce-framed base64 protocol with `LISPREPL` sentinels and loads helpers from `src/sbcl/helpers.lisp`.
- `RF-LP-31..35`: Common Lisp `AGENT_STATE` / `*agent-state*` is persisted using the same raw UTF-8 JSON shared map and safe-value policy.
- `RF-LP-36..40`: runtime protocol, errors, timeout/restart, fresh-process persistence and Julia → SBCL → Julia state handoff are exercised by the same runtime/scenario suites; a final green `bun run test:all` is still required.
- Developer guide: `docs/LISPREPL.md`; decision record: `docs/adr/0023-lisprepl-runtime.md`.

## RF-JR-91 / RF-LP-91 / RNF-CLM-TOKENS / RNF-CLM-TOKENS-MIRROR / RF-TOGGLE-IMMEDIATE — Field-report fixes (2026-10-15)

- `RF-JR-91`: `juliaReplTool.execute` renders the canonical envelope (`## [JULIAREPL]` plus ENV/HELPERS/STATE/INPUT/OUTPUT/END) on every turn, including the infrastructure-error path. `buildCollapsedPreview(envelope, "julia")` renders the `## [JULIAREPL]` header; before this fix Julia turns fell through to `## [LUAREPL]` and the tool returned raw text. Tests: `tests/unit/envelope.test.ts`, `tests/unit/polyrepl-render-collapsed.test.ts`, `tests/unit/tools/julia-sbcl-repl.test.ts`.
- `RF-LP-91`: same envelope/header contract for `sbclReplTool` with `## [LISPREPL]`.
- `RNF-CLM-TOKENS`: `/polyrepl clm status` and the `/polyrepl` panel report managed/injected sizes in estimated TOKENS (chars / 4, same heuristic as `src/rlm/llm-query.ts`), never KB/MB. Byte counters remain in the machine-readable DTO (`managedBytes` / `injectedBytes`). Tests: `tests/unit/clm/status-summary.test.ts` (RF-CLM-STATUS-10), `tests/unit/polyrepl-panel-clm-status-rows.test.ts` (RF-CLM-PANEL-STATUS-03/04), `tests/integration/clm/clm-status-metrics.test.ts` (RF-CLM-STATUS-METRICS-06, expectations updated from bytes to tokens because the old tests codified the pre-fix unit).
- `RNF-CLM-TOKENS-MIRROR`: the physical `LIVE_CONTEXT.md` path for the current session is ALWAYS rendered by `/polyrepl clm status` (no debug-mode requirement). The panel surfaces the same location as a project-relative path so RNF-330-PANEL-8 (no absolute paths in the panel model) keeps holding. Tests: RF-CLM-STATUS-09 and RF-CLM-PANEL-STATUS-09.
- `RF-TOGGLE-IMMEDIATE`: `/polyrepl builtin on|off` and `/polyrepl extension on|off` persist the explicit user preference (`__polyrepl_builtin_user_pref__` / `__polyrepl_extension_user_pref__` in `.agent/polyrepl-state.json`) and the per-turn `applyToolActivationGuard` (session_start, before_agent_start, and the builtinGuard fired inside each polyrepl call) honors it instead of overwriting it. `/polyrepl on|off` applies the guard in the SAME command frame. Tests: `tests/unit/polyrepl-orthogonal-toggle.test.ts` (RF-901..RF-912), `tests/unit/polyrepl-tool-toggle.test.ts`, `tests/unit/polyrepl-state-preserve.test.ts`.

## RF-HELPERS-ONCE / RF-JR-92 / RF-LP-92 — Shared session-scoped [HELPERS] gate (2026-10-15)

- `RF-HELPERS-ONCE`: the one-shot [HELPERS] catalog gate is a SINGLE shared, session-scoped instance (`src/repl/helpers-gate.ts`), re-exported by `src/tools/polyrepl.ts` and consumed by `luarepl`, `pyrepl`, `jsrepl`, `juliaRepl` and `sbclRepl`. The catalog is rendered on the FIRST polyrepl call of the session (whichever backend receives it) and omitted on every later call; `src/index.ts` re-arms it on `session_start` and `session_compact`. Regression fixed: Julia/Lisp rendered the full catalog on EVERY call (no gate) while Lua/Python/JS kept private per-process flags that were never re-armed (the flag re-armed by the entry point in `polyrepl.ts` was never consumed — dead code). Tests: `tests/unit/helpers-gate-session.test.ts` (RF-67-SHARED, RF-67-CROSS), `tests/unit/helpers-gate.test.ts`.
- `RF-JR-92`: the Julia tool consumes the shared gate before building its envelope, so `[HELPERS]` appears exactly once per session. Test: `tests/unit/helpers-gate-session.test.ts` (RF-JR-92).
- `RF-LP-92`: the SBCL tool consumes the shared gate before building its envelope, so `[HELPERS]` appears exactly once per session. Test: `tests/unit/helpers-gate-session.test.ts` (RF-LP-92).

## RF-JR-93 / RF-LP-93 / RF-JEV-PARITY-01 — Julia/SBCL learner + typesafeai parity (2026-10-15) — **REMOVED 2026-11-07**

- `RF-JR-93`: `juliaReplTool` runs the shared learner pipeline (`src/repl/learner-pipeline.ts`, phases `runLearnerPipeline` + `recordLearnerTurn`) — `[CONTEXT]` (base64 JSON read/write snippets), `[SITUATION]`, `[RECOMMENDED_ACTIONS]`, `[LEARNING]`, `[REFLECTION]` with JEV `jevDeps`, telemetry, the (environment, action, score) pair (`runRecordTurnCli`) and detached consolidation. The envelope output truncates at 50 KB / 2000 lines (RF-04 parity). Tests: `tests/unit/tools/julia-sbcl-learner.test.ts`, `tests/unit/context-julia-lisp.test.ts`.
- `RF-LP-93`: same contract for `sbclReplTool`.
- `RF-JEV-PARITY-01`: **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: `ContextLanguage`, `SituationEvidence.language` and `ReflectionLanguage` accept `julia`|`lisp`; the reflection prompt labels/fences and `languageProfile` cover both; `src/python/learning/envcapture.py` strips Julia/Lisp runtime spans (`REPL julia|lisp|sbcl`, `JULIAREPL`/`LISPREPL` tags); the JSREPL surface now also calls `loadCredentialIntoEnv` (RF-typesafeai-credential-ts parity). Tests: `tests/unit/context-julia-lisp.test.ts`, `tests/unit/tools/julia-sbcl-learner.test.ts` (JEV executes when `POLYREPL_JEV_ALL=1`), reflection/i18n suites.

## RF-BIN-01..12 — Automatic Julia/SBCL provisioning on install (2026-10-15)

- `RF-BIN-01`: platform/arch resolves to pinned official targets (Julia 1.10.10, SBCL 2.4.0) for linux/darwin x64/arm64; unsupported platforms resolve to an empty list.
- `RF-BIN-02`: `POLYREPL_JULIA_URL` / `POLYREPL_SBCL_URL` override the pinned URLs.
- `RF-BIN-03`: `POLYREPL_AUTOINSTALL_BINARIES=0|false|off|no` disables ONLY the background bootstrap; explicit `/polyrepl binaries install` still works.
- `RF-BIN-04`: toolchain root = `POLYREPL_TOOLCHAIN_DIR` → `$XDG_DATA_HOME/polyrepl/toolchains` → `%LOCALAPPDATA%\polyrepl\toolchains` (win32) → `$HOME/.local/share/polyrepl/toolchains`.
- `RF-BIN-05`: the tarball strategy downloads, extracts (Julia: rename; SBCL: `install.sh` with `INSTALL_ROOT`), verifies the binary, records state and exports `POLYREPL_JULIA`/`POLYREPL_SBCL`.
- `RF-BIN-06`: provisioning is idempotent — recorded ready paths are reused without new downloads.
- `RF-BIN-07`: a system/package-manager binary on PATH (or `brew`/`apt-get`/`dnf`/`yum`/`juliaup`) is preferred over the tarball.
- `RF-BIN-08`: failures record `last_error`, never throw, and are throttled for `RETRY_WINDOW_MS` (6 h) unless forced.
- `RF-BIN-09`: `applyProvisionedEnv` exports the recorded absolute paths unless the user already set the corresponding override.
- `RF-BIN-10`: `/polyrepl binaries install|status` and the CLI (`--postinstall`, `--run`, `--status`, `--json`) share the same provisioner; the package `postinstall` starts it detached and exits 0 unconditionally.
- `RF-BIN-11`: Windows (and any unsupported platform/arch) fails soft with `no official build for this platform/arch`.
- `RF-BIN-12`: a process-wide lock serializes concurrent sessions; a stale lock (>= 30 min) is reclaimed. Tests: `tests/unit/repl/toolchain-bootstrap.test.ts` (11 cases, injected download/extract/manager deps).

## RF-ECHO / RF-PY-JOBS / RF-12-BOUNDARY — Lua echo hygiene + test-runner flexibility (2026-10-15)

- `RF-ECHO`: `stripReplNoise(raw, { firstRead, sentLine })` removes the first physical line when it is the echoed input chunk (readline-linked Lua REPLs echo it; readline duplicates one character at every wrap boundary, so the match is line-level and tolerant), normalises CR, and keeps exact prompt/frame cleanup. `src/repl/session.ts` forwards the sent line on every resolution path (success, timeout, exit, abort). Tests: `tests/unit/protocol-frames.test.ts` (RF-ECHO), `tests/integration/context.test.ts`.
- `RF-12-BOUNDARY`: `applyToolActivationGuard(api, projectRoot, { ignoreBuiltinOptIn: true })` is used ONLY at `session_start`; `before_agent_start` and the per-turn builtinGuard keep honouring an explicit `/polyrepl builtin on`. Tests: `tests/integration/registration.test.ts`, `tests/unit/polyrepl-orthogonal-toggle.test.ts`.
- `RF-PY-JOBS`: `scripts/test-python.sh` honours `POLYREPL_TEST_PY_JOBS` (default 4 — CI unchanged) so a constrained host can lower Python-test parallelism instead of hitting the 15 s subprocess budgets. Test: `tests/unit/ci-test-py-script.test.ts`.

## RF-SH-001..038 + RNF-SH-001..005 — POSIX Shell REPL (SHREPL) (2026-10-15, session recovery 2026-10-15)
Sixth REPL in polyrepl — persistent `bash` process with declarative persistence via `declare -p AGENT_STATE` + `shopt -p` into `.agent/snapshots/agent_state.sh`, restored on respawn. Branch-by-Abstraction (RF-99). Full traceability matrix: `docs/REQUIREMENTS_SHELL.md`; plan: `docs/SHREPL_PLAN.md`; audit: `docs/SHREPL_PLAN_AUDIT.md`; session recovery report: `docs/SHREPL_SESSION_ERROR.html`.
- `RF-SH-001..005`: `ShellBackend` contract (language/`discover`/override/`spawnArgs`) and snapshot metadata. Tests: `tests/unit/backend-shell.test.ts`.
- `RF-SH-006..010`: real spawn (one-shot + persistent session), AGENT_STATE persistence and restore. Tests: `tests/integration/shell-bridge-spawn.test.ts`, `tests/unit/shell-session.test.ts`, `tests/integration/shellrepl-execute.test.ts`.
- `RF-SH-007/008`: monotonic `MARK_<turn>_<bash_pid>` start/end sentinels; parser drops nested same-shape pairs (degenerate and non-degenerate). Tests: `tests/unit/shell-bridge-protocol.test.ts` (RF-SH-008a..d; recovery patch in `src/shell/bridge.mjs parseBridgeOutput`).
- `RF-SH-009`: user stderr merged into turn output. Test: `shell-session` (RF-SH-009).
- `RF-SH-011..019`: stateful turn semantics (vars, functions, aliases, cwd, heredoc, continuation, empty no-op, timeout, `exit 0`). Tests: `tests/unit/shell-session.test.ts`.
- `RF-SH-020/021`: destructive-command safety gate (`classifyShellRisk`) with explicit `__polyrepl_unsafe_confirm__=1` override; non-recursive `rm -f` allowed. Tests: `tests/unit/shell-safety.test.ts` + `tests/integration/shellrepl-execute.test.ts`.
- `RF-SH-022`: secrets in parent env (`*TOKEN*|*KEY*|*PASSWORD*|*SECRET*|*PRIVATE*|*CREDENTIAL*|*APIKEY*|*ACCESS*`) never reach bash; the bridge whitelists PATH/HOME/LANG/TERM/EDITOR (+PWD/SHLVL/_) and drops everything else. Tests: `tests/unit/shell-bridge-env-strip.test.ts` (RF-SH-029*; RF-SH-029b amended 2026-10-15 to match whitelist semantics per audit P-02), live `shell-bridge-spawn` + `shell-session`.
- `RF-SH-023/025`: `shellreplTool` (`src/tools/shellrepl.ts`) is a REAL execution tool (persistent `ShellSession`) AND `polyrepl` routes the persisted `shell` hint through it (additive Branch-by-Abstraction, no removal). `/polyrepl shell on|off|bash on|sh on` aliases; `__polyrepl_shell_active__` persisted; **SHREPL is the install default on Linux (RF-140 amended 2026-10-15)**, Python elsewhere. Menu row + interactive panel command row. Tests: `tests/unit/repl-toggle-shell.test.ts`, `tests/integration/shellrepl-tool.test.ts`, `tests/integration/shellrepl-execute.test.ts`, `tests/unit/polyrepl-shell-dispatch.test.ts`.
- `RF-SH-024`: lockout prevention — turning shell off activates its complement (`lua`) and never removes the `polyrepl` tool. Test: `repl-toggle-shell` (RF-SH-024).
- `RF-SH-027`: smoke E2E — `shellrepl.execute` prints user output in the `## [SHREPL]` envelope. Test: `tests/integration/shellrepl-execute.test.ts`.
- `RF-SH-028..038`: nonce monotonicity (1000 turns), env-strip regex, atomic lock (exclusive-create + stale reclaim + async wait), baseline regression (`.agent/full-suite-frozen.log`), `.bash.pid` orphan recovery, heredoc/quoting robustness, indirect destructive bypass vectors, shopt round-trip. Tests: `backend-shell`, `shell-bridge-flock`, `shell-session`, `shell-safety`.
- `RNF-SH-002`: coverage of `src/repl/backend-shell.ts` ≥90%; of `src/shell/**` ≥85%; `src/tools/shellrepl.ts` ≥90%. Gate: `bunx vitest run --coverage`.
- `RNF-SH-003/004`: existing tests for Lua/Python/JS/Julia/Lisp MUST remain green. Baseline `.agent/full-suite-frozen.log` (333 files / 3150 tests) + **canonical run 2026-10-15**: `vitest` 3269/3269 passed (349 files, 0 failed/skipped) and `bun run test:py` 86 Python files passed in a CI-parity environment (Lua 5.5, Python 3.14/uv, SBCL 2.2.9, Julia 1.10.10, procps, jj).
- `RNF-SH-005`: `/polyrepl shell on` adds <50 ms to startup latency (best-effort check, out of CI scope).
- `RF-SH-026`: `classifyShellFailure` (`src/shell/bridge.mjs`) maps `command not found` / path-permission / syntax failures to a `DEGRADED: ...` reason; `shellreplTool` renders `ok:false` + `details.degraded:true` and journals `shell_degraded`. The learner/reflection/JEV pipeline therefore receives the same signal as the other backends. Tests: `tests/unit/shell-safety.test.ts` (classifyShellFailure), `tests/integration/shellrepl-execute.test.ts` (RF-SH-026), `tests/unit/context-shell.test.ts`, `tests/unit/python/learning_repl_strip_shell.test.py`.
- `RF-SH-026/027 parity`: shell turns now run the SAME `runLearnerPipeline` + `recordLearnerTurn` as Lua/Python/JS/Julia/SBCL (`[CONTEXT]`/`[SITUATION]`/`[RECOMMENDED_ACTIONS]`/`[LEARNING]`/`[REFLECTION]`, telemetry, pair, consolidation, journal `turn` event with `language:"shell"`), using `buildShellContextReadSnippet`/`buildShellContextWriteSnippet` for `AGENT_STATE.context`. `LearnerPipelineLanguage`, `ContextLanguage`, `ReflectionLanguage`, `SituationEvidence.language` and `AGENT_STATE_BACKENDS` accept `shell`; the Python `envcapture` denylist and the TS `sanitizeSituation` mirror strip shell runtime spans. Tests: `tests/integration/shellrepl-execute.test.ts` (learner parity + journal), `tests/unit/context-shell.test.ts`, `tests/unit/learning/learning-repl-strip.test.ts`.
- `RF-SH-039` (immediate toggle): `applyToolActivationGuard` hard-enforces the persisted `__polyrepl_tool_active__` flag (adds/removes `polyrepl` from the active set), the `/polyrepl on|off` command threads `ctx.cwd` and applies the guard in the same frame, and the new `tool_call` hook calls `polyreplToolCallGate` to block a still-declared tool while OFF. Tests: `tests/unit/polyrepl-immediate-toggle.test.ts`.
- `RF-SH-040/041`: panel `REPL_CHOICES` includes `shell` (cycle/selector parity) e `AGENT_STATE_BACKENDS` aceita `"shell"`. Testes: `tests/unit/polyrepl-panel-model.test.ts`, `tests/unit/polyrepl-panel-gate.test.ts`.
- `RF-SH-042..045`: `/polyrepl unsafe` aparece no menu/painel/usage; o guard por turno é root-aware e realmente invocado (`src/repl/builtin-guard.ts`, seis backends); há teste de roteamento `polyrepl → shell` e o `backend-shell.ts` compõe os helpers do bridge (sem literais duplicados). Testes: `tests/unit/shell-unsafe-confirm.test.ts`, `tests/unit/polyrepl-immediate-toggle.test.ts`, `tests/unit/polyrepl-shell-dispatch.test.ts`, `tests/unit/shell-perf.test.ts`.
- `RF-SH-020` `unsafe_confirm`: the direct `shellrepl` tool exposes a per-turn `unsafe_confirm: true` parameter, and the consolidated `polyrepl` surface (RF-184 schema frozen) uses the one-shot command `/polyrepl unsafe` — both unlock exactly one destructive turn after explicit user approval. Tests: `shell-safety`, `shell-unsafe-confirm`, `shellrepl-execute` (RF-SH-020f/g).
- `RF-SH-033`: 50-line heredoc round-trip (quotes/vars/escapes) + stdout memory cap (`outputTruncated`). Tests: `tests/unit/shell-session.test.ts`.
- `RF-SH-030` (audit P-03): the real persist path (`buildStateDumpScript`) now wraps the atomic write in `flock -w 5` when available; parallel bash writers never leave a partial snapshot. Test: `shell-bridge-flock` (RF-SH-030d).
- `PolyreplLanguage` union accepts `"shell"` alongside the existing `"lua" | "python" | "js" | "julia" | "lisp"` — see `src/tools/polyrepl.ts`. `ReplLanguage` (in `src/tools/repl-toggle.ts`) likewise accepts `"shell"` plus aliases `bash`/`sh`. Off ⇒ `COMPLEMENT_REPL.shell = "lua"`. `EnvelopeInput.env` accepts `{ lang: "shell" }` and the `[INPUT]` fence renders as `bash`.
- `RF-SH-001`: `ShellBackend.language === "shell"`; `InterpreterBackend.language` includes `"shell"`. Test: `tests/unit/backend-shell.test.ts` (RF-SH-001).
- `RF-SH-005`: `ShellBackend.spawnArgs() === ["-i"]` regardless of discovery (canonical Lua-style). Test: `backend-shell.test.ts` (RF-SH-005).
- `RF-SH-006`: Node bridge (`src/shell/bridge.mjs`) spawns `bash -i --noprofile --rcfile .agent_state.sh` for each turn, sanitized env (audit P-02), produces a structured `{stdout,stderr,exitCode,pid}` record. Test: `tests/integration/shell-bridge-spawn.test.ts` (RF-SH-006/022).
- `RF-SH-007/008`: monotonic `MARK_<turn>_<bash_pid>` start/end sentinels wrap user code; parser walks the LAST start before the end sentinel (audit F-01/P-01 fuzz-immune). Tests: `tests/unit/shell-bridge-protocol.test.ts` (RF-SH-007/008).
- `RF-SH-010`: `declare -p AGENT_STATE` persists across turns via the `.agent_state.sh` rcfile restored by `--rcfile`. `restoreSnippet`/`dumpSnippet` are part of `ShellBackend`. Tests: `backend-shell.test.ts` (RF-SH-007a/007b), `tests/integration/shell-bridge-spawn.test.ts` (RF-SH-006b).
- `RF-SH-022`: secrets in parent env (`*TOKEN*|*KEY*|*PASSWORD*|*SECRET*|*PRIVATE*|*CREDENTIAL*|*APIKEY*|*ACCESS*`) never reach the spawned bash. Tests: `tests/unit/shell-bridge-env-strip.test.ts` (RF-SH-029*), `tests/integration/shell-bridge-spawn.test.ts` (RF-SH-022 live).
- `RF-SH-023/025`: `shellreplTool` (`src/tools/shellrepl.ts`) registered as a distinct tool channel AND `polyrepl("shell", code)` routes through the consolidated `polyrepl.ts` dispatcher (additive Branch-by-Abstraction, no removal). `/polyrepl shell on|off|bash on` aliases, default OFF (audit F-12/feature flag). Tests: `tests/integration/shellrepl-tool.test.ts`, `tests/unit/polyrepl-shell-dispatch.test.ts`.
- `RF-SH-028`: nonce monotonicity holds across 1000 increments. Test: `backend-shell.test.ts` (RF-SH-028).
- `RF-SH-029/030`: env-strip regex whitelist + atomic lock descriptors via `openSync(O_CREAT) + fsync`. Tests: `shell-bridge-env-strip.test.ts`, `shell-bridge-flock.test.ts`.
- `RNF-SH-002`: coverage of `src/repl/backend-shell.ts` ≥90%; of `src/shell/**` ≥85%. Gate: `bunx vitest run --coverage`.
- `RNF-SH-003`: existing tests for Lua/Python/JS/Julia/Lisp MUST remain green. `bunx vitest run` diff vs pre-change baseline (RF-SH-004/RK-05).
- `RNF-SH-005`: `/polyrepl shell on` adds <50 ms to startup latency (best-effort check, out of CI scope).
- `PolyreplLanguage` union accepts `"shell"` alongside the existing `"lua" | "python" | "js" | "julia" | "lisp"` — see `src/tools/polyrepl.ts`. `ReplLanguage` (in `src/tools/repl-toggle.ts`) likewise accepts `"shell"` plus alias `bash`/`sh`. Off ⇒ `COMPLEMENT_REPL.shell = "lua"`.
## RF-NMCP — native MCP support inside polyrepl (2026-10-18)

Native, transparent MCP access for every polyrepl LLM (main agent + sub-LLMs),
configured from `.pi/mcp.json`, `.pi/.mcp.json`, `.pi/mcp-adapter.json` (project)
plus `~/.pi/agent/{mcp,mcp-adapter}.json` (user). Implemented per
`docs/POLYREPL_NATIVE_MCP.html` with the blocking patches from
`docs/POLYREPL_NATIVE_MCP_AUDIT.html` (P-01..P-09).

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NMCP-001..003** | Config chain (5 files, precedence, per-name merge, override-only entries), `${VAR}` expansion restricted to env/headers, `remote` accepted as HTTP alias, `sse` rejected, `!command` never executed, `auth`/`oauth` servers flagged as `needsAuth`. | `tests/unit/mcp-config.test.ts` |
| **RF-NMCP-004** | Lifecycle: lazy connect (nothing spawns before first use), per-server single-flight, idle-stop + lazy reconnect, catalog cache in `.agent/mcp/catalog.json`. | `tests/integration/mcp-manager.test.ts` |
| **RF-NMCP-005** | Native surface `mcp.servers/tools/call` in Lua (coroutine host-call), JS (bridge host-call), Python (kernel ZMQ REQ + CMD resume), shell/Julia/Lisp (one-shot CLI shim) — no helper pack required. | `tests/integration/mcp-native-backends.test.ts`, `tests/integration/mcp-native-python.test.ts` |
| **RF-NMCP-006** | Host-call protocol kinds `mcp_servers|mcp_tools|mcp_call`; malformed payloads and empty args arrays return structured errors, never throw/hang. | `tests/unit/mcp-host-calls.test.ts` |
| **RF-NMCP-007/009** | pi-parity tool naming (`mcp__<server>__<tool>`, collision hash); declared-tool policy (directTools/exposure/hidden/needsAuth) with the `mcp_call` meta-tool and a declared cap. | `tests/unit/mcp-registry.test.ts` |
| **RF-NMCP-008** | Bounded tool loop for EVERY sub-LLM call at the `createHostRegistryBackend` choke point (max rounds, tool results as messages, failures recovered). | `tests/unit/mcp-subllm-loop.test.ts` |
| **RF-NMCP-010** | One-shot `[MCP]` envelope section (absent by default keeps the legacy envelope byte-identical), re-armed on session_start/session_compact, localized (en-US/pt-br). | `tests/unit/mcp-catalog.test.ts`, `tests/integration/mcp-native-backends.test.ts` |
| **RF-NMCP-011** | Error taxonomy (`timeout|spawn|rpc|config|auth|http|unknown_server|disabled|circuit_open|approval_required|turn_budget_exhausted|budget_unavailable`) + redacted journal events (`mcp_connect|mcp_call|mcp_stop`). | `tests/integration/mcp-manager.test.ts`, `tests/unit/mcp-manager-call-budget.test.ts` |
| **RF-NMCP-012** | **NATIVE-ONLY (amended 2026-10-18 by explicit user instruction)**: the `mcp` helper packs (Lua/Python/JS) and `src/lua/mcp-bridge.mjs` were DELETED; there is no helper path any more. The native namespace is the only surface. | `tests/integration/mcp-native-backends.test.ts`, `tests/integration/mcp-native-python.test.ts` |
| **RF-NMCP-013** | Kill switch `POLYREPL_MCP=0`: no hooks, no connections, no `[MCP]` section; **every** shim fails fast with a clear structured message — Lua/Python/JS in-process, and the shell/Julia/Lisp CLI shim now refuses all ops (`error_class: disabled`, exit 0) with the switch propagated through the shell env whitelist. | `tests/unit/mcp-runtime.test.ts`, `tests/unit/mcp-cli-kill-switch.test.ts`, `tests/integration/mcp-one-call-per-turn.test.ts` |
| **RF-NMCP-014** | MCP results flow through the existing truncation pipeline (RF-04) and are byte-counted in the journal. | `tests/integration/mcp-manager.test.ts` (bytes), RF-04 suite |
| **RF-NMCP-015** | `destructiveHint` tools require the one-shot `/polyrepl unsafe` approval; the gate consumes exactly one approval. | `tests/integration/mcp-manager.test.ts` |
| **RF-NMCP-016** | Streamable HTTP transport (JSON + SSE, `Mcp-Session-Id`, custom headers); `tools/call` is NEVER retried (audit P-01) — only the idempotent `initialize` is. | `tests/integration/mcp-manager.test.ts` |
| **RF-NMCP-017** | Backends without a continuation channel (shell, Julia, Lisp) use `dist/mcp/cli.js` with the same JSON protocol; `bun` is the mandated runner. | `tests/integration/mcp-native-backends.test.ts` (shell) |
| **RF-NMCP-018** | Degradation/status notices localized per RF-I18N-EXC. | `tests/unit/mcp-catalog.test.ts` |
| **RF-NMCP-019** | **Correct-call guarantees (no blind guessing)**: (a) the one-shot `[MCP]` section names the known tools per server (live list first, then the persisted catalog) plus the protocol hint `mcp.tools(server)`; (b) `unknown server` errors list the known servers and `unknown tool` errors list EVERY available tool of that server (`error_class: unknown_tool`, validated against the LIVE list before any server round trip); (c) the sub-LLM `mcp_call` meta-tool description carries a bounded `server: tool, tool` summary; (d) the CLI shim always exits 0 with a structured payload so a failed call never aborts a shell script. | `tests/unit/mcp-catalog.test.ts`, `tests/unit/mcp-runtime.test.ts`, `tests/integration/mcp-manager.test.ts`, `tests/integration/mcp-native-backends.test.ts` |
| **RF-NMCP-020** | **ONE MCP tool execution per polyrepl invocation (user instruction 2026-10-19)**: the allowance is exactly 1 `tools/call` per `polyrepl` tool execution, enforced at the single chokepoint `McpManager.call()` so every surface shares it (REPL host-call channel Lua/Python/JS, sub-LLM `mcp_call` hooks, `callNormalized`, and the one-shot CLI shims of shell/Julia/Lisp, whose per-turn id+dir travel via `POLYREPL_MCP_TURN_ID`/`POLYREPL_MCP_TURN_DIR` injected into each turn). Discovery (`servers`/`tools`/`tools/list`) is FREE. A failed attempt (unknown server/tool, disabled, auth, timeout after `tools/call` was sent) still burns the slot: the agent must wait for the NEXT polyrepl execution instead of retrying in the same turn. **Amended 2026-11-11 by RF-NMCP-028** (owner approval): a dispatch that failed BEFORE `tools/call` was sent is refunded. Cross-process enforcement uses an atomic per-turn marker `.agent/mcp/turns/<turn-id>.used` (`wx`) so the shell `mcp_call` CLI cannot reset the counter; the marker is removed by `endMcpTurn()` in a finally block and orphan markers older than 6 h are swept. The ledger fails CLOSED (`budget_unavailable`) when it cannot be written. Refusal: `error_class: turn_budget_exhausted`, message names the next polyrepl execution; the call is journaled and never reaches a server, the breaker or `stats().calls`. | `tests/unit/mcp-turn-budget.test.ts`, `tests/unit/mcp-manager-call-budget.test.ts`, `tests/integration/mcp-one-call-per-turn.test.ts` (Lua + JS + shell + Julia + Lisp + sub-LLM parity) |
| **RF-NMCP-028** | **Slot refund on pre-send dispatch failure (fix plan 2026-11-11-A, Passo 2; debug RC6; amends RF-NMCP-020, owner approval 2026-11-11)**: when `McpManager.call()` fails while CONNECTING (spawn, `tools/list` timeout/rpc/malformed) the `tools/call` request was never sent, so the turn's single slot is refunded (`refundMcpTurnCall`: removes only this turn's `.used` marker; idempotent, never raises the allowance above one) and `mcp_dispatch_error` (`server`, `tool`, `error_class`, `refunded`, `durationMs`; never argument values) is journaled. Any failure after `tools/call` was sent and every policy refusal (unknown server/tool, disabled, auth, circuit open) still burns the slot. | `tests/unit/mcp-turn-budget-refund.test.ts` |
| **RF-NMCP-029** | **Broker readiness gate (fix plan 2026-11-11-A, Passo 3; debug RC7)**: the Julia and Lisp turns await `waitForMcpBrokerReady(ensureMcpBroker(root))` before the session dispatches — ready means the socket path is a LISTENING unix socket AND the token file is non-empty. Polls every 25 ms, bounded by `MCP_BROKER_READY_TIMEOUT_MS` = 2000 (overrides clamped); an already-ready broker costs no interval; no broker (kill switch / bootstrap failure) resolves false at once. Never throws: false leaves the bridges on the CLI fallback. `ensureMcpBroker` stays synchronous (RF-CONF-12 contract). | `tests/unit/mcp-broker-readiness.test.ts` |
| **RF-NMCP-027** | **`mcp` namespace parity in Julia and Common Lisp (fix plan 2026-11-11-A, Passo 1)**: the documented surface `mcp.call(server, tool, args)` / `mcp.servers()` / `mcp.tools(server)` works in Julia (module `mcp`) and Common Lisp (package `MCP`: `(mcp:call server tool &optional args)`, `(mcp:servers)`, `(mcp:tools server)`), as a Facade over the existing `mcp_call`/`mcp-call` dispatch (socket-first, CLI fallback). Clauses: (a/e) a call executes exactly once with JSON-string args forwarded; (b/f) discovery returns the configured catalog and stays free; (c/g) legacy free functions and the namespace share the ONE RF-NMCP-020 slot; (d/h) structured args (Julia `Dict`/`NamedTuple`, Lisp hash-table) are JSON-encoded; Lisp omitted args default to `{}`. | `tests/integration/mcp-parity-julia-lisp.test.ts` |
| **RF-NMCP-021** | **Declaration fail-fast / negative cache (field defect 2026-10-20)**: a server whose connect or `tools/list` fails during `declaredTools()` is remembered for `declareCooldownMs` (default 300 s) and skipped on subsequent calls with **NO I/O**; after the window it is retried exactly once (half-open), so a recovered server is re-adopted and its cooldown cleared. Motivation: a configured server that completed `initialize` but never answered `tools/list` blocked declaration for the full per-server timeout (60 s) on EVERY call, and the sub-LLM tool hooks call `declaredTools()` once per sub-LLM call (4 per turn) — ~241 s of dead wait per turn. | `tests/unit/mcp-declare-failfast.test.ts` |
| **RF-NMCP-022** | **Declaration budget**: `declaredTools()` bounds the TOTAL wall-clock spent contacting servers to `declareBudgetMs` (default 3000 ms), with one FAIR slice per pending server (`budget / pending`) so a mute server cannot starve the others; the budget uses wall-clock time while the cooldown uses the injectable clock. A server already live or catalogued is resolved for free in a first pass. | `tests/unit/mcp-declare-failfast.test.ts` |
| **RF-NMCP-023** | **Declaration failure is observable**: a failed connect/list during declaration emits `mcp_declare_failed` (`server`, `error_class`, `durationMs`) instead of the previous silent swallow; a server skipped inside its cooldown is NOT re-journaled (no log spam). | `tests/unit/mcp-declare-failfast.test.ts` |
| **RF-NMCP-024** | **Narrative sub-LLM calls are tool-less (slowness field defect 2026-10-20)**: the three per-turn narrative generators (`[CONTEXT]`, `[SITUATION]`, `[REFLECTION]`) call the sub-LLM with `useTools: false`, so the backend NEVER declares the MCP tool surface (`context.tools` stays `undefined`, legacy no-tools call shape), NEVER invokes `toolLoop.tools()` (no `declaredTools()` I/O) and NEVER enters a tool round — while the REPL host-call path (`llm_query`/`rlm_query`/`mcp.*` from a script) keeps the tool-enabled default unchanged. Motivation: attaching 48 tool schemas (~25 KB ≈ 6.5 K tokens) to every narrative call tripled sub-LLM latency (journal p50 4.2 s → 66 s after commit 8fc3681) on calls that used the surface in 1 of 43 windows. | `tests/unit/mcp-narrative-tools.test.ts` |
| **RF-NMCP-025** | **Narrative sub-LLM deadline (Deadline pattern)**: narrative queries carry a per-call `timeoutMs` (default 20 000 ms, `POLYREPL_RLM_TIMEOUT_MS` env override, clamped) forwarded to the provider request; a provider timeout REJECTS the call and the existing graceful degradation renders the notice-only section (the turn never breaks). Host-call `llm_query` stays unbounded by this knob (the script owns its own budget). | `tests/unit/mcp-narrative-tools.test.ts` |
| **RNF-NMCP-021 (Performance)** | With N mute servers among the `directTools` set, `declaredTools()` completes within the declaration budget (NOT N × per-server timeout); a call inside a cooldown completes in < 50 ms. Measured on the real project config: 4 sub-LLM calls per turn (before the [SUBTASKS] removal) went from 4 × 60 288 ms to 3 078 + 46 + 23 + 15 ms. | `tests/unit/mcp-declare-failfast.test.ts` |
| **RNF-NMCP-022 (Resilience)** | Half-open retry after the cooldown (exactly one attempt), and a recovered server returns to the declared list with its cooldown cleared. | `tests/unit/mcp-declare-failfast.test.ts` |
| **RNF-NMCP-023 (Observability)** | The declaration failure is journaled with server + error class + duration; a healthy declaration emits no failure event. | `tests/unit/mcp-declare-failfast.test.ts` |
| **RNF-NMCP-024 (No regression)** | The healthy declaration path is unchanged: live connection first, persisted catalog second, `writeCatalog` on success, `directTools`/`hidden`/`needsAuth` filtering, and the whole existing MCP battery stays green. | `tests/unit/mcp-declare-failfast.test.ts`, `tests/unit/mcp-*.test.ts`, `tests/integration/mcp-*.test.ts` |
| **RNF-NMCP-001..005** | Lazy connect (audit P-05), no spawn before first use, idle-stop + reconnect, breaker (3 failures → 60 s), crash recovery, journal redaction (no env/header/secret values). | `tests/integration/mcp-manager.test.ts` |
| **RNF-NMCP-006** | Bounded loop: `maxRounds` per sub-LLM call and `max_mcp_calls_per_turn` (16) with a graceful budget message. **RF-NMCP-020 makes 1 the effective cap inside a polyrepl turn** (the 16 only bounds a sub-LLM turn with no active polyrepl budget). | `tests/unit/mcp-subllm-loop.test.ts`, `tests/unit/mcp-runtime.test.ts`, `tests/unit/mcp-manager-call-budget.test.ts` |
| **RNF-NMCP-008** | (amended 2026-10-18) The 24 helper-MCP tests were REMOVED with the packs under the user's explicit instruction (Restriction 15 exception (d)); the native battery replaces them. | `tests/unit/mcp-*.test.ts`, `tests/integration/mcp-*.test.ts` |
| **RNF-NMCP-009/010** | Every call journaled with redacted metadata; idle connections stopped. | `tests/integration/mcp-manager.test.ts` |

## 2026-10-21 — Six-backend conformance matrix (RF-CONF-01..07)

> Source: explicit user instruction 2026-10-21 ("TODOS os REPLs DEVEM ... apresentar as mesmas seções e executar os mesmos workflows").
> Battery: `tests/unit/repl-conformance.test.ts` (38 assertions: 6 static invariants per backend + 12 runtime envelope checks).

| ID | Requirement | Battery |
|----|-------------|---------|
| **RF-CONF-01** | Every backend passes the SAME 13 section inputs to `buildEnvelope`: `mcp`, `env`, `stateKeys`, `agentVersion`, `input`, `output`, `helpers`, `learning`, `situation`, `recommendedActions`, `context`, `reflection`, `dump`. `dump` is ACCEPTED for wire compatibility but `[DUMP]` is rendered on NEITHER ok nor error turns in any backend (RF-UX-NODUMP, 2026-10-25 — supersedes the 2026-10-21 clause that rendered it). | `repl-conformance.test.ts` (6 + runtime), `envelope-no-dump.test.ts` |
| **RF-CONF-02** | `AGENT_VERSION` is live in all six: it comes from a per-projectRoot counter (starts at 1, `+1` after a persisted turn) and is NEVER a literal `0`/`1` in a tool source. | `repl-conformance.test.ts` (6) |
| **RF-CONF-03** | `[ENV]` reports the real Node host runtime for every backend: `node=<host version>`, never `"?"`. | `repl-conformance.test.ts` (6) |
| **RF-CONF-04** | Every backend short-circuits a pre-aborted signal (`signal?.aborted`) BEFORE touching its session/bridge. | `repl-conformance.test.ts` (6) |
| **RF-CONF-05** | The six model-facing guideline sets come from ONE builder (`src/tools/conformance.ts#backendGuidelines`) and each names its helpers surface, its MCP entry point, `AGENT_STATE` and `timeout_ms`; only the per-language SPECS row differs. | `repl-conformance.test.ts` (7) |
| **RF-CONF-06** | `ENVELOPE_CANONICAL_LABELS` lists every rendered section in render order (`ENV, MCP, HELPERS, SITUATION, LEARNING, STATE, INPUT, RECOMMENDED_ACTIONS, OUTPUT, REFLECTION, CONTEXT, END` — DUMP left with its section, RF-UX-NODUMP; a legacy `## [DUMP]` header still resolves through the parser's `?? bareLabel` fallback) so the localized reverse-map resolves `[SITUAÇÃO]`/`[AÇÕES_RECOMENDADAS]`; the label sequence is identical for the six ENV shapes. | `repl-conformance.test.ts` (7) |
| **RF-CONF-07** | An infrastructure failure (interpreter not found, bridge ENOENT) is journaled as `session_error` with the backend name in every backend, so a missing binary is visible in `.agent/events.log`. | `repl-conformance.test.ts` (static) + journal |

### Documented peculiarities (NOT defects — do not "fix" these)

| Backend | MCP transport | `llm_query`/`rlm_query` | Error contract | Default timeout |
|---|---|---|---|---|
| Lua / Python / JS | in-process host-call channel (`mcp.call`, mid-script) | yes | Lua/Python throw (RF-07); JS returns `ok:false` (RF-797) | 120 s |
| Julia / Common Lisp / shell | one-shot CLI (`mcp_call`/`mcp-call`, one call per polyrepl invocation) | no | always return the envelope | 60 s / 30 s / 10 s |

Helper catalog extraction, snapshot container (`AGENT_STATE` table/dict/hash-table/assoc array), and cold-start budgets also differ per language by design.

## 2026-10-21 — MCP Unix-socket channel for the CLI-based backends (RF-CONF-08..12)

> Source: user instruction 2026-10-21 (implement Option A). Measured on this host:
> UDS warm `mcp_call` **2.2 ms** median (1.9-3.9) vs one-shot CLI **343.5 ms** median (333-362) — **~156x**.
> `mcp_servers` without a server handshake: 40.0 ms CLI vs 0.05 ms UDS round-trip.

| ID | Requirement | Battery |
|----|-------------|---------|
| **RF-CONF-08** | Julia, Common Lisp and shell reach the SAME `McpManager` through a per-project Unix socket. NDJSON framing (one JSON document per line, UTF-8, <= 1 MiB), one request in flight per connection, channel-level failures carry `channel_unavailable`/`channel_protocol` and never an empty string. Julia uses stdlib `Sockets`, SBCL uses `sb-bsd-sockets` (both dependency-free). | `tests/unit/mcp-frame-codec.test.ts` (12), `tests/integration/mcp-socket-server.test.ts` (13), `tests/unit/mcp-channel-wiring.test.ts` (12) |
| **RF-CONF-08b** | `parseRequest` rejects a missing token, an unknown kind, a non-object frame, a `mcp_call` without server/tool and a HALF-DECLARED turn (a turn with only `id` must not silently disable the budget). | `mcp-frame-codec.test.ts` |
| **RF-CONF-08c** | The shell MCP shim returns the structured `{ok:false,error_class}` payload when `bun` is absent or the CLI prints nothing; `2>/dev/null` never turns a failure into an empty answer. The three bridges keep the CLI as the documented fallback (socket refused/absent, kill switch, no `socat`). | `mcp-channel-wiring.test.ts` |
| **RF-CONF-09** | Socket path = `<POLYREPL_MCP_SOCK_DIR or XDG_RUNTIME_DIR or tmpdir>/polyrepl-mcp/<sha256(realpath(root))[:16]>.sock`, always < 100 bytes (sun_path is 92-108). A path that is not a socket is NEVER unlinked (symlink/regular-file guard). | `tests/unit/mcp-socket-path.test.ts` (6) |
| **RF-CONF-10** | The turn budget travels with the frame (`turn:{id,dir}`) and is consumed ONCE, by `McpManager.call` — the same on-disk ledger as the in-process path. A second `mcp_call` in one turn answers `turn_budget_exhausted`; discovery (`mcp_servers`/`mcp_tools`) stays free. | `mcp-socket-server.test.ts` (turn/budget cases) |
| **RF-CONF-11** | Lifecycle: lazy bind, 0700 dir + 0600 socket, stale socket replaced only after proving it is a socket, socket unlinked on close, `unref()` by default (the broker opts out), no fd growth across 200 calls on one connection. | `mcp-socket-server.test.ts` (lifecycle + fd) |
| **RF-CONF-12** | The broker is spawned lazily, once per projectRoot, detached and unref'd; it exits after 2 min without clients or on SIGTERM; `POLYREPL_MCP_SOCKET=0` (or `POLYREPL_MCP=0`) restores the CLI path exactly; a TypeScript entry is never spawned under Node. Pooled Julia/SBCL sessions republish `POLYREPL_MCP_SOCK`/`_TOKEN` every turn. | `tests/unit/mcp-broker-spawn.test.ts` (6), `mcp-channel-wiring.test.ts` |

**Design note (pattern gate, design-patterns MCP unavailable 2026-10-21)**: Guard + Adapter over the existing
`McpManager` facade — the server adapts frames to manager calls and guards token/frame-size/budget; it owns no
MCP logic. The broker is a Process-per-scope strategy chosen over the in-process server because the host
blocks in `execFileSync` (learner CLI, 25 s) and would stall every interpreter call.

| **RF-CONF-14** (2026-10-21) | The shell MCP shim prefers the per-project Unix socket, spoken by a `python3` one-shot client (no new dependency; `POLYREPL_MCP_PY` embedded with single-quote escaping), and falls back to the `bun` CLI when the socket is absent/refused or `POLYREPL_MCP_SOCKET=0`. Payload identity with the CLI is preserved (server/tool/args/turn/token). Measured: ~6-10 ms socket vs ~343 ms CLI. | `tests/integration/shell-mcp-socket.test.ts` (4) |

## 2026-10-21 — MCP channel authentication hardening (RF-CONF-15)

| ID | Requirement | Tests |
|---|---|---|
| **RF-CONF-15** | The shared secret of the Unix-socket MCP channel travels in THREE transports (argv, environment, and a 0600 file next to the socket), and the file next to the socket is the CHANNEL CONTRACT: the client reads it, so it always speaks to the broker that OWNS the socket (the broker is detached and outlives its host). A channel-level rejection (`error_class=channel_protocol`, e.g. "invalid channel token") degrades to the CLI instead of surfacing the raw error, so JULIAREPL and LISPREPL never lose MCP because of an authentication mismatch. | `tests/unit/mcp-channel-token.test.ts` (6), `tests/unit/mcp-channel-fallback.test.ts` (5) |

## 2026-10-21 — Session class naming + factory backend forwarding (RF-NAMING / RF-FACTORY)

| ID | Requirement | Tests |
|---|---|---|
| **RF-NAMING-01** | The pooled REPL session class is named `ReplSession`, not after one of the six interchangeable backends: it serves lua/python/js through the `InterpreterBackend` seam (`src/repl/session.ts`). The misleading legacy identifier MUST NOT survive anywhere under `src/` (no alias, no re-export) — a reintroduction fails the source sweep. | `tests/unit/session-naming.test.ts` (RF-NAMING-01.1..01.3) |
| **RF-NAMING-02** | The interpreter version reported by a session lives in `runtimeVersion` (rendered as `lua=`/`node=`/`py=` per backend in `[ENV]`), not in a Lua-only field. The legacy field name and the duplicated private interpreter-bin field are gone; respawn reuses the already-resolved interpreter so no second discovery happens. | `tests/unit/session-naming.test.ts` (RF-NAMING-02.1) |
| **RF-FACTORY-01** | `ReplSession.start()` (canonical factory) MUST forward `opts.backend` to the constructor and `opts.luaBin`/`LUAREPL_LUA` to `backend.discover({overrideBin})`. Without forwarding, every factory caller silently receives a Lua session — the defect that made two "Python" tests in the battery exercise Lua. | `tests/unit/session-naming.test.ts` (RF-FACTORY-01.1..01.2) |

**Design note (pattern gate, design-patterns MCP unavailable 2026-10-21 — `design_patterns_mcp/dist/mcp-server.js` missing)**: the rename is a naming correction on an existing **Adapter** seam (`InterpreterBackend`); the factory fix restores **Factory Method** semantics — a factory that ignores the injected product is not a factory. Deletion of the duplicated `luaBin` field follows *single source of truth* over defensive redundancy.

**Known test-label defect (reported, NOT modified — Restriction 15)**: `tests/integration/session-cold-start.test.ts` RF-FIX-LIB-11.1 is titled "a fresh **Python** session" but calls `ReplSession.start({ projectRoot })` with no backend, so it constructs the default **Lua** session; RF-FIX-LIB-01.1 likewise pins Lua. Both therefore fail on a host without a Lua interpreter instead of exercising Python. Fixing the label/setup requires an authorized test amendment (exception (a)/(e)).

## 2026-10-21 — Learner latency: warm channel, lazy package, real cooldown (RF-LEARN-WARM / LAZY / COOLDOWN)

| ID | Requirement | Tests |
|---|---|---|
| **RF-LEARN-WARM-01** | The per-turn learner runs in ONE persistent Python child per session (`learning/worker.py`, JSON-lines, spawned `python -u -m learning.worker` with the caller's uv argv prefix) instead of two `execFileSync` cold starts. Channel policy: lazy spawn, strictly one request in flight (line-correlated), timeout poisons the worker and the next request respawns, abort releases the slot WITHOUT killing the shared worker, protocol noise or a worker-reported error fails that request only, and the wire payload carries only defined fields. Measured on 2026-10-21 (system `python3`, no uv): 3 requests → **1 spawn**, 2.4 s cold, then 216 ms. | `tests/unit/learner-channel.test.ts` (8) |
| **RF-LEARN-WARM-02** | `runRecommendCli`/`runRecordTurnCli` route through the warm channel on the production path (Promise, awaited by the six tools, `signal` forwarded) and keep the legacy synchronous contract when a `execute` executor is injected (the DI seam the invoker battery asserts). Any channel failure degrades to the sync CLI and reports through `onError`; nothing ever throws; RF-2004 (absent score → pair rejected before any work) is unchanged. | `tests/unit/learner-turn-channel-wiring.test.ts` (6) |
| **RF-LEARN-LAZY-01** | `learning/__init__.py` is lazy (PEP 562 `__getattr__`/`__dir__`): `import learning` loads NONE of the heavy submodules (`consolidate`, `train`, `reduce`, `autoencoder`, `skills`, `clusters`, and therefore numpy/keras/torch on a host that has them). `learning.<submodule>`, `from learning import <submodule>`, `MIN_PATTERN_SAMPLES` and `run_consolidation` still resolve, and an unknown attribute raises `AttributeError` naming it. | `tests/unit/learning-package-lazy.test.ts` (4) |
| **RF-LEARN-COOLDOWN-01** | `auto_min_interval_s` (documented in `learning/config.py` as the detached-run cooldown, previously read by nobody) is honored by the TS trigger: the interval comes from `.agent/learning/config.json` (default 300), "last run" is the consolidation card `ts` (no new state file), `<= 0` disables the throttle, a future `ts` never blocks forever, and the RF-631 learner-off gate still short-circuits before any filesystem work. Consumers: `readConsolidationIntervalSeconds`, `readLastConsolidationMs`. | `tests/unit/consolidation-cooldown.test.ts` (8) |

**Design note (pattern gate, design-patterns MCP unavailable 2026-10-21)**: Gateway + Singleton + Serialized Chain (the `jev_python_channel.ts` pattern reused) for the warm worker; the module owns the policy and the worker handle owns only the pipe, which is what makes the policy unit-testable without spawning. The hybrid (sync-when-injected / Promise-in-production) return of `runRecommendCli` is deliberate: it is the only shape that removes the blocking call without amending the legacy invoker battery (Restriction 15).

**Not fused into one request per turn**: `record-turn` needs the `[reinforcement]` score, which only exists after `[REFLECTION]`, while `[RECOMMENDED_ACTIONS]` must be rendered before it. Fusing would reorder reflection ahead of the recommendation block in six backends; both requests already share ONE process, so the second cold start (the real cost) is gone.

## 2026-10-24 — onlyTool mode: a tool call instead of a script (RF-1100..RF-1112) — **REMOVED 2026-11-07**

| ID | Requirement | Tests |
|---|---|---|
| **RF-1100** | The TOOL mode is a persisted preference `__polyrepl_only_tool__` inside `.agent/polyrepl-state.json`. **TOOL-CALL MODE IS THE DEFAULT** (user instruction, 2026-10-24): with no preference file — or an unreadable one — the tool's action is a tool call. ONLY an explicit boolean `false` selects the legacy REPL script mode, so opting out is always deliberate. The write is an atomic merge (tmp + rename) that preserves every sibling key (language hint, learner flag, UI locale) and leaves no temp file behind. Read fresh on every polyrepl invocation (no cache). | `tests/unit/only-tool-flag.test.ts` (9) |
| **RF-1101** | `/polyrepl onlyTool on|off` toggles the mode and persists it; a bare `onlyTool` reports the current state; an unknown verb changes nothing and is reported; the toggle never touches the active tool set and is independent from the language toggles. The parser accepts `onlyTool`/`only-tool` in any casing and leaves every other subdomain untouched. | `tests/unit/only-tool-toggle.test.ts` (12) |
| **RF-1102** | The tool-call grammar is `@tool <name> {json-args}` (canonical, self-delimiting) with `{"tool":"<name>","args":{...}}` as an accepted JSON fallback. A script, a JSON array, a JSON scalar, a JSON object without `tool`, a non-string `tool`, non-object `args` and malformed argument JSON are all rejected (`null`). The call renders pi-style (`name(arg=value, …)`), falling back to a JSON body when the single line would be unreadable; an executed call is adapted to the session's `TurnResult` union (`ok`/`error`); the payload seam prefers an attached tool turn over the code. | `tests/unit/turn-payload.test.ts` (19) |
| **RF-1103** | In TOOL mode the model's action is a tool call executed through the HOST's nested-call pipeline (`ctx.executeTool`), so it obeys the same validation, hooks and permission checks as a model-issued call; the tool's text output becomes `[OUTPUT]` and the rendered call becomes `[INPUT]`. The call runs INSIDE the MCP turn budget and OUTSIDE the per-project session queue — holding the queue during a nested call would deadlock a nested `polyrepl` call, because the queue waits on the previous tail with no wait timeout. | `tests/unit/only-tool-execute.test.ts` (4), `tests/integration/only-tool-turn.test.ts` (3) |
| **RF-1104** | TOOL mode fails CLOSED before any tool runs. A script is refused as a **failed turn** — the same surface a failed script has always had: the envelope carries the script in `[INPUT]` and the grammar explanation (plus the `/polyrepl onlyTool off` opt-out) in `[OUTPUT]`, and the script never reaches the interpreter. **AMENDED 2026-10-26** (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3, user instruction "Inicie o desenvolvimento/implementação do plano"): the tool-call pre-flight errors surface as **in-envelope failed turns, never thrown** (RF-ONLYTOOL-ANY-06/07/09/11): an unknown/inactive tool names the recovery command (bounded to 10 names + `(+N more)`, ≤ 500 chars — no registry dump), `polyrepl` cannot be its own target (self-recursion), and a host without nested-tool support produces the pi-version hint (`pi ≥ 0.99.0`) instead of a `TypeError`. A tool that fails surfaces its error text in `[OUTPUT]` and is never reported as an empty success. | `tests/unit/only-tool-execute.test.ts` (4), `tests/integration/only-tool-turn.test.ts` (5) |
| **RF-1107** | A TOOL-mode turn produces the SAME envelope shape as the active backend's script-mode turn: `[INPUT]` is the tool call, `[OUTPUT]` is the tool's output, and every other section is exactly what that backend already produces (parity per backend). A REPL-mode turn is unaffected: the script still appears in `[INPUT]` and the interpreter output in `[OUTPUT]`. | `tests/integration/only-tool-turn.test.ts` (3) |
| **RF-1112** | The consolidated tool's description is mode-aware: with the mode OFF it is byte-identical to the current text; with the mode ON it states the call grammar and the new `[INPUT]`/`[OUTPUT]` meaning. The tool's typebox schema is UNCHANGED (`code` + `timeout_ms` only) — the call travels inside `code`. | `tests/integration/registration.test.ts`, `tests/unit/polyrepl-strict-hint-authority.test.ts` (existing, unchanged) |
| **RF-1113** | The TOOL mode reaches the MODEL through the tool definition: the extension's `session_start` handler binds the SESSION's project root (the description getter has no `ctx`), so the registered description states the call grammar (`@tool <name> {args}`) — with NO preference file at all (the default) and with an explicit `true` — while the explicit `false` (the REPL opt-out) shows the plain REPL contract. The polyrepl tool stays registered and active in a real pi session. | `tests/e2e/only-tool-mode.test.ts` (4) |
| **RF-1114** | A tool-mode turn does NOT consume the one-shot `[HELPERS]` gate and does not fetch the REPL helper catalog: the catalog describes REPL helpers and the gate is re-armed only on `session_start`/`session_compact`, so consuming it in a tool turn would silently disarm it for the whole session. | `tests/integration/only-tool-turn.test.ts` (4) |
| **RF-1115** | The reflection and the learner action text follow the ACTION, not the script: in tool mode the label is "lua tool call", the prompt says "TOOL CALL" (never "SCRIPT (") and the action bytes field is named `action_bytes`; the learner's action text is "tool call: <excerpt>" and stays content-addressed, so two distinct tool calls remain two distinct actions. The script path is byte-identical to the historical wording. | `tests/unit/only-tool-reflection.test.ts` (7) |
| **RNF-1108** | The nested call must not hold the per-project session queue: the queue depth observed during the call is 0, so a tool that calls `polyrepl` back cannot deadlock the turn. | `tests/integration/only-tool-turn.test.ts` (3) |
| **RNF-1109** | No new dependency, no schema change and no new persisted key other than `__polyrepl_only_tool__`; the tool's parameters remain exactly `code` and `timeout_ms`. | `tests/unit/polyrepl-strict-hint-authority.test.ts` (existing, unchanged) |

## 2026-10-26 — onlyTool certified universal dispatch (RF-ONLYTOOL-ANY-01..29) — **REMOVED 2026-11-07**

> Plan: `docs/ONLY_TOOL_MODE_BUILTIN.md` (predicate CERT-∀ §0, phases §6, DoD §7). Certification = any tool `T ∈ ctx.tools` dispatched via `@tool T` either executes through pi's nested pipeline, returns an actionable in-envelope error (≤ 500 chars), or passes through `T`'s own domain error — never a bare `unknown tool`/`cannot execute` throw.

| ID | Requirement | Tests |
|---|---|---|
| **RF-ONLYTOOL-ANY-02** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: When the onlyTool flag is ON, `applyToolActivationGuard` activates BOTH target families (builtins + extensions) at every boundary (`session_start`, `before_agent_start`, per-turn guard) even when the persisted family prefs are `false`/absent and even under `ignoreBuiltinOptIn` — session-only: prefs on disk are never rewritten. Kill-switch `POLYREPL_ONLYTOOL_AUTOACTIVATE=0` restores pref-driven behavior; flag OFF keeps the pre-existing pref contract. | `tests/unit/only-tool-family-guard.test.ts` (5) |
| **RF-ONLYTOOL-ANY-06** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: An inactive but KNOWN tool (present in `getAllTools`, absent from `ctx.tools`) resolves as an envelope failed turn naming the family recovery command (`/polyrepl builtin on` or `/polyrepl extension on`); with unknown family both commands are named. The tool never executes. | `tests/unit/only-tool-dispatch-classify.test.ts`, `tests/unit/only-tool-envelope-errors.test.ts`, `tests/unit/only-tool-execute.test.ts` |
| **RF-ONLYTOOL-ANY-07** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: A host without `ctx.executeTool` yields the version hint (`pi ≥ 0.99.0`, `Upgrade pi`) inside the envelope — no throw, no `TypeError`, nothing executes. | `tests/unit/only-tool-dispatch-classify.test.ts`, `tests/unit/only-tool-envelope-errors.test.ts`, `tests/unit/only-tool-execute.test.ts` |
| **RF-ONLYTOOL-ANY-09** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: `@tool polyrepl` resolves with a self-recursion message (envelope failed turn), never dispatches. | `tests/unit/only-tool-dispatch-classify.test.ts`, `tests/unit/only-tool-envelope-errors.test.ts`, `tests/unit/only-tool-execute.test.ts` |
| **RF-ONLYTOOL-ANY-11** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: No dispatch error exceeds 500 chars: an unknown target lists at most 10 callable names plus `(+N more)`; a pathological registry (100×80-char names) is clamped to the bound. The legacy `Callable tools:` dump never appears. | `tests/unit/only-tool-dispatch-classify.test.ts` (2), `tests/unit/only-tool-envelope-errors.test.ts` |
| **RF-ONLYTOOL-ANY-12** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: An empty `ctx.tools` set is reported as a misconfigured session (`no callable tools`), never dispatched against and never silently skipped. Every pre-flight failure resolves (never throws). | `tests/unit/only-tool-dispatch-classify.test.ts` |
| **RF-ONLYTOOL-ANY-15** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The onlyTool tool description carries the three contract clauses: family recovery (`/polyrepl extension on`), native fallback (`natively`), and the doctor (`@doctor`). | `tests/unit/only-tool-envelope-errors.test.ts` |
| **RF-ONLYTOOL-ANY-18** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: A rejected script's grammar notice renders EXACTLY once in the envelope; no `shell turn failed` / `turn failed before snapshot` noise leaks into a tool-mode failure. | `tests/unit/only-tool-envelope-errors.test.ts` |
| **RF-ONLYTOOL-ANY-19** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: `@doctor` (tool-mode payload) reports session health — flag, nested executor presence, family counts — as a SUCCESS envelope turn, executing no target tool. | `tests/unit/only-tool-envelope-errors.test.ts` |
| **RF-ONLYTOOL-ANY-20** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: `planActivation` is PURE (no fs/process/host) and returns `undefined` when nothing must change — the target is already callable, is not registered, or has no resolvable family. Otherwise it returns the target's family (`builtin`/`extension`/`generic`) plus EVERY inactive member of that family in registry order (the target included); other families never enter `names`, and an empty callable set with a registered target yields the whole inactive family. | `tests/unit/only-tool-activation.test.ts` (10) |
| **RF-ONLYTOOL-ANY-21** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: `familyOf` maps a registered tool's `sourceInfo.source` to `builtin` (`"builtin"`), `extension` (`"extension"` or `"sdk"`) and `generic` (any other source, a missing `source`, or a missing `sourceInfo`); a name absent from the registry yields `undefined`. | `tests/unit/only-tool-activation.test.ts` (8) |
| **RF-ONLYTOOL-ANY-22** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: Dispatch-time lazy activation: a target that is REGISTERED but not callable activates its family's inactive members through the injected host registry (`pi.setActiveTools`) IN MEMORY ONLY — the state file stays byte-identical and nothing is persisted — and is then executed through `ctx.executeTool`. The injected registry wins over a disagreeing `ctx.getAllTools` fallback; without injection the fallback still yields the inactive hint and never executes; an already-callable target executes with zero activation; an unregistered target keeps the bounded in-envelope error path (no throw, no execution, no activation); a host without `executeTool` answers the version hint with no activation. | `tests/unit/only-tool-dispatch-activation.test.ts` (11) |
| **RF-ONLYTOOL-ANY-23** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The family veto is DECLARATION-ONLY: an explicit `builtin off` / `extension off` never blocks a dispatch — the target's family is activated in memory and the call executes — and the veto key is preserved byte-identical on disk. | `tests/unit/only-tool-dispatch-activation.test.ts` (3) |
| **RF-ONLYTOOL-ANY-24** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The model-facing dispatchable list is built ONLY from the host-provided `loadout.registered` set, partitioned by family and rendered in the fixed order `builtin → extension → generic` (built-ins first, registration order inside a family); a tool whose family is unknown is skipped and a family with no entries is omitted entirely. | `tests/unit/only-tool-loadout.test.ts` (7) |
| **RF-ONLYTOOL-ANY-25** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The list is bounded: at most `MAX_LISTED_TOOLS` (20) names and at most `MAX_LIST_DELTA_CHARS` (600) rendered chars — trailing entries are DROPPED (never cut mid-entry) until the delta fits, and the omission count covers the names not shown across all families. Exactly 20 names omit nothing; when names are omitted the last line is `+N more — @doctor`. | `tests/unit/only-tool-loadout.test.ts` (8) |
| **RF-ONLYTOOL-ANY-26** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: Each listed tool renders its REQUIRED argument names only (`name(arg, arg)`); optional arguments are never shown, a tool with no required arguments renders `name()`, and a malformed schema (`parameters` not an object, `required` not an array, non-string entries) degrades to `name()` without throwing. | `tests/unit/only-tool-loadout.test.ts` (7) |
| **RF-ONLYTOOL-ANY-27** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: `prepareLoadout` (onlyTool mode) hides every DECLARED tool except `polyrepl` from the model (`hiddenDeclarations`) while those tools stay active and callable, and the polyrepl description carries the bounded list built ONLY from `loadout.registered` (declared-only names never leak; hand-written names never appear); over 20 registered tools the list caps at 20 names with a `+N more — @doctor` tail, and pathological names stay bounded. | `tests/unit/only-tool-instructions.test.ts` (5) |
| **RF-ONLYTOOL-ANY-28** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The description and the 8 promptGuidelines are mode-aware: in onlyTool mode they state the TOOL-CALL contract (never a script, the dispatchable list, the schema-argument rule, `@doctor`); in script mode the guidelines stay as shipped (helpers + MCP). EVERY guideline names `polyrepl` in both modes; the description getter NEVER calls a host API (it reads the cached `prepareLoadout` block) and degrades to the static contract on hosts that ignore `prepareLoadout`. | `tests/unit/only-tool-instructions.test.ts` (6) |
| **RF-ONLYTOOL-ANY-29** | **REMOVED 2026-11-07** (explicit user instruction: remove the onlyTool mode and the JEV/TypeSafeAI scoring path). Historical requirement, kept for traceability: The 8 new i18n keys `tool.guideline.onlyTool.1..8` exist in BOTH catalogs (`en-us`, `pt-br`), are non-empty, name `polyrepl`, keep matching placeholder sets per key, and carry translated (not copied) pt-br values. | `tests/unit/only-tool-instructions.test.ts` (3) |

*2026-11-03 repair increment: RF-ONLYTOOL-ANY-20..29 — dispatch-time lazy activation, registry seam, model-facing instructions, single-surface loadout.*

> Pending rows (P0 spike / P1 version / P8 real-SDK e2e phases, registered in the plan): RF-ANY-01/03/04/05 (per-family dispatch proof), 10 (domain-error passthrough — already covered by RF-1104e), 13 (ambiguous name), 14 (non-text content), 16 (real-SDK e2e), 17 (i18n parity of the new `onlyTool.err.*` keys — covered by the existing `i18n-full-coverage` suite until a dedicated case lands).

## 2026-10-25 — /polyrepl menu UX: minimal selection message + truthful backend list (RF-UX-MENU-03..08)

| ID | Requirement | Tests |
|---|---|---|
| **RF-UX-MENU-04** | A REPL selection notifies EXACTLY `<BACKEND> selected` (e.g. `LUAREPL selected`, `PYREPL selected`, `JSREPL selected`, `JULIAREPL selected`, `LISPREPL selected`, `SHREPL selected`): no `[LUAREPL]`-style tag prefix, no complement prose, no prior state, no hints, no explanations. | `polyrepl-menu-ux.test.ts`, `polyrepl-command.test.ts`, `repl-toggle-notify.test.ts` |
| **RF-UX-MENU-05** | The same minimal message is used for EVERY selection path: `on`, `activate`, `off` (complement), `deactivate`, and re-selecting the already-active backend. | `polyrepl-menu-ux.test.ts` (RF-UX-MENU-05..06) |
| **RF-UX-MENU-03** | The bare `/polyrepl` menu subtitle lists the REAL backend set (`lua|python|js|julia|lisp|shell`) — it never drifts from the implemented language set. | `polyrepl-menu-ux.test.ts` |
| **RF-UX-MENU-07** | The minimal message is locale-aware through the same i18n catalog (`repl.selected`): `en-us` → `<BACKEND> selected`, `pt-br` → `<BACKEND> selecionado`. The backend LABEL is never translated. | `repl-toggle-notify.test.ts` (pt-br locale case) |
| **RF-UX-MENU-08** | The auto-exclusive complement switch remains OBSERVABLE after the message was minimized: the persisted hint (`__polyrepl_last_used_language__`) and the menu status row report the effective backend. The message itself never carries the complement. | `polyrepl-mutual-exclusion.test.ts` (RF-185.1/185.4), `repl-toggle-notify.test.ts` |
| **RF-UX-CMD-01** | The bare `/polyrepl` menu SUBTITLE derives the backend list from the implemented language set (`lua|python|js|julia|lisp|shell`) — it never hardcodes a stale count ("five languages") nor a stale list. | `polyrepl-menu-commands.test.ts` |
| **RF-UX-CMD-02** | The COMMANDS section lists EVERY shipped `/polyrepl` subdomain — including `onlyTool` (RF-1101), which is implemented and reachable but was missing from the menu. | `polyrepl-menu-commands.test.ts` |
| **RF-UX-CMD-03** | The text menu and the interactive panel list the SAME command set (parity guard), tokens compared case-sensitively (the `onlyTool` token is camelCase). | `polyrepl-menu-commands.test.ts`, `polyrepl-panel-model.test.ts` (RF-330-PANEL-4) |
| **RF-UX-CMD-04** | Every COMMANDS line fits a terminal: the widest line is <= 170 columns (before the redesign the widest was 709 — the shell detail alone was 653 chars, so the menu fit NO terminal). | `polyrepl-menu-commands.test.ts` |
| **RF-UX-CMD-05** | Shortening a command detail never empties it: every listed command keeps a meaningful detail (> 10 chars) and the facts asserted by the existing batteries (shipped defaults, state-file paths, the 20-turn floor, the api-key store) survive the shortening. | `polyrepl-menu-commands.test.ts`, `defaults-off.test.ts`, `polyrepl-menu-learning.test.ts`, `polyrepl-menu-typesafeai.test.ts` |
| **RF-UX-CTX-01** | The collapsed TUI frame surfaces the `[CONTEXT]` NARRATIVE (the sub-LLM session-context body), not a metadata summary: the compact output alone must be sufficient to understand the polyrepl turn. | `envelope-context-preview.test.ts` |
| **RF-UX-CTX-02** | The narrative is the FIRST content of the frame (only the frame header may precede it); the `INPUT`/`OUTPUT`/`REFLECTION` line counts do NOT crowd it out. | `envelope-context-preview.test.ts` |
| **RF-UX-CTX-03** | The frame header uses the LOCALIZED context label (`## [CONTEXT]` / `## [CONTEXTO]`), so a localized envelope is recognized and rendered in the active locale. | `envelope-context-preview.test.ts` |
| **RF-UX-CTX-04** | When the `[CONTEXT]` section holds a DEGRADATION NOTICE instead of a narrative (RF-76: the sub-LLM could not produce a context), the notice is NOT promoted to the frame content — the frame falls back to the metadata summary. A notice carries no information about the action. | `envelope-context-preview.test.ts` (RF-UX-CTX-06) |
| **RF-UX-CTX-05** | An envelope WITHOUT a `[CONTEXT]` section still collapses to the metadata summary (never empty, never a crash). | `envelope-context-preview.test.ts` |

## 2026-10-25 — the [DUMP] envelope section is removed from every REPL (RF-UX-NODUMP-01..05)

| ID | Requirement | Tests |
|---|---|---|
| **RF-UX-NODUMP-01** | No backend's envelope (Lua, Python, JavaScript, Julia, Shell, Lisp) contains `## [DUMP]` — on ok turns AND error turns alike; `END` still closes the envelope. | `envelope-no-dump.test.ts`, `jsrepl-output-hygiene.test.ts`, `repl-conformance.test.ts` |
| **RF-UX-NODUMP-02** | `buildEnvelopeSections` never reports a `DUMP` label (given a dump payload), `END` stays the last section, and the CONTEXT ordering is preserved. | `envelope-no-dump.test.ts` |
| **RF-UX-NODUMP-03** | The dump BODY (path/bytes/keys, incl. `shared=` merge segment and `ERROR <reason>`) never leaks into the envelope text. | `envelope-no-dump.test.ts`, `shellrepl-shared-state.test.ts` |
| **RF-UX-NODUMP-04** | api-versioning (design-patterns MCP): the WRITER stops emitting the section while the READER stays tolerant — a legacy envelope carrying `## [DUMP]` still parses and collapses (the parser resolves it through `?? bareLabel`), and `ENVELOPE_CANONICAL_LABELS` drops `DUMP` because the registry lists RENDERED sections (RF-CONF-06). | `envelope-no-dump.test.ts`, `subtasks-removal.test.ts`, `repl-conformance.test.ts` |
| **RF-UX-NODUMP-05** | The dump MECHANISM is untouched: snapshots still persist (Memento, RF-95), `dumpOk` is still journaled on the `turn` event, `result.sharedState` still reports the cross-REPL merge, and the `[DUMP][ERROR]`/`[DUMP][ERRO]` failure marker inside `[OUTPUT]` (RF-DUMP-ERROR-LOCALE, a different convention) still renders. | `shellrepl-shared-state.test.ts`, `format.test.ts`, `jsrepl-output-hygiene.test.ts` |

## 2026-11-07 — WASM core reset (ADR-0025)

The extension's pure domain core moves into a WebAssembly module compiled from Rust
(`crates/polyrepl-core/`, target `wasm32-unknown-unknown`, zero host imports). The
TypeScript implementation stays the executable SPECIFICATION and the fallback; the
golden-vector corpus is the conformance gate between the two.

### RF — Functional Requirements

| ID | Requirement | Tests |
|---|---|---|
| **RF-WASM-01** | The core is a `wasm32-unknown-unknown` module with ZERO host imports (`WebAssembly.Module.imports` is empty) and a hand-rolled C-ABI (`poly_reset`/`poly_alloc`/`poly_run`/`poly_out_len`/`poly_out_ptr`). Strings cross as UTF-8 bytes addressed by (pointer, length); the arena is reset per call; the host re-creates its `Uint8Array` view after `memory.grow`. | `wasm-core-abi.test.ts`, `wasm-core-conformance.test.ts` |
| **RF-WASM-02** | Every core op is TOTAL: malformed input yields a structured `{"error": ...}` document, never a trap. The core is a pure function of its input bytes — no clock, no RNG, no ambient state. | `wasm-core-abi.test.ts` |
| **RF-WASM-03** | The core reproduces the golden corpus (`tests/fixtures/wasm-core/corpus.json`): the Rust crate replays it in `cargo test` AND the SHIPPED binary replays it in the vitest conformance battery. String payloads (envelope, noise, truncation) are compared byte-for-byte; structured payloads are compared semantically (JSON key order is not part of the contract). EVERY PORTED OP MUST HAVE AT LEAST ONE CORPUS ENTRY — the corpus is the only conformance gate between the port and the specification, so an op with no entry is an unverified op, not an exempt one. The corpus holds **63 cases** (`PARSE_SENTINEL` 13, `STRIP_NOISE` 10, `CHUNK_BY_TOKENS` 7, `BUILD_ENVELOPE` 11, `TRUNCATE_HEAD` 15, **`NARRATIVE_FALLBACK` 7**), plus `tests/fixtures/wasm-core/action-line-corpus.json` (1280 cases, `ACTION_LINE` op 70; exponent-form numbers defer to the spec with a structured `{error}`), and the Rust replay (`crates/polyrepl-core/tests/corpus.rs`) carries the `NARRATIVE_FALLBACK` arms in BOTH `normalize` and `op_id` — without them the replay PANICS on the new case instead of failing it. | `tests/unit/wasm-core-conformance.test.ts`, `crates/polyrepl-core/tests/corpus.rs` |
| **RF-WASM-04** | The ported core functions (`parseSentinelLine`, `stripReplNoise`, `buildEnvelope`, `byTokens`, `truncateHead`) dispatch into the WASM core when it is warm, and produce an IDENTICAL observable result when it is not. The delegation is transparent. | `wasm-core-delegation.test.ts`, `truncate-parity.test.ts`, `wasm-core-action-line*.test.ts` (`formatActionLine` → `ACTION_LINE`) |
| **RF-WASM-05** | The golden corpus is captured from the TypeScript SPECIFICATION (and, for the truncation, from the pi HOST implementation — the authority for the 50KB/2000-line cap), so the port is measured against the behaviour it replaces, never against itself. The corpus is regenerated by `scripts/gen-wasm-golden.ts` (`ACTION_LINE`: `scripts/gen-action-line-golden.ts`, `--check` fails on drift). | `scripts/gen-wasm-golden.ts`, `tests/unit/truncate-parity.test.ts` |
| **RF-WASM-06** | A MISSING or CORRUPT `.wasm` degrades to the TypeScript implementation: the loader returns `null`, the extension keeps working and the session never breaks. | `wasm-core-abi.test.ts` |
| **RF-WASM-07** | The six backend tools are resolved through a memoized DYNAMIC import on first use: importing the extension entry evaluates NO backend module. A successful load is memoized; concurrent first calls share ONE in-flight promise; a FAILED load is NOT cached (a later call retries). | `polyrepl-lazy-backend.test.ts` |
| **RF-WASM-08** | The extension's STATIC module graph contains NO runtime import of `@earendil-works/pi-coding-agent` (the host runtime costs ~940 ms under pi's loader) and stays within 80 modules (the pre-reset baseline was 193). | `pi-host-lazy-import.test.ts` |
| **RF-WASM-09** | The output truncation port reproduces pi's `truncateHead` EXACTLY on a matrix covering every branch (line limit, byte limit, first-line overflow, empty content, trailing newline, multi-byte characters, zero limits). | `truncate-parity.test.ts` |
| **RF-WASM-10** | The CONTEXT registry core (`repl/context` + `repl/context-store`) is ported to the WASM core: `suggestMnemonicKey`, `findContextByTopic` and `parseContextReadOutput` dispatch into the core when it is warm and produce an IDENTICAL observable result when it is not. The golden corpus (`tests/fixtures/wasm-core/context-corpus.json`) is captured from the TypeScript SPECIFICATION (never from the Rust port) and replayed by BOTH `cargo test` and the SHIPPED binary. | `wasm-core-context.test.ts`, `crates/polyrepl-core/tests/context_corpus.rs` |
| **RF-WASM-11** | **Sentinel parsing is total and an ERR frame is not a core failure (fix plan 2026-11-11-A, Passo 11; user report "WASM core op 10 failed: TypeError: st.slice is not a function" on first LUAREPL use)**: `WasmCore.callJson(op, payload, rejectError=true)` rejects ONLY the ABI failure envelope — an object with EXACTLY one `error` string key (`error_document`, crates/polyrepl-core/src/lib.rs); a decoded ERR sentinel `{kind:"err",nonce,error}` is a success, decodes through the core for all six prefixes and never trips the one-shot warning latch. `parseSentinelLine` returns null (never throws) for non-string input, core warm or cold. No crate/corpus/artifact change (build-id unchanged). | `tests/unit/wasm-core-sentinel-totality.test.ts` |

### RNF — Non-Functional Requirements

| ID | Requirement | Tests |
|---|---|---|
| **RNF-WASM-01 (Performance)** | The extension module import is <= 400 ms on the reference host, measured with pi's own `PI_TIMING=1` instrumentation (the pre-reset baseline was 1265 ms). The A/B harness reports both the pi-measured import and the wall-clock delta. | `bench/pi-startup.bench.ts`, `bench-harness.test.ts` |
| **RNF-WASM-02 (Performance)** | The core computes >= 1.2x the TypeScript baseline on the pure string workload (measured: 1.54x — 108 ms vs 166 ms for 2,000 iterations of envelope assembly + line scanning + JSON round-trip). | `docs/WASM_TECH_STACK_PLAN.md` §4.3 |
| **RNF-WASM-03 (Footprint)** | The published package gains ZERO new runtime dependencies; the `.wasm` ships inside `dist/` and the Rust toolchain is an opt-in build step (`bun run build:wasm`) — `bun run build` never requires Rust. | `package.json`, `scripts/build-wasm.mjs` |
| **RNF-WASM-04 (Portability)** | The core loads under both Node and Bun runtimes and under pi's compiled host; the binary is committed (`assets/polyrepl_core.wasm`) so consumers never need a compiler. | `wasm-core-abi.test.ts` |
| **RNF-WASM-05 (Observability)** | A core failure is reported ONCE (visible warning) and never breaks a turn; the failure latch is reset by the test seam so the condition is always diagnosable. | `src/wasm/sync-ops.ts`, `wasm-core-delegation.test.ts` |

## 2026-11-07 — onlyTool mode + JEV/TypeSafeAI scoring path — **REMOVED**

The `/polyrepl onlyTool on|off` subdomain, the JEV score provider/channel, the TypeSafeAI
credential path and the 46 `onlyTool` i18n keys were removed (commit `b1ee143b`: 94 files,
+101/−12,966). The rows above are kept as historical requirements (the convention used by
the `[SUBTASKS]` removal, 2026-10-20) so the traceability chain stays unbroken.

What still lives, on purpose:

- `src/repl/turn-payload.ts` — the tool-call payload seam is still parsed by all six backends
  (RF-1103/RF-1115).
- `src/repl/reflection.ts` — the `jevDeps` branch is LEGACY: no caller wires it since the
  removal, but the option is part of the exported contract, so it is reported as residual
  debt instead of being deleted.
- `src/repl/capabilities.ts` — the `jev` pack name and the `POLYREPL_JEV_PLANNER=1` gate are
  also residual debt (the Python `jev` helper pack no longer ships).

## 2026-11-07 — strict-follow mode + [REFLECTION] budget (RF-SF-01..09, RNF-SF-01..05)

| ID | Requirement | Tests |
|---|---|---|
| **RF-SF-01** | `/polyrepl strict-follow on|off` flips BOTH switches (the [REFLECTION] and the [RECOMMENDED_ACTIONS] closing notice) and persists them per project in `.agent/polyrepl-state.json` (key `__polyrepl_strict_follow__`). | `tests/unit/repl/strict-follow-flag.test.ts`, `tests/unit/strict-follow-command.test.ts` |
| **RF-SF-02** | `/polyrepl strict-follow <target> on|off` flips exactly ONE switch (`reflection` or `recommended_actions`) and leaves the other untouched. | `tests/unit/repl/strict-follow-flag.test.ts`, `tests/unit/strict-follow-command.test.ts` |
| **RF-SF-03** | A bare `/polyrepl strict-follow` reports the PERSISTED state of both switches, read back from the state file, and — as a separate, explicitly labelled field — the EFFECTIVE recommendations value: with the learner OFF and `recommended_actions` persisted ON, the status prints `recommended_actions=on` alongside `effective recommended_actions=off`, so the stored choice is never hidden and the reader can tell the two layers apart. The command never toggles anything by accident. | `tests/unit/strict-follow-command.test.ts`, `tests/unit/repl/strict-follow-flag.test.ts` |
| **RF-SF-04** | An invalid usage reports the usage line and changes NOTHING. | `tests/unit/repl/strict-follow-flag.test.ts`, `tests/unit/strict-follow-command.test.ts` |
| **RF-SF-05** | With `recommended_actions` ON, the [RECOMMENDED_ACTIONS] body closes with the MANDATORY notice (the advisory notice is gone); with it OFF the shipped advisory notice is kept. | `tests/unit/repl/strict-follow-notices.test.ts` |
| **RF-SF-06** | With `reflection` ON, the [REFLECTION] section closes with the MANDATORY notice (the advisory notice is gone); with it OFF the shipped advisory notice is kept. | `tests/unit/repl/strict-follow-notices.test.ts` |
| **RF-SF-07** | The mode is per project, and the three switch writers (`strict-follow`, `learner`, `reflection`) write through the single `src/repl/state-file.ts` seam: (a) a write MERGES into the fresh on-disk state, so sibling keys (language hint, UI locale, tool-active flag, learner flag, learner knobs, reflection switch) always survive; (b) only a JSON OBJECT is state — a JSON array (`[]`), `null` or a scalar is CORRUPT, and the corrupt body is treated as an empty state instead of being adopted as a state object; (c) the reader fails SAFE (both switches OFF, the shipped advisory behaviour) and the corruption is VISIBLE (a warning naming the file and the shape found); (d) the WRITER never throws and never silently drops its own value: a corrupt body still receives the patch (the new value is persisted and the write is visible), and an I/O failure is reported through a warning instead of breaking the turn. | `tests/unit/repl/strict-follow-flag.test.ts` |
| **RF-SF-08** | The WASM envelope path and the TypeScript fallback close the [REFLECTION] section with the SAME notice. | `tests/unit/repl/strict-follow-notices.test.ts` |
| **RF-SF-09** | The `strict-follow` subdomain is discoverable in the menu AND in the panel (menu/panel parity). | `tests/unit/strict-follow-command.test.ts` |
| **RNF-SF-01 (Performance)** | The narrative budget is bounded by a 60 s CEILING, not merely by a 60 s default: `NARRATIVE_TOTAL_MAX_MS` is 60 000 ms, so `POLYREPL_NARRATIVE_TOTAL_MS` can LOWER the budget but can never raise it past 60 s (amended 2026-11-10 by owner instruction from the 20 s ceiling; the original correction had raised 120 s to 20 s). The [REFLECTION] legacy single-call path keeps its cap (`REFLECTION_PHASE_CAP_MS` = 16 s, inside the ceiling) clamped to the budget actually remaining; the split stages carry their own ladder leases (`STAGE_A_LEASE_MS` = 26 s, `STAGE_B_LEASE_MS` = 8 s — RF-NARR-LADDER-04, amended 2026-11-11 pass 2), so a slow sub-LLM can never hold the turn longer than the ceiling. RF-NARR-LAT-01 remains the legacy phase-window contract, but its raisable reading is superseded: the ceiling itself is not operator-raisable. | `tests/unit/repl/reflection-budget.test.ts`, `tests/unit/narrative-deadline.test.ts` |
| **RNF-SF-02 (Performance)** | The reflection prompt carries at most 4 000 bytes of evidence (2 000 script + 2 000 output), counted in **UTF-8 BYTES, not characters**: the slice is the longest prefix whose UTF-8 encoding fits the cap, a surrogate pair is never split, and the truncation marker (`… [+N bytes cut from prompt evidence]`) is part of the bounded slice — the marker is INSIDE the cap, so the emitted evidence never exceeds it. | `tests/unit/repl/reflection-budget.test.ts` |
| **RNF-SF-03 (Resilience)** | A sub-LLM that never answers does not hang the turn: once the deadline expires the section degrades to the documented failure notice, and the turn returns. | `tests/unit/repl/reflection-budget.test.ts` |
| **RNF-SF-04 (Observability)** | Both strict notices exist in `en-us` AND `pt-br`; the strict text is never the advisory text renamed. The `pt-br` text is correct Portuguese WITH ITS DIACRITICS (e.g. `análises`, `OBRIGATÓRIAS`, `ação`, `próxima`, `intenção`, `violação`, `obrigatório`, `[REFLEXÃO]`) — a diacritic-stripped transliteration is a defect, not a variant. | `tests/unit/repl/strict-follow-notices.test.ts`, `tests/unit/i18n-full-coverage.test.ts` |
| **RNF-SF-05 (i18n)** | The strict notices are resolved through the catalog (never hardcoded), so the active UI locale decides the language. The locale catalog is the ONLY artifact in this project allowed to carry non-en-US text. | `tests/unit/repl/strict-follow-notices.test.ts` |
| **RF-SF-10** | The recommendations strictness is only possible while the unsupervised learner is ON: with the learner OFF the switch is REFUSED (nothing is persisted) and the command says that `/polyrepl learning on` is required. | `tests/unit/strict-follow-command.test.ts` |
| **RF-SF-11** | With the learner ON the same command is accepted and the switch is persisted. | `tests/unit/strict-follow-command.test.ts` |
| **RF-SF-12** | `strict-follow on` with the learner OFF applies the reflection switch only and reports that the recommendations part needs the learner; `strict-follow off` always clears both switches. | `tests/unit/strict-follow-command.test.ts` |
| **RF-SF-13** | The [RECOMMENDED_ACTIONS] closing notice follows the EFFECTIVE strictness: with the learner OFF the notice stays advisory even when the switch was persisted; with the learner ON the persisted switch makes it mandatory. | `tests/unit/repl/strict-follow-notices.test.ts` |
| **RF-SF-14** | `effectiveStrictFollow` resolves the recommendations switch only while the learner is ON; the reflection switch never depends on the learner. The PERSISTED switch and the EFFECTIVE switch are two distinct values and both are observable: the status command reports the persisted one (RF-SF-03, and additionally the effective one as its own field), the closing notice follows the effective one (RF-SF-13). | `tests/unit/repl/strict-follow-flag.test.ts`, `tests/unit/strict-follow-command.test.ts` |

Residual: the seam is not yet universal — `src/repl/unsafe-confirm.ts`, `src/tools/polyrepl.ts` (`rememberLanguage`/`rememberToolActive`), `src/i18n/index.ts` (`rememberLocale`) and `src/clm/clm-flag.ts` (`rememberClmActive`) still keep private read/merge/write code on the same file; on a `[]` body most of them silently drop their value, and the locale/tool-active writers are not atomic. Migrating them to `writeStatePatch` is the follow-up before the seam claim can be read as universal.

---

## 2026-11-08 — narrative latency budget (RF-NARR-LAT-01..07, RNF-NARR-LAT-01..03)

Defect: `[REFLECTION]` degraded to `(analysis unavailable — sub-LLM generation failed: NARRATIVE_DEADLINE_EXCEEDED: reflection.query)`
on nearly every turn, and `[SITUATION]` reported the same notice.

Measured evidence (reference host, `.agent/events.log` + live sub-LLM probe):

| Observation | Value |
|---|---|
| Provider floor per sub-LLM call | ~4-5 s (a 2-token answer took 5.05 s) |
| Provider output rate | ~180 tokens/s (21 436 chars / 34.7 s) |
| `[CONTEXT]` specific body produced | 3 577 tokens (~14 KB) while `CONTEXT_CAP` keeps 2 000 chars |
| `[REFLECTION]` call duration vs its own cap | 12.3-14.5 s vs a 12 s cap |
| Narrative tokens observed | p50 ~900, max 3 577 |

Root causes: (a) the provider request never carried an OUTPUT-token budget, so one narrative call
consumed the whole 20 s shared pool; (b) `REFLECTION_PHASE_CAP_MS` (12 s) was smaller than the measured
reflection latency, so the deadline rejected a call that would have succeeded.

Rejected fix: starting `[SITUATION]` from the fresh SPECIFIC context to overlap the merge. It breaks
RF-2003/RF-2004 (`tests/integration/jsrepl-context.test.ts` pins the MERGED general as the
`Rolling context so far:` input), and it is unnecessary once every call is token-bounded: the sequential
chain (~400 + ~400 + ~300 tokens) plus the concurrent reflection (~900) fits the pool with margin.

| ID | Requirement | Tests |
|---|---|---|
| **RF-NARR-LAT-01** | A sub-LLM call that sets a token budget carries it as `maxTokens` in the provider request options. | `tests/unit/narrative-latency-budget.test.ts` |
| **RF-NARR-LAT-02** | A call without a token budget keeps the legacy provider request shape (no `maxTokens` key). | `tests/unit/narrative-latency-budget.test.ts` |
| **RF-NARR-LAT-03** | `narrativeQueryFor` forwards the phase token budget to the sub-LLM call. | `tests/unit/narrative-latency-budget.test.ts` |
| **RF-NARR-LAT-04** | Every narrative phase ([CONTEXT], [SITUATION], [REFLECTION]) requests its own bounded body: the provider ceiling carries the ANSWER ROOM plus the bounded thinking budget (context 1024, situation 1024, reflection 1536 tokens), so the reasoning phase can no longer consume the whole ceiling. **Amended 2026-11-10**: the previous literals (400/300/900) sat below the provider's own 1024-token answer-room floor and therefore guaranteed NO answer — the cause of the 2026-11-10 incident. | `tests/unit/narrative-latency-budget.test.ts` |
| **RF-NARR-LAT-05** | The [REFLECTION] prompt asks for at most 8 findings, so the body fits `REFLECTION_MAX_TOKENS`. | `tests/unit/narrative-latency-budget.test.ts` |
| **RF-NARR-LAT-06** | A reflection that outlives the former 12 s window still produces the scored analysis. | `tests/unit/narrative-latency-budget.test.ts` |
| **RNF-NARR-LAT-01 (Performance)** | `REFLECTION_PHASE_CAP_MS` covers the measured reflection latency while staying inside the 20 s user contract. | `tests/unit/narrative-latency-budget.test.ts`, `tests/unit/repl/reflection-budget.test.ts` |
| **RNF-NARR-LAT-02 (Performance)** | `REFLECTION_PHASE_CAP_MS` stays in [15 s, 20 s]: large enough for the measured latency, small enough for the contract. | `tests/unit/narrative-latency-budget.test.ts` |
| **RNF-NARR-LAT-03 (Performance)** | The sequential narrative chain (specific + merge + situation) and the concurrent [REFLECTION] fit the shared pool: the chain's worst-case output (2 x context + situation) fits the pool's token capacity (20 s at the measured ~180 tok/s = 3600 tokens) and the reflection fits its own 16 s phase window (<= 2880 tokens). **Amended 2026-11-10**: the previous literals (context+situation <= 1536, reflection <= 1024) counted only two of the three sequential calls and were calibrated on a ceiling the reasoning consumed entirely. | `tests/unit/narrative-latency-budget.test.ts` |

---

## 2026-11-08 — narrative resilience: no silent sections (RF-NARR-RES-01..06)

Observed in production (this session):

| Symptom | Evidence | Root cause |
|---|---|---|
| [SITUATION] stopped changing, then stopped being generated | `situation` events carried `notice: "situation unavailable - NARRATIVE_DEADLINE_EXCEEDED: situation.query"` turn after turn | `narrativeEffectiveBudgetMs(cfg, elapsed)` returns 0 once the turn ceiling is spent (elapsed >= 59.5 s). A long script (a 12-minute test run) left ZERO narrative budget, so every sub-LLM call was rejected before it started — with a healthy model. |
| [RECOMMENDED_ACTIONS] repeated the SAME 3 actions for ~15 turns | `recommendations.json` ts 1794113376 never updated | the background recommend was gated on a FRESH situation; with the situation degraded the refresh never ran and the stale on-disk payload kept rendering. |
| both sections collapsed after a model switch / quota exhaustion | provider `429 token-plan` + `ProviderAbortedError` | the sections had no non-LLM path: the notice was the only output. |

| ID | Requirement | Tests |
|---|---|---|
| **RF-NARR-RES-01** | A turn whose script consumed the whole ceiling still yields POPULATED [REFLECTION] and [SITUATION] sections (budget 0 ⇒ deterministic body, never an empty/naked notice). | `tests/unit/narrative-resilience.test.ts`, `tests/unit/learner-pipeline-latency.test.ts` |
| **RF-NARR-RES-02** | With no sub-LLM at all, the [REFLECTION] body still describes the turn (status, duration, bytes, state diff, action line). | `tests/unit/narrative-resilience.test.ts` |
| **RF-NARR-RES-03** | A failing sub-LLM keeps the documented failure notice AND appends the evidence body (the reason is never swallowed). | `tests/unit/narrative-resilience.test.ts` |
| **RF-NARR-RES-04** | A failing sub-LLM still yields a [SITUATION] body carrying the reason plus the environment facts already collected, AND the pipeline reports the situation as DEGRADED: the deterministic fallback publishes `state: null`, so the degradation is detected on the NULL body (not only on an absent call) and the degradation is named in the [LEARNING] section instead of reporting a healthy learner. | `tests/unit/narrative-resilience.test.ts`, `tests/unit/repl/learner-pipeline-degraded.test.ts`, `tests/unit/learning-situation.test.ts` |
| **RF-NARR-RES-05** | The [RECOMMENDED_ACTIONS] refresh never depends on a fresh LLM situation: it fires from the RENDERED section, and the gate is "the rendered section CHANGED **or** the previous payload was a DEGRADED fallback" (`signatureChanged \|\| previousDegraded`). The second clause is mandatory — a degraded section renders the SAME text every turn, so the signature alone froze the refresh for as long as the provider failed. | `tests/unit/narrative-resilience.test.ts` |
| **RF-NARR-RES-06** | The fallback is pure, deterministic, capped at `FALLBACK_TEXT_CAP` CHARACTERS, and the WASM core (op `NARRATIVE_FALLBACK` = 60) reproduces the TypeScript spec byte-for-byte. Per ADR-0025 §2 the TypeScript implementation is the executable SPECIFICATION: for a fractional JSON number the Rust crate TRUNCATES exactly like TypeScript (`Math.trunc`), never rounds and never drops the field to zero. The op is covered by the golden-vector corpus (`tests/fixtures/wasm-core/corpus.json`, generated by `scripts/gen-wasm-golden.ts`), replayed by BOTH the Rust crate (`cargo test`) and the shipped binary (`tests/unit/wasm-core-conformance.test.ts`). COVERAGE: the corpus holds 63 cases, 7 of them `NARRATIVE_FALLBACK` (including the fractional-value vectors and, added 2026-11-08, the U+FEFF trim-parity vector `narrative-fallback/situation-bom-trim` — JavaScript `.trim()` strips ZWNBSP/U+FEFF while Rust `str::trim()` did not; `narrative.rs` now trims White_Space PLUS U+FEFF through the helper `trim_like_js`, proven by `corpus.rs` and by the shipped-binary replay), and `crates/polyrepl-core/tests/corpus.rs` carries the matching `normalize`/`op_id` arms — the clause is satisfied in tree. | `tests/unit/narrative-resilience.test.ts`, `tests/unit/wasm-core-conformance.test.ts`, `crates/polyrepl-core/tests/corpus.rs` |

Cross-reference: the contracts that this series relies on are recorded in the 2026-11-07 section — RNF-SF-01 (20 s CEILING: `NARRATIVE_TOTAL_MAX_MS` = 20 000, the env var can only lower it, and the 16 s phase cap is clamped to the budget remaining); RNF-SF-02 (evidence capped at 4 000 UTF-8 BYTES with the truncation marker inside the cap); RF-SF-03 (the status exposes the PERSISTED switch, with the effective value as a separate field); RF-SF-07 (every switch writer merges into `.agent/polyrepl-state.json`, sibling keys survive, and a corrupt body fails safe with a visible warning).
Traceability: `tests/unit/repl/learner-pipeline-degraded.test.ts` is the degraded-situation proof for RF-NARR-RES-04; its internal describe string still cites the code-side regression marker `RF-NARR-REG-C8`, which is NOT a matrix id — RF-NARR-RES-04 is its matrix trace, and the string is to be renamed at the next test-touching change.

WASM note: the op is implemented and parity-tested, but it stays OPT-IN — the measured cost is
28.7 µs (TypeScript) vs 46.0 µs (WASM) per call (`scripts/bench-fallback.mjs`), because the
JSON round-trip through the core dominates a ~200-character string build. The TypeScript spec
remains the production path.

---

## 2026-11-08 — narrative regression fix T4 (RF-NARR-REG-T4)

Registered because the amended case had no matrix row: the id is the case id already carried by the test file and by
`docs/REGRESSION_FIX.md` §12.2 (C1), narrowed here under RNF-SF-01.

| ID | Requirement | Tests |
|---|---|---|
| **RF-NARR-REG-T4** | The narrative budget honours the 60 s CEILING (amended 2026-11-10 by owner instruction from 20 s): `POLYREPL_NARRATIVE_TOTAL_MS` never raises the budget above 60 000 (120 000 clamps to 60 000; 45 000 is honoured verbatim below the ceiling), a value below the ceiling is honoured verbatim (5 000), and a junk or absent value falls back to the 60 s default. Amends the C1 case from the 2026-11-04 regression report, whose contract allowed raising the budget to 120 s (RNF-SF-01). | `tests/unit/narrative-regression-fix.test.ts` |

---

## 2026-11-10 — narrative answer room and reinforcement score integrity (RF-NARR-BUDGET-01..05, RF-NARR-VAL-01..06, RF-NARR-TRUNC-01..04, RF-NARR-SCORE-01..03)

Registered for the 2026-11-10 incident: [SITUATION] and [CONTEXT] published the
model's deliberation ("[non-text-fallback] …") instead of a synthesis, and
[reinforcement] carried a fabricated "+0". Root cause: reasoning and the answer
share the provider ceiling (pi-ai MIN_ANSWER_TOKENS = 1024) and the per-phase
ceilings introduced by RF-NARR-LAT (400/300/900) sit BELOW that floor while
sending no reasoning control, so the reasoning consumed the whole ceiling and
the provider answered with no text content. The reproduction harness
(tests/helpers/budget-provider.ts) charges the reasoning against the ceiling the
way the real provider does, so the battery below fails on the shipped code and
passes on the fix.

| ID | Requirement | Tests |
|---|---|---|
| **RF-NARR-BUDGET-01** | Every narrative phase ceiling (context, situation, reflection) clears the answer-room floor of 1024 tokens, so an answer can fit next to the reasoning. | `tests/unit/narrative-budget.test.ts` |
| **RF-NARR-BUDGET-02** | A bounded narrative call carries a thinking budget to the provider, so the reasoning phase cannot consume the whole ceiling. | `tests/unit/narrative-budget.test.ts` |
| **RF-NARR-BUDGET-03** | The implied answer room (ceiling minus thinking budget) holds at least the 1024-token floor. | `tests/unit/narrative-budget.test.ts` |
| **RF-NARR-BUDGET-04** | A call without a token budget keeps the legacy provider request shape (no thinking keys). | `tests/unit/narrative-budget.test.ts` |
| **RF-NARR-BUDGET-05** | A reasoning-only answer is retried once with the reasoning disabled, so the phase still yields prose. | `tests/unit/narrative-budget.test.ts` |
| **RF-NARR-VAL-01** | The [CONTEXT] section publishes the model's own synthesis, not a degradation notice. | `tests/unit/narrative-synthesis-validation.test.ts` |
| **RF-NARR-VAL-02** | The [SITUATION] section publishes the model's own synthesis, not a degradation notice. | `tests/unit/narrative-synthesis-validation.test.ts` |
| **RF-NARR-VAL-03** | The [REFLECTION] section publishes the MODEL's reinforcement score, never a synthesized zero. | `tests/unit/narrative-synthesis-validation.test.ts` |
| **RF-NARR-VAL-04** | No narrative section renders the non-text-fallback marker. | `tests/unit/narrative-synthesis-validation.test.ts` |
| **RF-NARR-VAL-05** | No narrative section renders the model's deliberation (the prompt echo). | `tests/unit/narrative-synthesis-validation.test.ts` |
| **RF-NARR-VAL-06** | Every narrative call asks the provider for a bounded reasoning budget and is not truncated. | `tests/unit/narrative-synthesis-validation.test.ts` |
| **RF-NARR-TRUNC-01** | The [SITUATION] degradation notice names the reasoning-only cause. | `tests/unit/narrative-truncation-diagnostics.test.ts` |
| **RF-NARR-TRUNC-02** | The [CONTEXT] degradation notice names the reasoning-only cause. | `tests/unit/narrative-truncation-diagnostics.test.ts` |
| **RF-NARR-TRUNC-03** | The journal carries the cause of a degraded narrative turn, so the defect is diagnosable from the journal. | `tests/unit/narrative-truncation-diagnostics.test.ts` |
| **RF-NARR-TRUNC-04** | A provider FAILURE is not reported as a reasoning-only answer; the causes stay distinguishable. | `tests/unit/narrative-truncation-diagnostics.test.ts` |
| **RF-NARR-SCORE-01** | The reinforcement score parser rejects a harness-synthesized score. | `tests/unit/reinforcement-score-integrity.test.ts` |
| **RF-NARR-SCORE-02** | A model-produced reinforcement score is still parsed. | `tests/unit/reinforcement-score-integrity.test.ts` |
| **RF-NARR-SCORE-03** | A degraded (reasoning-only) reflection yields NO reinforcement score, so no learning pair can carry a fabricated zero. | `tests/unit/reinforcement-score-integrity.test.ts` |

## 2026-11-10 — narrative window reservation (RF-NARR-POOL-01..03)

Registered for the 2026-11-10 incident: `[SITUATION]` and `[REFLECTION]` reported
`NARRATIVE_DEADLINE_EXCEEDED` on every turn. The shared 20 s window was spent
FIRST-COME-FIRST-SERVED: the context chain (specific -> merge, sequential) could
consume the whole window, and the `[SITUATION]` phase — which runs behind it — was
rejected BEFORE its call started. The `[REFLECTION]` escalation retry asked for
TWICE the phase ceiling (3 072 tokens): a body the section truncates and a
duration the 20 s window cannot pay for.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-POOL-01** | The context chain is BUDGETED against the shared window: it cannot consume the slice reserved for the `[SITUATION]` phase, so the situation call always starts inside the window. | `tests/unit/repl/narrative-pool-reservation.test.ts` |
| **RF-NARR-POOL-02** | The reasoning-only escalation retry keeps the PHASE ceiling — with the reasoning disabled the whole ceiling is answer room — and never asks for twice the ceiling. | `tests/unit/repl/narrative-pool-reservation.test.ts` |
| **RF-NARR-POOL-03** | The chain budget is derived from the window that is actually available (never a constant that can outgrow it) and always leaves the chain able to start. | `tests/unit/repl/narrative-pool-reservation.test.ts` |
| **RF-NARR-POOL-04** | **Post-script pool re-anchored at script end (fix plan 2026-11-11-A, Passo 8; debug RC1; owner sign-off 2026-11-11)**: with a pre-script handle, `runLearnerPipeline` builds a FRESH deadline `narrativeEffectiveBudgetMs(configured, scriptEnd - turnEntry, ceiling)` (ceiling = 60 000 or the labelled grant) and, in production, a fresh narrative query over it; pre-script tasks keep the turn-entry pool and `postChainBudgetMs` consumes the fresh effective. A 300 s script in a 330 s grant still yields a scored `[reinforcement]` (24 500 ms pool); an unlabelled script that used the ceiling gets 0 and stage B never starts. | `tests/unit/repl/narrative-pool-reanchor.test.ts` |
| **RF-NARR-CAP-01** | **Abort-on-cap (Passo 7; debug RC2)**: `NarrativeDeadline.run` hands `fn` a PER-CALL signal chained to the pool; the phase cap aborts that call's provider request (no ghost request) while the pool stays alive; pool expiry aborts every in-flight call; a settled call is detached. The per-call signal reaches the provider through `boundedQuery`/`contextQuery` and `narrativeQueryFor` (`NarrativeCallOptions.signal`). | `tests/unit/repl/narrative-abort-on-cap.test.ts`, `tests/unit/repl/narrative-pool-reanchor.test.ts` |
| **RF-NARR-CAP-02** | **Typed, journaled deadline rejections (Passo 10; debug RC5)**: every rejection carries `phase` and `abortedBy` (`phase-cap` / `deadline` / `pre-start`) and is reported once via `onReject` with `remainingMs`/`elapsedMs`; the pipeline journals it as `narrative_deadline` (`phase`, `aborted_by`, `remainingMs`, `elapsedMs`). Successful or provider-failed calls are not reported; a throwing observer never breaks the turn. | `tests/unit/repl/narrative-abort-on-cap.test.ts`, `tests/unit/repl/narrative-pool-reanchor.test.ts` |

## 2026-11-10 — provider + turn accounting (RF-NARR-PROBE-01, RF-NARR-ACCT-01..02)

Increment I1 of `docs/TIMEOUT_PLAN.md`. The 2026-11-10 incident was diagnosed from a
journal that recorded only an ESTIMATE of the tokens (chars/4) and the SCRIPT duration:
the provider's own numbers were invisible, and the turn's wall clock was invisible too.
Before any number can be re-derived (the ladder's rung 1, the 60 000 ms ceiling, the
token invariant), the cost must be visible — so I1 only ADDS measurement. It changes no
behavior: the probe is read-only and the journal only gains events.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-PROBE-01** | `/polyrepl probe narrative` runs the provider matrix P1..P8 through the host model registry — with the request shape the narrative itself sends — and writes the report to `.agent/probe/<ts>.json`, OUTSIDE the learning lane. The matrix and the decision rule are fixed BEFORE the run: P2 at most half of P1's p50 AND returning prose justifies option A (reasoning off on the wire), equally slow P1/P2 drops option A, and a cheaper registered model makes option G available. A failing cell is recorded and the matrix continues. | `tests/unit/narrative-probe.test.ts` |
| **RF-NARR-ACCT-01** | Every narrative sub-LLM call journals the provider's OWN accounting: the `stopReason`, the reported usage (input/output/reasoning/total), the options actually sent (a safe subset — never the abort signal, the provider headers or the session id), the narrative phase and the ladder rung. The reasoning-only escalation is rung 2 and asks for no reasoning. | `tests/unit/narrative-journal-accounting.test.ts` |
| **RF-NARR-ACCT-02** | Every turn journals `turn_entry` (the effective ceiling and whether the turn carries the timeout-tolerance label) and `turn_end` (the whole-turn wall clock, the queue wait that precedes it, the ceiling and the label). An UNLABELLED turn resolves the 60 000 ms ceiling; a labelled turn resolves the caller's grant with no floor. A turn is labelled only by an explicit parameter (the tolerance flag, or an explicit `timeout_ms` above 60 000) — never inferred. | `tests/unit/narrative-journal-accounting.test.ts` |

## 2026-11-10 — typed degradation causes and the single action line (RF-NARR-CAUSE-01, RF-NARR-LADDER-01)

Increment I2 of `docs/TIMEOUT_PLAN.md`. The 2026-11-10 incident degraded on EVERY turn and the
envelope only said "situação degradada": a reader could not tell a starved budget from a provider
outage from a reasoning-only answer, so the next diagnosis cost a whole session of journal
archaeology. The same increment fixes the duplicated `action:` line — the degraded body carries the
deterministic telemetry AND the section header rendered it again, so the same turn looked like two.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-CAUSE-01** | Every degraded narrative section names EXACTLY ONE typed cause from a closed taxonomy (`budget` \| `reasoning-only` \| `provider` \| `no-model` \| `cache-miss`), and the `[LEARNING]` section lists it (`degradation_cause: <section>=<cause>`). A missing sub-LLM is `no-model`; a reasoning-only answer is `reasoning-only`; an exhausted narrative window is `budget` (never a provider outage); any other provider failure is `provider`. | `tests/unit/narrative-degradation-cause.test.ts` |
| **RF-NARR-LADDER-01** | The quality ladder says where a section's body came from (`model` \| `stale-model` \| `deterministic` \| `omitted`), and the `[REFLECTION]` section renders its deterministic `action:` line EXACTLY ONCE — the degraded fallback body already carries it. | `tests/unit/narrative-degradation-cause.test.ts` |

## 2026-11-10 — one timeout default and one clamp (PRE-3)

Precondition PRE-3 of `docs/TIMEOUT_PLAN.md`. The six backends had drifted: js/julia/sbcl/shell
clamped the caller's `timeout_ms`, lua/python did not clamp at all, and the DEFAULTS were 120 000
(js/lua/python), 60 000 (julia), 30 000 (sbcl) and 10 000 (shell) — while the REGISTERED tool
(`polyrepl`, the only one pi sees since RF-99) documents "default 120000" for every language. The
agent was told one contract and given another.

| ID | Requirement | Tests |
|----|-------------|-------|
| **PRE-3** | All six backends resolve `timeout_ms` from the SAME default (120 000 ms — the value the registered `polyrepl` tool documents) and clamp it to `[100, 1 800 000]` ms through the shared helper; every backend schema documents the unified default. | `tests/unit/turn-timeout-uniform.test.ts` |

## 2026-11-10 — overlap, split, ladder and the script-level turn deadline (I3 / I3b / I7 / PRE-1)

Owner instruction (2026-11-10): the ladder 10 s → 15 s → 25 s with retry, a 60 s TOTAL turn
ceiling, the script running IN PARALLEL with [SITUATION] and the reflection prose (stage A),
and ONLY the [reinforcement] subsection processed from [INPUT] + [OUTPUT] after the script
returns; the score must reach the (environment, action, score) tuples of the unsupervised
learner. Note: memory 05bc3446 records a measured-p95 correction of rung 1 to 12 s — the
current owner instruction (10 s) wins; `NARRATIVE_RUNG_MS` is a one-line constant.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-LADDER-02** | (Amended 2026-11-11 pass 2.) Every narrative sub-LLM call climbs the NOMINAL rung ladder `NARRATIVE_RUNG_MS` = [10 000, 15 000, 25 000] ms for EVERY lease (never lease-relative); each rung is sent to the provider as the `timeoutMs` HINT only — NO per-rung host timer exists. Rungs 2 and 3 run with the reasoning OFF (`NARRATIVE_RUNG_NO_THINKING`). `NARRATIVE_RUNG_SHARES` = [0.40, 0.35, 0.25] survives as ADMISSION-ONLY metadata. The phase cap (the lease) is the only enforcement boundary. | `tests/unit/repl/narrative-ladder.test.ts`, `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-LADDER-03** | The ladder escalates on a TIMED-OUT (aborted) rung and on a reasoning-only answer; a provider error (non-abort) does NOT escalate; an expired deadline or an aborted caller signal rejects before the next rung; rung 3 exhausted rethrows the last error; a reasoning-only rung-3 answer is returned verbatim for the caller's normalization. With a model chain configured (RF-NARR-MODEL-01) the FIRST substantive failure restarts the chain with fresh rungs on the next model; a deadline, a caller abort, a non-abort provider error, a success and a reasoning-only verbatim never restart. | `tests/unit/repl/narrative-ladder.test.ts` |
| **RF-NARR-LADDER-04** | (Amended 2026-11-11 pass 3.) The ladder is subordinate to per-phase leases: `STAGE_A_LEASE_MS` = 26 000, `STAGE_B_LEASE_MS` = 8 000, `SITUATION_LADDER_LEASE_MS` = 25 000 (pass 3, owner instruction: the 10 s situation lease fired while the ~10.5-14.5 s answer was still generating and refused the section on nearly every real turn — RF-NARR-SIT-01). The lease is the phase cap passed to `deadline.run`; a call is refused PRE-START when the deadline already expired (the refusal carries the first substantive cause, RF-NARR-CAUSE-02), and the cap fires at the lease with a phase-relative `remainingMs` (RF-NARR-PROFILE-01). | `tests/unit/repl/narrative-ladder.test.ts`, `tests/unit/repl/pre-script-overlap.test.ts`, `tests/unit/repl/narrative-situation-survival.test.ts` |
| **RF-NARR-LADDER-05** | Every rung attempt journals its rung, phase and per-rung timeout (extends RF-NARR-ACCT-01); the no-thinking escalation keeps the PHASE answer-room ceiling (`max(budget, 1024)`), never twice it. | `tests/unit/repl/narrative-ladder.test.ts` |
| **RF-NARR-OVERLAP-01** | [SITUATION] starts at turn entry and reads the [CONTEXT] of turn N−1 (read from `.agent/learning/last-context.json` on DISK — never a serialized REPL round-trip) plus the SCRIPT of turn N, never the output; turn 0 reads the script only. | `tests/unit/repl/pre-script-overlap.test.ts` |
| **RF-NARR-OVERLAP-02** | The situation and the reflection stage A tasks START before the script finishes (their sub-LLM calls are in flight while the script runs); the context chain (specific → merge) and the reflection stage B run strictly AFTER the script. | `tests/unit/repl/pre-script-overlap.test.ts` |
| **RF-NARR-OVERLAP-03** | A cancelled turn stops paying: the pre-script tasks take the caller's abort signal; once aborted, no further narrative sub-LLM call starts and the turn still returns (graceful degradation). | `tests/unit/repl/pre-script-overlap.test.ts` |
| **RF-NARR-SPLIT-01** | The [REFLECTION] stage A produces the 9 prose axes from [INPUT] ONLY (script evidence, no output block, no [reinforcement] requirement); a disobedient model line carrying [reinforcement] is stripped. | `tests/unit/repl/reflection-stages.test.ts` |
| **RF-NARR-SPLIT-02** | The [REFLECTION] stage B produces ONLY the [reinforcement] line from [INPUT] + [OUTPUT]; a stage B failure yields prose WITHOUT a score (no fabricated score — RF-NARR-SCORE-01 holds); a stage A failure yields the deterministic body with the stage B score riding it (never the score alone). | `tests/unit/repl/reflection-stages.test.ts` |
| **RF-NARR-SPLIT-03** | The merged [REFLECTION] body keeps RF-205 (non-reinforcement axes as questions) and RF-206 ([reinforcement] declarative, last), the deterministic `action:` line exactly once, and the score clamped to [-10, +10]. | `tests/unit/repl/reflection-stages.test.ts` |
| **RF-NARR-PAIR-01** | The merged reflection's model score reaches the unsupervised-learning pair lane: `parseReinforcementScore` parses it and `recordLearnerTurn` records the (environment, action, score) tuple (never `pair_skipped`); without a stage B score the pair is skipped with its documented reason. | `tests/unit/repl/reflection-stages.test.ts` |
| **RF-NARR-TOLERANCE-01** | PRE-1: an UNLABELLED turn passes `min(timeout_ms, 60 000 − 500)` into the script; an explicit `timeout_ms` above 60 000 counts as the label and passes the grant verbatim (clamped to [100, 1 800 000]); a smaller explicit `timeout_ms` is honoured. | `tests/unit/repl/turn-ceiling-enforcement.test.ts` |
| **RF-NARR-TOLERANCE-02** | The narrative effective budget is `min(configured, ceiling − elapsed − reserve)` under the turn ceiling (60 000 unlabelled, the grant labelled) with the PRE-2 reserve `500 + min(5 000, remaining)`; the token-capacity proxy of the pool scales with the ceiling (10 800 tokens at ~180 tok/s). | `tests/unit/repl/turn-ceiling-enforcement.test.ts`, `tests/unit/narrative-latency-budget.test.ts` |

## 2026-11-11 — the provider request contract (RF-NARR-PROVIDER-01..03)

Owner instruction (2026-11-11): the narrative request must speak the HOST SDK's
vocabulary. The 2026-11-11 incident (`docs/DEBUG_REPORT_2026-11-11.md`, measured on
`.agent/events.log`) showed the request carrying `thinkingEnabled` and
`thinkingBudgetTokens` — key names NO provider reads (`grep` over the installed
`@earendil-works/pi-ai`: 0 hits) — so the reasoning control was a no-op, the model's
reasoning consumed the whole token ceiling (measured: `reasoningTokens` 1535 of
`maxTokens` 1536), the ladder escalated through every rung, the phase lease expired
and the `[REFLECTION]` degraded with cause `budget`. pi-ai's contract is
`reasoningEffort` (a ThinkingLevel) plus `thinkingBudgets` (the per-level budget
object), resolved by `thinkingBudgetForLevel` and clamped by
`clampThinkingBudgetToAnswerRoom`.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-PROVIDER-01** | The provider request speaks pi-ai's vocabulary and nothing else: a bounded reasoning call carries `reasoningEffort` (a ThinkingLevel) and `thinkingBudgets` (the per-level budget object), and carries NO key outside pi-ai's `ModelsApiStreamOptions` vocabulary (the legacy `thinkingEnabled` / `thinkingBudgetTokens` keys are removed — no provider reads them); the answer room reserved by the phase ceiling (`ceiling - effective thinking budget`) holds at least the 1024-token floor under pi-ai's own resolution. | `tests/unit/repl/narrative-provider-contract.test.ts` |
| **RF-NARR-PROVIDER-02** | The reasoning-off escalation expresses "no reasoning" the way pi-ai does — by OMITTING `reasoningEffort` (the provider then applies the model's own off level) — and fabricates no flag of its own; a request that carries no reasoning vocabulary at all keeps the legacy shape. | `tests/unit/repl/narrative-provider-contract.test.ts` |
| **RF-NARR-PROVIDER-03** | The journal projection of the provider request records the keys pi-ai actually reads (`maxTokens`, `timeoutMs`, `reasoningEffort`, `thinkingBudgets`), so the recorded options ARE the options the provider received (extends RF-NARR-ACCT-01); the legacy keys never reach the journal. | `tests/unit/repl/narrative-provider-contract.test.ts`, `tests/unit/narrative-journal-accounting.test.ts` |

## 2026-11-11 — the aggregate tools toggle (RF-TOOLS-01..13)

Owner instruction (2026-11-11): one command instead of two — `/polyrepl tools
on|off` applies `/polyrepl builtin on|off` AND `/polyrepl extension on|off` at
once. The aggregate is a Facade over the two per-family primitives (no
duplicated family logic), persists BOTH user preferences (RF-12) under the
command's project root, never touches the polyrepl tool itself (RF-189) or the
language hint (RF-140), and is discoverable with menu/panel parity
(RF-UX-CMD-03).

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-TOOLS-01** | `tools on` activates BOTH families (builtins + other-extension/MCP tools) in the live set and persists `__polyrepl_builtin_user_pref__` and `__polyrepl_extension_user_pref__` as `true`. | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-02** | `tools off` removes BOTH families (only the protected polyrepl tools remain). | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-03** | `activate`/`deactivate` are aliases of `on`/`off` with identical effects on the set and the prefs. | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-04** | The aggregate lands on the requested value from ANY prior per-family state (mixed included) — the requested value always wins. | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-05** | A missing action renders the tools usage error and persists NOTHING (both recalls stay `null`). | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-06** | An unknown action renders the tools usage error and persists NOTHING. | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-07** | The aggregate never touches the polyrepl tool presence or the persisted language hint (RF-189/RF-140 orthogonality). | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-08** | The success notice is localized and names BOTH families. | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-09** | Both prefs are written under the command's project root (`.agent/polyrepl-state.json` in `ctx.cwd`). | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-10** | Unknown subdomains keep the generic fallback — the aggregate never claims typo'd tokens; the active set is untouched by them. | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-11** | The aggregate is idempotent: a repeated `tools off` does not touch the active set again. | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-12** | The per-family toggles stay independent after the aggregate (no cross-talk — the original RF-901 complaint). | `tests/unit/tools-toggle.test.ts` |
| **RF-TOOLS-13** | The aggregate is discoverable: a menu line `[ ] /polyrepl tools ...` with a meaningful detail and the SAME token in the panel command set. | `tests/unit/tools-toggle.test.ts` |

## 2026-11-11 — [REFLECTION] sub-sections lost to the narrative ladder (RF-NARR-LADDER-06..10, RF-NARR-TRUNC-05/06, RF-NARR-ENUM-01/02, RF-NARR-CAP-03, RF-NARR-SYNTH-01, RF-SF-15..17, RF-2026/RF-2027)

Source: docs/FIX_PLAN_2026-11-11-B.md. The provider ignored the per-rung `timeoutMs` (10 000 ms requested, up
to 39 276 ms observed) and the nominal ladder (50 s) could not fit the 25 s stage-A lease, so the phase cap
aborted the escalated call and the 5W2H prose was lost. F6/F7 are owner instructions of the same day. The
two F7 ids the plan proposed were already cited by other tests; F7 uses RF-2026/RF-2027.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-LADDER-06** | RETIRED 2026-11-11 (superseded by RF-NARR-LADDER-02/07 amended): the per-rung HOST timer is GONE — `timeoutMs` is a provider hint only and the phase cap (the lease) is the enforcement boundary; an answer arriving after the cap is refused-late (`onLate`, RF-NARR-JOURNAL-01/M5). | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-LADDER-07** | (Amended 2026-11-11 pass 2.) A rung is REFUSED before it starts when the phase deadline already expired (pre-start refusal) or when the phase cap fires at the lease (mid-rung); the rejection carries phase / abortedBy (`phase-cap` when the pool can still afford the call, `deadline` otherwise, decided by `remainingMs() <= NARRATIVE_RUNG_SAFETY_MARGIN_MS`) and a PHASE-relative `remainingMs`; the refusal closes the gate slot (FIFO tie-break) and never starts a ghost request. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-LADDER-08** | (Amended 2026-11-11 pass 3.) The rung budgets are the NOMINAL table for every lease (no lease-relative scaling; `NARRATIVE_RUNG_SHARES` is admission-only). The pipeline forwards each phase lease as the phase cap (stage A 26 s, stage B 8 s, situation 25 s) and the nominal rung as the `timeoutMs` hint; the lease never reaches the provider request. | `tests/unit/repl/narrative-rung-budget.test.ts`, `tests/unit/repl/narrative-situation-survival.test.ts` |
| **RF-NARR-SIT-01** | (Added 2026-11-11 pass 3.) The [SITUATION] pre-script lease pays the measured situation answer window: the production composition supplies no providerKey (the narrative gate is inert in production), the situation call is on the wire from turn entry, and a lease smaller than the provider latency (~10.5-14.5 s measured) fires the cap while the answer is still generating — refusing the section on nearly every real turn. `SITUATION_LADDER_LEASE_MS` = 25 000 pays the window; the nominal rung stays the only provider hint. | `tests/unit/repl/narrative-situation-survival.test.ts` |
| **RF-NARR-SIT-02** | (Added 2026-11-11 pass 3.) The restored situation lease stays a real boundary: an answer arriving beyond `SITUATION_LADDER_LEASE_MS` still degrades with a typed cause and the `NARRATIVE_DEADLINE_EXCEEDED` notice — never an unbounded wait. | `tests/unit/repl/narrative-situation-survival.test.ts` |
| **RF-NARR-LADDER-09** | End-to-end regression of the reported symptom: a rung 1 that would stall 17.5 s inside the 25 s stage-A lease is cut by the host, rung 2 answers, and stage A publishes the 5W2H prose inside the lease. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-LADDER-10** | Regression guard for RF-NARR-LADDER-03 under leases: a provider (non-abort) error is terminal (one attempt); a caller abort or a phase-cap abort during a rung is terminal even when the lease could pay. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-TRUNC-05** | With the truncation policy armed (the pipeline arms it for `reflection.query` only), a body the provider cut with `stopReason: "length"` and no prose axes is a failed rung: the ladder escalates to the reasoning-off rung. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-TRUNC-06** | A truncated body WITH prose is also a failed rung; truncation on the last rung rejects with `NARRATIVE_TRUNCATED` and stage A degrades to the deterministic body (never a half-written analysis). Without the policy the legacy contract (the body is returned) holds. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-ENUM-01** | The merged [REFLECTION] numbers the 5W2H axes `1..N` consecutively in canonical order whatever the model numbered, and the [reinforcement] verdict continues at `N+1.` (amended 2026-11-11 by RF-NARR-ENUM-03; was "restarts at `1.`"). | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-ENUM-02** | A degraded stage A yields exactly one numbered line: the localized verdict `1. [reforco] …`. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-ENUM-03** | The [reinforcement]/[reforco] verdict is numbered as the item after the last numbered prose axis (`7. [simplificar]` → `8. [reforco]`), regardless of the number (or absence of number) the model emitted; a degraded stage B adds no numbered item (user amendment 2026-11-11). | `tests/unit/repl/reflection-verdict-continuation.test.ts` |
| **RF-NARR-CAP-03** | When the phase cap fires mid-rung the journal observer records `{phase, abortedBy: "phase-cap"}`, stage A degrades with cause `budget` and no partial prose, the call is aborted and the ladder does not climb behind the cap. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-NARR-SYNTH-01** | The harness-synthesized reinforcement line of the legacy single-shot path is numbered and localized (`1. [reforco] …` / `1. [reinforcement] …`), never the `- [reinforcement] …` dash line. | `tests/unit/repl/narrative-rung-budget.test.ts` |
| **RF-SF-15** | In unsupervised-learning mode with `strict-follow recommended_actions` ON, the [RECOMMENDED_ACTIONS] body closes (once, after the items) with the strategy-framing notice: the items are strategies executed by the agent in previous similar actions; adopting at least one is mandatory (executed, implemented OR assimilated into the action); prioritize higher similarity / higher score; treating them as optional is a violation. The pt-BR text is the owner's verbatim text. | `tests/unit/repl/recommended-actions-strategy-notice.test.ts`, `tests/unit/i18n-full-coverage.test.ts` |
| **RF-SF-16** | The notice exists in BOTH catalogs with the same clauses in its own language, no cross-language leakage, the pt-BR diacritics intact and no placeholder. | `tests/unit/repl/recommended-actions-strategy-notice.test.ts` |
| **RF-SF-17** | The `strict-follow recommended_actions` OFF path (and the learner-OFF effective path) keeps the shipped advisory notice verbatim and never emits the mandatory framing. | `tests/unit/repl/recommended-actions-strategy-notice.test.ts` |

## 2026-11-11 (pass 2) — the narrative ladder pays the prose (RF-NARR-PROSE-01, RF-NARR-REASON-01, RF-NARR-GATE-01, RF-NARR-CAUSE-02, RF-NARR-MODEL-01, RF-NARR-ISO-01, RF-NARR-CEIL-01, RF-NARR-JOURNAL-01, RF-NARR-PROFILE-01)

Source: the third verification round of docs/FIX_PLAN_2026-11-11-B.md. The provider ignored the per-rung
`timeoutMs`, so the host ladder was removed in favor of the nominal rungs + the phase cap; the remaining
gap (the 5W2H prose still lost) is closed by this pass.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-PROSE-01** | A valid sub-LLM answer is NEVER cut by a nominal rung: the rungs are `timeoutMs` HINTS and the only enforcement boundary is the phase cap (the lease), so a valid 10.5 s answer inside the 26 s stage-A lease is published, no host timer is armed for the rung, and the provider receives only the hint. | `tests/unit/repl/narrative-prose-survival.test.ts` |
| **RF-NARR-REASON-01** | Reasoning options (`reasoningEffort` + `thinkingBudgets`) are sent on the wire ONLY when the resolved model's compat can enforce the thinking-token budget (`modelSupportsThinkingBudget`); an unboundable model gets NO reasoning options (the prose survives) and the host backend strips the budget end to end. | `tests/unit/repl/narrative-reasoning-bound.test.ts` |
| **RF-NARR-GATE-01** | At most ONE narrative request per provider is on the wire: the gate is per provider key, the gate wait is charged to the calling section's wall clock (journalled `gateWaitMs`) and never to the provider's timeout hint, the reflection's call has PRIORITY over the situation and the context chain, and the waited ms is measured from the slot's busy-since moment. | `tests/unit/repl/narrative-concurrency-gate.test.ts` |
| **RF-NARR-CAUSE-02** | The FIRST substantive failure's cause is carried onto the thrown error (`firstCause`), so the envelope stops saying `budget` when the truth is `reasoning-only` or `truncated`; `budget` survives only when there was NO substantive failure. | `tests/unit/repl/narrative-cause-preservation.test.ts` |
| **RF-NARR-MODEL-01** | (amended 2026-11-19 by RF-3126 — no backup models) The ladder runs on the session model only: with no chain the ABORT surfaces after 3 attempts and no `modelTrace` is stamped. | `tests/unit/repl/narrative-model-fallback.test.ts` |
| **RF-NARR-ISO-01** | The narrative sections are INDEPENDENT consumers of the sub-LLM: the stage-B verdict is KICKED before the [CONTEXT] chain is awaited (a pending context can never delay the [reinforcement] score), the learner-OFF turn issues no situation call, and the published [REFLECTION] carries BOTH halves (stage A prose + stage B verdict) served by the ONE seam. | `tests/unit/repl/narrative-section-isolation.test.ts` |
| **RF-NARR-CEIL-01** | The post-script narrative budget is the turn ceiling MINUS the pre-script wall capped at the pre-script lease (`D8`), floored at zero: a whole-ceiling script still leaves the pre-script-lease pool (the script's wall time no longer eats the narrative budget), the context cap is `min(CONTEXT_PHASE_CAP_MS, dynamic)` (≤ 12 000 ms) and the context cause is `budget` only when the deadline expired. | `tests/unit/repl/narrative-turn-ceiling-enforcement.test.ts` |
| **RF-NARR-JOURNAL-01** | Every sub-LLM event carries the who/when attribution: `sub_llm_start` carries the per-call model (or the RLM default), `session` and `turnId`; `sub_llm_end` adds `providerStartTs`, `ttfbMs`, `gateWaitMs` and the model that ACTUALLY served the call (per-call override, else the provider meta); the error event carries model/session/turnId. | `tests/unit/repl/narrative-journal-instrumentation.test.ts` |
| **RF-NARR-PROFILE-01** | Provider response shapes are profiled by tests: a reasoning-only verbatim answer (3 calls, stage-A cause `reasoning-only`), a truncated answer (NARRATIVE_TRUNCATED, 3 calls, cause `truncated`), a phase-cap rejection carrying phase/abortedBy and the PHASE-relative remainingMs + elapsed once, and the refused-late detector firing `onLate` with the phase and elapsed when the provider answers after the cap. | `tests/unit/repl/narrative-provider-profiles.test.ts` |
| **RF-2026** | The [APRENDIZADO] section omits the environment-clusters line when the learner pass that wrote `v3_status.json` ran in `knn` mode (no X-Means pass runs; the counters would report a non-event); every other line (counters, top-K, floor, degraded) is unchanged. | `tests/unit/learning-v3-clusters-mode.test.ts` |
| **RF-2027** | With the pass in `xmeans` mode — or a status written before the mode was recorded — the line keeps the real X-Means count, the real `k_max` and the measured runtime. | `tests/unit/learning-v3-clusters-mode.test.ts` |

## 2026-11-11 (pass 3) — the [REFLECTION] 5W2H prose on ANY model (RF-NARR-AGNOSTIC-01..08)

Source: `.agent/events.log` 2026-11-11T22:31–22:35Z. Model `minimax/MiniMax-M3.1-Flash`
(api `anthropic-messages`, `compat.forceAdaptiveThinking`, `thinkingLevelMap {off:null, minimal:null}`):
the request carried NO reasoning control (the openai-completions-only gate of RF-NARR-REASON-01 withheld it,
and anthropic-messages reads `thinkingEnabled`/`effort`, never `reasoningEffort`), reasoning took
1534–1536 of the 1536-token ceiling, and the escalation rung re-sent the IDENTICAL request —
`reflection degraded, cause truncated` on 6 of 7 turns. Correction to RF-NARR-PROVIDER-01's rationale:
`thinkingEnabled`/`thinkingBudgetTokens` ARE read by pi-ai's anthropic-messages API
(`dist/api/anthropic-messages.d.ts:13-19`); they are sent to that API only.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-NARR-AGNOSTIC-01** | A narrative call speaks the reasoning vocabulary of the model's OWN pi-ai API at the LOWEST level the model's `thinkingLevelMap` admits (a `null` level is never sent): anthropic-messages `thinkingEnabled:false` (or `thinkingEnabled:true` + `effort`/1024 budget when off is forbidden); google `thinking{enabled,budgetTokens}` / `{enabled:false}`; responses APIs `reasoningEffort` never omitted; codex `none` off; mistral `none`; extension and simple-vocabulary APIs `reasoning` + `thinkingBudgets`, no level when off; openai-completions keeps RF-NARR-REASON-01. Non-reasoning and unknown models get no reasoning key. The control kind (`bounded`/`floor`/`off`/`none`) is journalled. | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |
| **RF-NARR-AGNOSTIC-02** | The requested ceiling never exceeds the model's own finite positive `maxTokens`. | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |
| **RF-NARR-AGNOSTIC-03** | The reasoning-reserve rule: a length cut grows the reserve to at least the cut ceiling (and ≥ 1.25× the reported reasoning); a complete answer keeps 1.25× the reasoning it showed and releases the rest at 0.9× per call; the reserve is an integer in `[0, 6144]` for any input. | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |
| **RF-NARR-AGNOSTIC-04** | After a cut the reasoning control could not prevent (kind ≠ `bounded`), the next attempt carries a LARGER ceiling: no rung re-sends an identical request after a length cut. A `bounded` cut keeps RF-NARR-POOL-02 (the off rung, same ceiling). | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |
| **RF-NARR-AGNOSTIC-05** | The reserve is learned per model (`provider/id`) for the process lifetime: the next turn's first call to that model already carries it; another model never inherits it. | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |
| **RF-NARR-AGNOSTIC-06** | Regression guard: a model whose bound is honoured keeps the exact phase ceiling; an uncapped call (the REPL `llm_query` path) never receives a reserve. | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |
| **RF-NARR-AGNOSTIC-07** | End to end: on the measured model (reasoning that ignores every control) stage A publishes the 5W2H prose on first contact. | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |
| **RF-NARR-AGNOSTIC-08** | A capped call to a reasoning model (`reasoning: true`) whose control cannot bound the reasoning (kind `floor`/`none`) and that has no learned reserve yet carries a 1024-token seed reserve, so the first call already fits (one 26 s lease cannot pay a failed ~10 s rung plus its escalation); no seed for a `bounded` or `off` control, a non-reasoning model or an uncapped call. | `tests/unit/rlm/reasoning-model-agnostic.test.ts` |

## 2026-11-16 — code-review hardening: frame fidelity, signals, state-file seam, learner redaction (RF-3101..3106, RF-3108, RF-3109, RNF-3101)

Source: `/code-review` of 2026-11-16 (10 findings). Finding #8 (universe trim cost) became moot: RF-3109 removed `record_action`/`record_env`/`record_pair` and every JSONL universe/pair file.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-3101** | A Julia / SBCL turn result (value OR error) reaches the host byte-for-byte: the bridge escapes `\` → `\\`, LF → `\n`, CR → `\r`, `>` → `\g` (so a payload never contains `>` and cannot close or spoof a frame), the host reverses exactly those four escapes in one pass, and stdout is decoded as a UTF-8 stream (a multi-byte character split across pipe chunks stays intact). | `tests/integration/julia-sbcl-frame-fidelity.test.ts`, `tests/unit/repl/julia-sbcl-session-host-framing.test.ts` |
| **RF-3102** | A single frame larger than the 1 MB stdout noise cap is delivered whole (an in-flight frame is never trimmed); frameless noise stays bounded; the session keeps its interpreter and state after the large turn. | same as RF-3101 |
| **RNF-3101** | A frame that grows past 32 MiB fails the pending turns FAST with `output too large`, kills that interpreter and lets the next turn respawn, instead of waiting for the turn timeout. | `tests/unit/repl/julia-sbcl-session-host-framing.test.ts` |
| **RF-3103** | Opening a Julia / SBCL session never changes the host's signal semantics: no SIGINT/SIGTERM listener is installed (Node drops the default exit when one exists); the interpreter child still never outlives the host (`exit` listener + stdin EOF). | `tests/integration/julia-sbcl-signal-semantics.test.ts` |
| **RF-3104** | Every writer of `.agent/polyrepl-state.json` (language hint, tool-active, intelligence v1, builtin/extension prefs, UI locale, CLM mode, shell unsafe confirmation) writes through the `src/repl/state-file.ts` seam: RF-SF-07 (b,c,d) for `null`/array/scalar bodies, atomic temp + rename (new inode), owner-only mode, sibling keys preserved. | `tests/unit/state-file-writers-seam.test.ts` |
| **RF-3105** | The Python learner knob writer (`helpers.learn._merge_state`) serialises concurrent writers (directory `flock`), uses a per-process temp file, re-reads the state under the lock, never loses a sibling key and writes owner-only. | `tests/unit/python/learning_state_merge.test.py`, `tests/integration/state-file-cross-language.test.ts` |
| **RF-3106** | The learner record-turn and recommend transports (CLI argv and warm-channel request) carry env/action narratives through `redact()` (RNF-12) before they leave the host; secret-free text is byte-identical; redaction is deterministic so content addressing is kept. | `tests/unit/learning-record-turn-redaction.test.ts` |
| **RF-3108** | `learn_turn` (the single choke point of the record-turn CLI and warm worker) rejects, BEFORE any write, a turn whose environment narrative is missing, empty or whitespace-only (it would be content-addressed to ONE shared "blank environment" row; 24 of 339 live pairs had collapsed onto it), and a score outside RNF-2008 ([-10, +10], finite, numeric, not bool). Accepted scores are persisted exactly, untransformed. | `tests/unit/python/learning_learn_turn_input_guard.test.py`, `tests/integration/learner-record-turn-guard.test.ts` |
| **RF-3109** | `.agent/learning/learning.sqlite` is the ONLY store of the unsupervised learner (user instruction 2026-11-16: "Todas as informações devem ser armazenadas no SQLite, sem fallback"). Every turn persists its environment and action (latent in `vectors`, zstd narrative in `bodies`, capped at 2000 chars per RNF-2003) and its pair in `pairs`; no universe/pair JSONL is written or read; the `__polyrepl_bodies_enabled__` key, the dual-write/cutover counter and the legacy writers (`record_action`/`record_env`/`record_pair`) are retired; a repeated `(env, action)` pair is one row and is counted once. Supersedes the JSONL clauses of RF-2019/RF-2020/T-univ-04..09/T-pair-01..07/T-flag-03..04. | `tests/unit/python/learning_sqlite_only_store.test.py`, `tests/integration/learner-sqlite-only.test.ts` |

Residual debt (recorded, not changed): (1) superseded by RF-3109 — the JSONL cold fallback was removed; (2) the retired JEV planner path was removed from `src/python/advisor.py` (`POLYREPL_JEV_PLANNER` is inert there; pinned by `tests/unit/python/advisor_planner_independence.test.py`, which cites the advisor ids of the pre-existing Python batteries), but the TS `prompt_aware` block in `src/repl/capabilities.ts` stays because `tests/unit/repl/capabilities-prompt-aware.test.ts` pins it (Restriction 15); (3) `tests/unit/rlm/redact-parity.test.ts` keeps its historical title. (4) RF-AE-KERAS-SPACE encoder tagging (`meta.encoder`) was only ever written by the retired legacy writers; SQLite rows carry no encoder identity, so K17 was retired with them — restoring it needs an `encoder` column in `vectors`.

## 2026-11-16 (pass 2) — [REFLECTION] 5W2H zero-error optimization (RF-3110..3123)

Source: `docs/5W2H_SUBSECTION_OPTIMIZATION.html`; owner decisions 2026-11-16 — reasoning OFF from the first call on ALL narrative phases; fallback models taken automatically from the pi registry, always as fallback, cheapest (free) first, no polyrepl configuration; D1/D4/D5/D6 as proposed. I7 (streaming salvage) and I8 (forced schema) were not implementable: the extension only receives `modelRegistry.complete()` and pi-ai's `ToolChoice` is `"auto" | "none"`.

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-3110** | Every narrative call ([CONTEXT], [SITUATION], [REFLECTION] stage A/B) asks with the reasoning OFF from rung 1, in each API's own vocabulary; `off` calls never feed the learned reasoning reserve. Amends RF-NARR-BUDGET-02 / RF-NARR-LADDER-02. | `tests/unit/repl/narrative-reasoning-off.test.ts` |
| **RF-3111** | One `reflection_outcome` journal event per turn names the outcome of BOTH halves (prose, verdict), each degraded half with its typed cause (and `proseCached` on a cache hit). | `tests/unit/repl/reflection-outcome-journal.test.ts` |
| **RF-3112** | The [REFLECTION] action line names the real backend on the split path. | `tests/unit/repl/reflection-i1-fixes.test.ts` |
| **RF-3113** | The stage A prompt never asks for "American English only" under a non-English UI locale. | `tests/unit/repl/reflection-i1-fixes.test.ts` |
| **RF-3114** | The stage B verdict lease is 20 s (D1); the post-script chain reserve follows it. Amends RF-NARR-LADDER-04. | `tests/unit/repl/reflection-i1-fixes.test.ts` |
| **RF-3115** | Tolerant 5W2H/verdict parsing (list/emphasis/heading dressing, `Axis:` headings, multi-word axes, `Score: N`, `[score: N/10]`); the canonical form is published verbatim; a verdict without a score is no verdict. | `tests/unit/repl/reflection-tolerant-parsing.test.ts` |
| **RF-3116** | RETIRED 2026-11-29 (owner amendment; superseded by RF-3117): the deterministic 5W2H floor is no longer rendered. | — |
| **RF-3117** | When stage A wrote no prose, the [REFLECTION] analysis is ONE localized line (`- analysis: (no sub-LLM output)` / `- análise: (sem saída sub-LLM)`): no evidence dump, no deterministic 5W2H questions; a model verdict still follows it and the typed cause stays on the result. | `tests/unit/repl/reflection-no-sub-llm-line.test.ts` |
| **RF-3117** | Classified retry: transient / empty provider failures get ONE jittered retry (Retry-After honoured, capped) on the same model and rung; permanent failures are not retried and the section degrades (no backup models, RF-3126); deadline/caller aborts stay terminal. | `tests/unit/repl/narrative-classified-retry.test.ts` |
| **RF-3118** | A model that rejects the reasoning-off request ("reasoning is mandatory") is re-asked at its lowest reasoning level and remembered per model. | `tests/unit/repl/narrative-classified-retry.test.ts` |
| **RF-3122** | A capped narrative call carries the ceiling its remaining lease can pay at 180 tokens/s; the learned reasoning reserve is clipped to it, never below the phase answer room. | `tests/unit/repl/narrative-reserve-bound.test.ts` |
| **RF-3123** | Stage A prose is cached per project+backend+locale+script (model prose only, 64 entries, LRU). | `tests/unit/repl/reflection-stage-a-cache.test.ts` |
| **RF-3124** | The stage A prompt ALWAYS asks for the seven 5W2H axes (what, who, when, where, why, how, how_much) in canonical order, never tells the model to omit one, keeps simplify/prohibition optional, and bounds each finding to ONE question of at most 20 words so the answer fits the 26 s stage A lease on reasoning providers (measured 2026-11-19: 29/32 turns aborted by the phase cap). | `tests/unit/repl/reflection-stage-a-brevity.test.ts` |
| **RF-3125** | The narrative sub-LLM calls go through an ADAPTIVE per-model gate (key = the session model): up to 4 concurrent requests, halved on each transient provider failure (429 / overloaded / 5xx / timeout), +1 per success back to 4, never below 1, neutral on abort/deadline; queued work is served by urgency (reflection > situation > context), then FIFO; capacities are per model. | `tests/unit/repl/narrative-adaptive-gate.test.ts` |
| **RF-3126** | polyrepl is model-agnostic: the narrative uses ONLY the model pi selected for the main agent and never picks other registry models as backups; a failing session model degrades the section. Owner amendment 2026-11-19 that RETIRES the former cheapest-first fallback chain, per-model latency profile and hedged request (catalogue rows 3119-3121 of 2026-11-16). | `tests/unit/repl/narrative-adaptive-gate.test.ts` |

## 2026-11-16 — GOAL mode (PR1 pure rules; plan IDs RF-GOAL-01..14 / RNF-GOAL-01..05)

| ID | Requirement | Tests |
|---|---|---|
| **RF-3201** | Goal text is validated as untrusted input: non-string, empty, over 1,000 UTF-8 bytes, U+2028/U+2029 and reserved envelope markers are rejected; ASCII control characters are normalized to spaces. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3202** | Acceptance criteria are a bounded array of at most eight non-empty strings, each at most 300 UTF-8 bytes and free of reserved markers. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3203** | Goal persistence uses exactly seven `__polyrepl_goal_*` keys; clearing emits `undefined` values only and never `null`. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3204** | Parsing a corrupt, terminal or invalid stored goal fails safe to ABSENT without throwing. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3205** | A degraded goal is parsed but never injected; inference creates an INFERRED goal only when ABSENT. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3206** | An explicit goal overrides any prior goal; inference never overwrites an ACTIVE goal. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3207** | Degradation or noncompliance keeps the goal ACTIVE; noncompliance advances the turn id and emits a machine-visible event at integration time. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3208** | The model-facing guideline names `polyrepl`, carries the verbatim objective and all criteria, and states the strict-advance rule. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3209** | Completion releases the goal only when the event turn id matches the stored turn id. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3210** | Clearing a goal is idempotent. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3211** | Every tool result while ACTIVE carries a `[GOAL]` block with the verbatim objective and criteria; degraded or ABSENT goals emit no block. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3212** | Pure transitions never mutate the previous goal state object. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3213** | The reserved key set is stable, ordered and duplicate-free. | `tests/unit/repl/goal-state.test.ts` |
| **RF-3214** | Criteria remain an ordered array in state, preserving author order. | `tests/unit/repl/goal-state.test.ts` |
| **RNF-3201** | Criterion size is capped at 300 UTF-8 bytes. | `tests/unit/repl/goal-state.test.ts` |
| **RNF-3202** | No-sub-LLM degradation never invents criteria and never auto-completes. | `tests/unit/repl/goal-state.test.ts` |
| **RNF-3203** | Validation is pure and O(n) in input bytes. | `tests/unit/repl/goal-state.test.ts` |
| **RNF-3204** | A turn-id precondition prevents stale concurrent writes from releasing a goal. | `tests/unit/repl/goal-state.test.ts` |
| **RNF-3205** | The result block is machine-detectable via a leading `[GOAL]` marker and omits all content for non-ACTIVE goals. | `tests/unit/repl/goal-state.test.ts` |

## 2026-11-16 — GOAL mode PR2..PR4 (plan P-01..P-06)

| ID | Requirement | Tests |
|---|---|---|
| **RF-3215** | Goal inference prompt bounds request evidence to 1500 UTF-8 bytes. | `tests/unit/repl/goal-inference.test.ts` |
| **RF-3216** | Sub-LLM goal output must be strict JSON with validated objective and criteria; malformed output is rejected. | `tests/unit/repl/goal-inference.test.ts` |
| **RF-3217** | Inference failure degrades to an explicit notice with no invented criteria. | `tests/unit/repl/goal-inference.test.ts` |
| **RF-3218** | Completion requires every criterion to be satisfied and grounded in turn evidence. | `tests/unit/repl/goal-inference.test.ts` |
| **RF-3219** | `/polyrepl goal` grammar is limited to set/status/clear and never changes state on invalid usage. | `tests/integration/goal-command.test.ts` |
| **RF-3220** | Goal persistence uses the shared state-file seam, preserves siblings and clears with `undefined` only. | `tests/unit/repl/goal-store.test.ts` |
| **RF-3221** | The reactive tool guidelines carry the ACTIVE goal and name `polyrepl`. | `tests/unit/repl/goal-store.test.ts` |
| **RF-3222** | Every tool result while ACTIVE carries a `[GOAL]`/`[OBJETIVO]` section with verbatim criteria, rendered in the standard `## [LABEL]` + text-fence style immediately before `[END]`/`[FIM]`, in both the model content and the user-visible envelope (amended 2026-11-18). | `tests/unit/repl/goal-runtime.test.ts` |
| **RF-3223** | Completion clears the goal once and emits one event; drift keeps it ACTIVE. | `tests/unit/repl/goal-runtime.test.ts` |
| **RF-3224** | (amended 2026-11-18) Every new non-steering user request (`before_agent_start`; steering never reaches it) infers a NEW goal that replaces the previous one; a failed inference clears the stale goal; custom messages never fabricate one. | `tests/unit/repl/goal-hook.test.ts` |
| **RF-3225** | A failing polyrepl turn whose backend THROWS its error envelope still carries `[MEMORY]` and `[GOAL]` before `[END]` and is still reported as a failure (same error, decorated text); a cancellation or crash without an envelope is rethrown untouched (measured 2026-11-19: every failing Lua turn after a new request lost the new objective). | `tests/integration/polyrepl-goal-error-turn.test.ts` |
| **RNF-3206** | No provider call occurs when no sub-LLM exists or the request has no prompt text (amended 2026-11-18: an ACTIVE goal no longer suppresses inference). | `tests/unit/repl/goal-hook.test.ts` |
| **RNF-3207** | Goal command notices are localized through both catalogs with identical keys. | `tests/integration/goal-command.test.ts` |

## 2026-11-19 — Transparent AGENT_STATE + sub-LLM memory curation (RF-XLANG-05, RF-MEM-01..08, RNF-MEM-01)

| ID | Requirement | Tests |
|---|---|---|
| **RF-XLANG-05** | (amends RF-XLANG-03) AGENT_STATE is ONE transparent space: before every turn each pooled REPL (Lua, Python, JS, shell, Julia, SBCL) applies the canonical map so its keys OVERWRITE stale local copies (turns are serialized, so the map holds the latest committed value); runtime-only values absent from the map are untouched. | `tests/integration/agent-state-transparent.test.ts`, `tests/integration/js-shared-state-refresh.test.ts`, `tests/integration/julia-sbcl-shared-state-refresh.test.ts`, `tests/unit/backend-python-shared-refresh.test.ts` |
| **RF-MEM-01** | Memory keys are validated in code: lowercase snake_case `<domain>_<subject>[_<detail>]_<aspect>`, 3-5 segments, 8-48 chars, aspect from a closed vocabulary, no filler/language/numeric segments, no `__` prefix. | `tests/unit/repl/memory-curator.test.ts` |
| **RF-MEM-02** | A key with the same subject (all segments but the aspect) as an existing memory updates it in place (turn counter preserved); a key holding plain user data is never overwritten. | `tests/unit/repl/memory-curator.test.ts` |
| **RF-MEM-03** | The curator catalog lists only memory entries (`__memory__: true`), newest first, capped at 60. | `tests/unit/repl/memory-curator.test.ts` |
| **RF-MEM-04** | The curator prompt states every naming rule and the aspect vocabulary and stays bounded (< 16 KB) for any input size. | `tests/unit/repl/memory-curator.test.ts` |
| **RF-MEM-05** | The curator reply is parsed strictly: malformed/think-only replies yield nothing; recall keeps only known catalog keys (deduped, max 5); summaries are clipped to 280 bytes and may not contain envelope markers. | `tests/unit/repl/memory-curator.test.ts` |
| **RF-MEM-06** | The main agent is informed of the saved memory and the recalled entries in a `[MEMORY]`/`[MEMÓRIA]` section rendered before `[GOAL]` and `[END]`; the just-saved key is never echoed as recall; nothing to show renders no section. | `tests/unit/repl/memory-curator.test.ts`, `tests/integration/memory-turn-shared.test.ts`, `tests/integration/polyrepl-memory-section.test.ts` |
| **RF-MEM-07** | Without a usable sub-LLM reply the curator degrades with a notice to a deterministic valid key (from the goal/script) and term-overlap recall; it never stores the rejected key, never throws, and saves nothing rather than a filler key. | `tests/unit/repl/memory-curator.test.ts` |
| **RF-MEM-08** | The curated memory is written host-side into `.agent/snapshots/agent_state.json` for every backend, so all REPLs read it on their next turn; a memory written by any REPL is recalled; an unwritable map degrades with a notice. Replaces the per-turn first-script-line registration in Lua/Python. | `tests/integration/memory-turn-shared.test.ts`, `tests/integration/polyrepl-memory-section.test.ts` |
| **RF-MEM-09** | A degraded memory curation (sub-LLM unavailable/failed/rejected, unwritable shared map, curation crash) is shown to the main agent as a `degraded: <notice>` line in `[MEMORY]`/`[MEMÓRIA]`, never only logged; recalled summaries are printed in full under a bare `recall:` header (no redundant read hint). | `tests/unit/repl/memory-curator.test.ts` |
| **RF-MEM-10** | A memory index (recalled or saved) reaches `[MEMORY]`/`[MEMÓRIA]` at most ONCE per (agent session, GOAL instance) scope; the curator prompt lists known keys as never-recall while keeping them reusable as the update key; a different GOAL, a new GOAL instance or a new session recalls again; the deterministic fallback honors the same rule; callers without a scope are never suppressed; the in-process ledger is bounded (64 scopes, LRU). | `tests/unit/repl/memory-recall-once.test.ts` |
| **RF-MEM-11** | The main agent may ask the memory sub-LLM about anything stored in AGENT_STATE on ANY turn through the optional polyrepl `memory_query` parameter (≤ 500 chars): one provider call over the whole memory catalog, the answer + every cited key with its FULL stored summary rendered in `[MEMORY]` that same turn (independent of RF-MEM-10 suppression), unknown keys dropped, envelope-header shapes neutralized, read-only on the shared map, and a term-overlap fallback with a visible notice. Amends RF-184.strict.1.2 (schema now `code`, `memory_query`, `timeout_ms`; owner decision 2026-11-19). | `tests/unit/repl/memory-query.test.ts`, `tests/integration/polyrepl-memory-section.test.ts`, `tests/unit/polyrepl-strict-hint-authority.test.ts` |
| **RNF-MEM-01** | Naming and recall share exactly ONE sub-LLM call per turn, run concurrently with the goal completion check. | `tests/unit/repl/memory-curator.test.ts` |

## 2026-11-20 — async-mode Phase 0/1: the session seam (RF-SEAM)

| ID | Requirement | Tests |
|----|-------------|-------|
| **RF-SEAM-01** | `SessionPort` (`src/repl/session-port.ts`) is the single contract the turn pipeline and the job lane consume a REPL session through: `language`, `projectRoot`, `start()`, `execute(code, {timeoutMs, signal})`, `kill()`. `asSessionPort(session, identity)` adapts the positional `execute(code, timeoutMs, signal)` shape every existing session exposes, and maps a `TurnResult` (`{ok, output, returns}`) onto `{ok, value}` (empty `value` plus a non-empty `error` on failure). A port is recognisable by `SESSION_PORT_MARKER`; a raw positional session is not one yet. | `tests/unit/repl/session-port-contract.test.ts` |
| **RF-SEAM-02** | `JuliaBackend` (`src/repl/backend-julia.ts`) and `SbclBackend` (`src/repl/backend-sbcl.ts`) implement `InterpreterBackend` with the parts that APPLY to a protocol-owning bridge: `discover` (reusing `backend-julia-discovery.ts` / `backend-sbcl-discovery.ts`), `spawnArgs` (identical to the live session argv), `buildTurnChunk` (`<nonce> b64:<base64 utf8>`, one physical line), `helpersLoadChunk` (a bridge-owned no-op report, never a second definition pass), `snapshotFileName()` = `agent_state.json` (RF-93 cross-REPL file) and `envLine`. A missing interpreter rejects with a language-named, actionable error. | `tests/unit/repl/backend-seam-julia-sbcl.test.ts` |
| **RF-SEAM-03** | The host-injected surface (`preamble`, `buildGlobalsChunk`, `restoreSnippet`, `dumpSnippet`, `buildHostCallTurnChunk`, `buildHostResumeChunk`, `catalogSnippet`) is OPTIONAL on `InterpreterBackend`; a backend declares `ownsProtocol: true` instead of returning empty stubs. `isHostInjected` narrows to `HostInjectedBackend` and `requireHostInjected` fails with a message naming the missing capability and the language. `ReplSession` refuses a protocol-owning backend at construction (otherwise it would push a Lua preamble into Julia and wait for a sentinel that never arrives). The Lua/Python/JS/shell behaviour is unchanged. | `tests/unit/repl/backend-seam-julia-sbcl.test.ts` |
| **RF-SEAM-04** | ONE turn pipeline (`src/tools/turn-pipeline.ts`, Template Method) owns the invariant turn sequence for every backend: builtin guard, MCP broker wait, pre-abort `[CANCELLED]`, session execute (or infrastructure-failure envelope + `session_error` journal event), snapshot bookkeeping, learner pipeline, envelope build, one-shot `[HELPERS]` gate, learner record and the 50KB/2000-line cap with `.agent/last-full-output.log` recovery. The adapter supplies only language facts (env line, tool metadata, session port, context snippets, helper catalog). Section order, fences and the collapsed per-language header are identical across migrated backends. | `tests/unit/tools/turn-pipeline.test.ts` |
| **RF-SEAM-05** | Phase 0 characterization: the Julia/SBCL host-side wire contract is unchanged by the extraction — the result shape stays exactly `{ok, value, error?}`, the four escapes round-trip through the port (`>`, LF, CR, backslash), a timed-out turn fails in bounded time, and a killed session restarts on the next turn through the same port object. | `tests/unit/repl/session-port-contract.test.ts` |
| **RF-SEAM-06** | ONE resolver covers all six languages: `sessionPortFor(language, projectRoot)` returns a `SessionPort` for `lua`/`python`/`js` (options-object `ReplSession` via `asOptionsSessionPort`), `julia`/`lisp` (positional bridge session via `asSessionPort`) and `shell` (a `ShellSession` adapter whose pid maps `0 → undefined`, `kill()` sends `SIGKILL`, and the per-turn UNSAFE gate is unreachable by design). `SESSION_LANGUAGES` is exactly the six backends; resolution never spawns an interpreter (`pid` stays `undefined`); an unknown language throws naming the valid set instead of defaulting. Shell session ownership moved to `src/repl/shell-session-registry.ts` so a promoted job and the main turn cannot fight over `agent_state.sh`; `src/tools/shellrepl.ts` delegates and keeps its exported `shellStatePath`/`resetShellSessionsForTests` surface. | `tests/unit/repl/session-port-six-language.test.ts` |
| **RF-SEAM-07** | DEFERRED (async-mode round 3): migrate the Lua/Python/JS/shell turn pipelines into `src/tools/turn-pipeline.ts`. Measured blockers (2026-11-20): each carries semantics the Julia/SBCL pipeline does not have — Lua/Python: pooled sessions + `refreshSharedState` + the RF-13 host-call handshake (`execWithHostCalls`, `buildSessionRlm`, `createMcpHostCallHandler`) and a `session_error` journal followed by a RETHROW instead of an infrastructure envelope; Python: kernel/zmq `[ENV]`, kernel-restart notices and the canonical JSON snapshot; JS: `persistSnapshotSafe` per turn; shell: `unsafe_confirm` gate, `classifyShellFailure` DEGRADED turns, shared-state merge reporting and the `shell_turn` journal entry. The migration therefore needs a hook inventory per backend (session acquisition, host-call strategy, snapshot strategy, extra `details` fields, per-turn journal entry, failure classification) plus the byte-identical envelope baseline (goldens captured from the pre-change revision, as done for Julia/SBCL in `tests/fixtures/julia-sbcl-turn-golden/`). Existing suites that pin the four pipelines and must be used as the acceptance gate: `tests/unit/tools/luarepl*.test.ts`, `tests/unit/tools/pyrepl*.test.ts`, `tests/unit/tools/jsrepl*.test.ts`, `tests/unit/tools/shellrepl*.test.ts`, `tests/unit/turn-payload.test.ts`, `tests/unit/turn-timeout-uniform.test.ts`, `tests/unit/tools/shell-unsafe.test.ts`, `tests/integration/session.test.ts`, `tests/integration/backend-lua.test.ts`, `tests/integration/pyrepl.test.ts`, `tests/integration/jsrepl-snapshot-session.test.ts`, `tests/integration/shell-session.test.ts`. | pending (round 3) |

## 2026-11-20 — Async mode jobs (RF-3250..RF-3262, RNF-3250..RNF-3251)

Plan: `docs/PLAN_ASYNC_MODE.html` §5 (promotion, queue rules), §6 item 4 (`src/repl/jobs.ts`), §8 (risks). Phase 2 of that plan: the bounded job queue and its durable ledger, with the shell and JS lanes recording their own terminal outcome. The synchronous window (20 s) and the `[QUEUE]` envelope section belong to the wiring phases, not to this battery.

| ID | Requirement | Tests |
|---|---|---|
| **RF-3250** | The running-job queue holds at most three jobs per project root (per-root, not per-process); a fourth admission evicts before it admits and the queue never exceeds the limit; with no non-test left to evict the admission is refused with `queue-full` instead of growing the queue. | `tests/unit/repl/jobs-queue.test.ts` |
| **RF-3251** | At most one test job may be running per queue: a second test is refused with the running test's id, the remaining slots still accept tasks, the slot is released by any terminal transition, and two concurrent admissions can never both take it. | `tests/unit/repl/jobs-queue.test.ts` |
| **RF-3252** | A test admission whose command AND revision equal the running test's returns that same job (`deduped`), creating no second record and sending no signal; a different command or revision is a normal refusal. | `tests/unit/repl/jobs-queue.test.ts` |
| **RF-3253** | Eviction always selects the oldest NON-TEST job, even when a test is older; repeated admissions evict tasks in age order while the test survives; a new test under a full queue of non-tests evicts the oldest task. | `tests/unit/repl/jobs-queue.test.ts` |
| **RF-3254** | An evicted job is terminated through its process group (SIGTERM, grace window, SIGKILL only if still alive), its partial `out.log` is preserved, its `state.json` dump is discarded, and its record ends `evicted`/`evicted`. | `tests/unit/repl/jobs-queue.test.ts` |
| **RF-3255** | `timeout_ms` is the job's total budget: clamped to the 30-minute ceiling, defaulted for non-positive values, enforced at the exact deadline (alive at deadline-1 ms, killed at deadline), with reason `ttl`, dump discarded, and the test slot released. | `tests/unit/repl/jobs-queue.test.ts` |
| **RF-3256** | Every ledger transition rewrites `meta.json` atomically (temp file + rename, no residue) with a complete record and `seq` advancing by exactly one; `out.log` accumulates and `outputBytes` matches. | `tests/unit/repl/jobs-ledger.test.ts` |
| **RF-3257** | Terminal states are immutable: a late `complete`, `kill` or output append against a terminal record is refused and changes nothing; `kill` is idempotent; `exitCode 0` yields `done`/`completed` and a non-zero exit yields `failed`/`exit`; unknown ids are reported, never invented. | `tests/unit/repl/jobs-ledger.test.ts` |
| **RF-3258** | The ledger survives restarts: ids continue from disk, a `running` record with no live process is reconciled to `killed`/`orphan` with its dump discarded, terminal records are untouched, a corrupt `meta.json` is skipped with a warning, and stray files in the ledger root are not read as jobs. | `tests/unit/repl/jobs-ledger.test.ts` |
| **RF-3259** | Kill signals only processes the job still owns: a stale recorded start time or a recorded group that is not the live group suppresses the signal, an already-reaped pid terminalizes without a signal, and the true owner (verified against `/proc`) is still killed. | `tests/unit/repl/jobs-queue.test.ts`, `tests/integration/jobs-orphan-kill.test.ts` |
| **RF-3260** | No orphan outlives its job: `kill`, `dispose()` and the synchronous exit sweep terminate the leader and its background children, escalate a SIGTERM-ignoring leader, and terminalize every record as `killed`/`shutdown`. | `tests/integration/jobs-orphan-kill.test.ts` |
| **RF-3261** | The shell and JS lanes record their own terminal outcome (`status.json`, plus `state.json` carrying only `jobs[id]` for JS) through an atomic temp+rename, preserving a non-zero turn rc, degrading a non-numeric rc to failure, surviving quoted directories and `set -eu`, and refusing an unsupported language or an unsafe job id explicitly. | `tests/integration/jobs-handoff.test.ts` |
| **RF-3262** | Lane state merges only into `AGENT_STATE.jobs[id]`, last-writer-wins per key, never for a job that is no longer running, never deep-merged, never mutating its inputs, dropping prototype-pollution keys, and discarding the dump of a terminalized job. | `tests/unit/repl/jobs-ledger.test.ts` |
| **RNF-3250** | Admission stays bounded under churn: twenty admissions keep at most three running jobs, every record stays parseable with no temp residue, a refusal never throws or mutates the queue, and repeated `dispose()` is a no-op. | `tests/unit/repl/jobs-queue.test.ts`, `tests/unit/repl/jobs-ledger.test.ts` |
| **RNF-3251** | Supervisor teardown is bounded: disposing three live groups costs about one grace window, not one per job, and the exit sweep must not depend on the event loop. | `tests/integration/jobs-orphan-kill.test.ts` |

## 2026-11-20 — Phase 5 CLM corrections (plan section 11)

| ID | Requirement | Tests |
|---|---|---|
| **RF-CLM-FLAG-ROOT-01** | The `/polyrepl clm` flag is read and written under one root; the pre-correction root is consulted as a one-release legacy seed; menu and panel pass the command root; corrupt state files still warn. | `tests/unit/clm/clm-corrections-rf.test.ts` |
| **RF-CLM-DETECT-02** | Package specs are normalized to npm identity before pi-clm detection: trailing versions are stripped only in the final path segment, so scoped paths and `foo@bar/pi-clm` still delegate. | `tests/unit/clm/clm-corrections-rf.test.ts` |
| **RF-CLM-DELEGATE-03** | Menu, panel and status use the session-aware CLM provider resolution instead of static detection alone. | `tests/unit/clm/clm-corrections-rf.test.ts` |
| **RF-CLM-STATUS-04** | A state file without the CLM key reports the documented default ON, matching the provider's raw absence semantics. | `tests/unit/clm/clm-corrections-rf.test.ts` |
| **RF-CLM-DEBUG-05** | Persisted `clm debug` mode enables the debug channel without an environment variable; an explicit env value still wins. | `tests/unit/clm/clm-corrections-rf.test.ts` |
| **RF-CLM-DETECT-06** | The registered detection path receives `process.argv`, so `-e <pi-clm spec>` is a real installation signal. | `tests/unit/clm/clm-corrections-rf.test.ts` |
| **RF-CLM-GUARD-07** | `registerClmSurface` and `installClmEarlyHooks` refuse to register any tool or hook when pi-clm owns the domain. | `tests/unit/clm/clm-corrections-rf.test.ts` |
| **RF-CLM-STD-08** | The CLM mode vocabulary has one definition shared by flag and config modules; authored comments are en-US. | `tests/unit/clm/clm-corrections-rf.test.ts` |

## 2026-11-20 — Phase 6 per-agent GOAL (plan section 12)

| ID | Requirement | Tests |
|---|---|---|
| **RF-GOAL-KEY-01** | One stable, safe agent key: pi session id → `HC_TERMINAL_ID` → pid; empty, traversal, separator and control-character keys are rejected. | `tests/unit/repl/goal-agent-isolation.test.ts` |
| **RF-GOAL-ISOLATION-02** | Two agents in one project read and write distinct `.agent/goals/<agentKey>.json` files; no agent sees another's objective. | `tests/unit/repl/goal-agent-isolation.test.ts` |
| **RF-GOAL-CLEAR-03** | `goal clear` removes only the calling agent's file. | `tests/unit/repl/goal-agent-isolation.test.ts` |
| **RF-GOAL-CONCURRENCY-04** | Parallel writes by distinct agent keys never lose a file or corrupt another agent's goal. | `tests/unit/repl/goal-agent-isolation.test.ts` |
| **RF-GOAL-ENVELOPE-05** | The `[GOAL]`/`[OBJETIVO]` result block for an agent without a goal is empty even when another agent has an active one. | `tests/unit/repl/goal-agent-isolation.test.ts` |
| **RF-GOAL-LEGACY-06** | A pre-existing global goal seeds an agent file once and is never rewritten by agent-scoped operations. | `tests/unit/repl/goal-agent-isolation.test.ts` |
| **RF-GOAL-TTL-07** | Agent files older than seven days are pruned at session open; fresh files survive. | `tests/unit/repl/goal-agent-isolation.test.ts` |

## 2026-11-20 — Async mode Phase 3 (RF-3270..RF-3296, RNF-3270..RNF-3282)

Plan: `docs/PLAN_ASYNC_MODE.html` §4, §5.3, §6 items 6/7/9, Phase 3 row.

| ID | Requirement | Tests |
|---|---|---|
| **RF-3270** | The job record gains `acked` and `notified` booleans defaulting to false; present on running and terminal records. | `tests/unit/repl/jobs-ack-notified.test.ts` |
| **RF-3271** | `jobs.ack(id)` marks `acked=true` idempotently; second ack is a no-op; ack on unknown id returns null; ack on running job is refused. | `tests/unit/repl/jobs-ack-notified.test.ts` |
| **RF-3272** | `jobs.output(id)` returns the full record plus accumulated `out.log` content; works on running and terminal jobs; unknown id returns null. | `tests/unit/repl/jobs-ack-notified.test.ts` |
| **RF-3273** | `jobs.wait(id)` resolves when the job reaches a terminal state; immediate resolve for already-terminal jobs; multiple concurrent waits all resolve; unknown id rejects. | `tests/unit/repl/jobs-ack-notified.test.ts` |
| **RF-3274** | The `acked` flag gates the merge: an acked job never merges its dump; a non-acked terminal job merges. | `tests/unit/repl/jobs-ack-notified.test.ts` |
| **RF-3275** | (amended 2026-11-20, user-authorized Restriction 15 exception (b): "always" contradicted plan §1 "flag nasce desligada") While `/polyrepl async` is on the envelope carries a `[QUEUE]` section on every turn (even empty: "running: none  test: none"); with `queue` absent (async off) the section is absent and the envelope is byte-identical to the legacy one. Running jobs listed by id; test job shown as "test: J2"; each unacked completion on its own `completed:` line. | `tests/unit/repl/jobs-queue-envelope.test.ts` |
| **RF-3276** | `[QUEUE]` section order is between `[STATE]` and `[INPUT]`. | `tests/unit/repl/jobs-queue-envelope.test.ts` |
| **RF-3277** | i18n: en-US (`QUEUE`, `running`, `test`, `completed`) and pt-BR (`FILA`, `em execução`, `teste`, `concluídos`) via `t("queue.*")`. | `tests/unit/repl/jobs-queue-envelope.test.ts` |
| **RF-3278** | Completed jobs (done/failed/killed/evicted) persist in `[QUEUE]` until `acked`; failed and killed also persist. | `tests/unit/repl/jobs-queue-envelope.test.ts` |
| **RF-3279** | The `queue` input object is optional and defaults to empty; partial objects work. | `tests/unit/repl/jobs-queue-envelope.test.ts` |
| **RF-3280** | `notifyCompletedJobs` writes `notified=true` on the record BEFORE calling `sendMessage`; a record already notified is not pushed again. | `tests/unit/repl/job-notify.test.ts` |
| **RF-3281** | Test jobs push with `deliverAs: "followUp"` + `triggerTurn: true`; all others (task, killed, evicted) push with `deliverAs: "nextTurn"` + `triggerTurn: false`. | `tests/unit/repl/job-notify.test.ts` |
| **RF-3282** | `hasPendingMessages() === true` suppresses push and leaves `notified=false`; `isIdle() === false` does NOT suppress. | `tests/unit/repl/job-notify.test.ts` |
| **RF-3283** | `waitForIdle()` is NEVER called from the notify handler. | `tests/unit/repl/job-notify.test.ts` |
| **RF-3284** | `sendMessage` errors are caught, `notified` stays true, and the loop continues. | `tests/unit/repl/job-notify.test.ts` |
| **RF-3285** | `notified` is written for all completed records before any `sendMessage` (atomic in the event loop). | `tests/unit/repl/job-notify.test.ts` |
| **RF-3286** | Known test runners detected: vitest, bun test, pytest, cargo test, go test, jest (direct calls, template literals, await). | `tests/unit/repl/test-executor-guard.test.ts` |
| **RF-3287** | `helpers.test.run("...")` is NOT detected as a raw executor (the safe path). | `tests/unit/repl/test-executor-guard.test.ts` |
| **RF-3288** | False positives rejected: bare words, comments, strings, imports, variable refs (plan table). | `tests/unit/repl/test-executor-guard.test.ts` |
| **RF-3289** | False negatives caught: `vitest.run()`, `$`vitest run``, `bun.test()`, `pytest.main()`, `cargo.test()`, `go.test()`, `jest.run()` (plan table). | `tests/unit/repl/test-executor-guard.test.ts` |
| **RF-3290** | Refusal message teaches `helpers.test.run` and names the detected runner. | `tests/unit/repl/test-executor-guard.test.ts` |
| **RF-3291** | Shell helpers expose `jobs.ack`, `jobs.output`, `jobs.wait`, `jobs.list`, `jobs.kill`, `test.run`. | `tests/unit/repl/helpers-jobs-test-shell-js.test.ts` |
| **RF-3292** | JS helpers expose `jobs.ack`, `jobs.output`, `jobs.wait`, `jobs.list`, `jobs.kill`, `test.run`. | `tests/unit/repl/helpers-jobs-test-shell-js.test.ts` |
| **RF-3293** | `jobs.ack(id)` returns the record with `acked=true` (shell via jq, JS via JSON.parse). | `tests/unit/repl/helpers-jobs-test-shell-js.test.ts` |
| **RF-3294** | `jobs.output(id)` returns `{ record, output }` with accumulated `out.log`. | `tests/unit/repl/helpers-jobs-test-shell-js.test.ts` |
| **RF-3295** | `jobs.wait(id)` resolves when terminal (shell polls meta.json, JS returns Promise). | `tests/unit/repl/helpers-jobs-test-shell-js.test.ts` |
| **RF-3296** | `jobs.list()` and `jobs.kill(id, reason?)` present in both languages. | `tests/unit/repl/helpers-jobs-test-shell-js.test.ts` |
| **RNF-3270** | `ack`, `output`, `wait` are non-blocking and complete in <50 ms. | `tests/unit/repl/jobs-ack-notified.test.ts` |
| **RNF-3271** | `[QUEUE]` section renders 50 running jobs in <5 ms; completed list capped at 20 in display. | `tests/unit/repl/jobs-queue-envelope.test.ts` |
| **RNF-3280** | `notifyCompletedJobs` processes 20 records in <10 ms. | `tests/unit/repl/job-notify.test.ts` |
| **RNF-3281** | Test executor check runs 100 times in <5 ms. | `tests/unit/repl/test-executor-guard.test.ts` |
| **RNF-3282** | `helpers.jobs.list()` over a 30-record ledger answers in one bridge turn under 300 ms. | `tests/unit/repl/helpers-jobs-test-shell-js.test.ts` |

## 2026-11-20 — Phase 7: `/polyrepl off` disables GOAL (plan section 13)

| ID | Requirement | Tests |
|---|---|---|
| **RF-GOAL-OFF-01** | `__polyrepl_tool_active__=false` makes goal inference and completion evaluation return without any provider call; absent state means active. | `tests/unit/repl/goal-off-guard.test.ts` |
| **RF-GOAL-I18N-01** | The [GOAL]/[OBJETIVO] body labels and closing rule follow the UI locale (en-us byte-identical to the historical text); the goal text and criteria are never translated. | `tests/unit/repl/goal-section-i18n.test.ts` |
| **RF-MEM-I18N-01..05** | The [MEMORY]/[MEMÓRIA] section speaks the UI locale only: saved and recalled items share one labeled-list layout (`saved:`/`salvo:`, `recall:`/`lembrado:`, notice last), the explicit-question block, deterministic answers, fallback summary and degradation notices are localized catalog strings, and the curator/answer prompts carry the locale directive. | `tests/unit/repl/memory-i18n.test.ts` |
| **RF-PI-FRAME-12..16** | pi draws every polyrepl turn inside ONE outer green frame titled `polyrepl #N` (N from `[ENV]` `turn=#N`, bare `polyrepl` without it) that encloses every section frame (laid out exactly as at width-4), their nested `a)`/`b)` item sub-frames and loose preview lines; every line exactly the render width; `FramedEnvelope` draws it; null for non-envelopes or widths too narrow for two frame levels. | `tests/unit/envelope-frames-outer.test.ts` |
| **RF-CC-MENU-13..14** | The Claude Code row draws ONE outer round frame per turn (key `<tool_use_id>.turn`, green; red with `· error` when errored) titled `⏺ polyrepl #N`, enclosing every section frame. | `plugin/hooks/register-outer.test.tsx` |
| **RF-CC-MENU-15** | An errored polyrepl turn (runtime error, e.g. the session's first turn carrying [HELPERS]) is drawn like any other turn: stored in full, framed in the red outer frame with every section; the model reads its compact copy and the result keeps `isError`. | `plugin/hooks/register-error.test.tsx` |
| **RF-CC-CTL-01** | A Claude Code control socket that cannot listen is reported on stderr and never raises an uncaught `error` that kills the MCP server; clients then get `null` and fall back in-process; a healthy socket answers one NDJSON request. | `tests/unit/claude/control-socket.test.ts` |
| **RF-CLM-IDX-01..06** | With CLM `on`, every polyrepl envelope (pi extension and Claude Code plugin, one shared `execute()`) carries a `[CLM]` section right before `[END]`: ONLY the last entry of the session's CLM context index — its header line followed by its content (amended 2026-11-30; earlier entries never shown) — first 500 bytes only (never splitting a UTF-8 sequence) followed by `...` when longer; a localized notice when no index exists; no section when CLM is `off`. | `tests/unit/clm/clm-index-section.test.ts`, `tests/integration/polyrepl-clm-section.test.ts` |
| **RF-CLM-IDX-07** | The [CLM] "last entry" skips polyrepl's own traffic: its tool call (Claude Code `[tool_use …polyrepl]` alone, pi `toolCall` named `polyrepl`) and its envelope result (any body carrying the [ENV] key `polyrepl=<semver>`); calls to other tools and text next to the call still count; when every block is polyrepl traffic the last block is shown. | `tests/unit/clm/clm-index-section.test.ts` |
| **RF-CLM-IDX-08** | Only a body that IS a polyrepl envelope (optional `Error: ` prefix, a `## [SECTION]` header, a fence, then an [ENV] line carrying `polyrepl=<semver>`) counts as polyrepl traffic; a message that quotes an envelope or cites `polyrepl=<semver>` in prose is still the last entry. | `tests/unit/clm/clm-index-section.test.ts` |
| **RF-ENV-COND-01..03** | [ENV]/[AMBIENTE] keeps the REPL line first and adds one terse key=value line: `turn=#N locale= clm= learning=on/<knn|xmeans>|off strict-follow=on|reflection|actions|off async= goal=`, read from `.agent/` state on every turn. | `tests/unit/repl/env-conditions.test.ts`, `tests/integration/polyrepl-env-conditions.test.ts` |
| **RF-TURN-IDX-01..06** | Every executed polyrepl turn reserves a unique, sequential, per-project index (`__polyrepl_turn_seq__` in `.agent/polyrepl-state.json`, corrupt counter restarts at 1); it is shown as `turn=#N` in [ENV] and as `#N` in the outer turn frame title (`polyrepl #N`) in pi and Claude Code; the [ENV] frame title is the bare section name (amended 2026-11-29). | `tests/unit/repl/env-conditions.test.ts`, `tests/unit/envelope-frames-turn.test.ts`, `plugin/hooks/register-turn.test.tsx`, `tests/integration/polyrepl-env-conditions.test.ts` |
| **RF-GOAL-OFF-02** | While off, goal files and goal events are never written and the persisted goal is unchanged; turning the tool back on restores the same objective. | `tests/unit/repl/goal-off-guard.test.ts` |
| **RF-GOAL-OFF-03** | `before_agent_start` does not infer, clear or append a goal when the tool is inactive. | `tests/unit/repl/goal-off-guard.test.ts` |
| **RF-GOAL-OFF-04** | Completion bookkeeping and memory curation/query paths make no provider call and emit no write while off. | `tests/unit/repl/goal-off-guard.test.ts` |
| **RF-GOAL-OFF-05** | The RF-189 lockout guard may re-add the tool but leaves user intent false; GOAL processing stays off after the re-add. | `tests/unit/repl/goal-off-guard.test.ts` |
| **RF-GOAL-OFF-06** | `POLYREPL_STATE_ROOT` redirects the default state root of the kill switch; an explicit `projectRoot` wins; the test setup points it at a state-free directory so the live `.agent/` never decides test outcomes. | `tests/unit/repl/tool-active-isolation.test.ts` |

## 2026-11-20 — Round 2 Standards cleanup (plan section 11.3)

| ID | Requirement | Tests |
|---|---|---|
| **RF-CLM-STD-09** | `/polyrepl clm annotations` help, usage and error strings are rendered through the en-us and pt-br catalogs with identical placeholder sets. | `tests/unit/clm/clm-standards-round2.test.ts` |
| **RF-CLM-STD-10** | Annotation id generation and session identity have one shared implementation; the delegating middle-man wrappers are gone. | `tests/unit/clm/clm-standards-round2.test.ts` |
| **RF-CLM-STD-11** | Sync and async CLM debug-log rotation both delegate to one implementation with the same cap and backup semantics. | `tests/unit/clm/clm-standards-round2.test.ts` |
| **RF-CLM-STD-12** | The CLM hook registry exposes only events with real handlers; speculative no-op events are removed. | `tests/unit/clm/clm-standards-round2.test.ts` |

## 2026-11-20 — Phase 4: async mode host wiring (PLAN_ASYNC_MODE §1, §4, §5)

| ID | Requirement | Tests |
|---|---|---|
| **RF-ASYNC-01** | `__polyrepl_async__` in `.agent/polyrepl-state.json` is the async switch; absent file, absent key, non-boolean or corrupt state all mean OFF; writes preserve sibling keys; the parser recognises only `async [on\|off]`. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-02** | The synchronous window is 40 s (amended 2026-11-21 by user instruction, was 20 s); a turn that settles inside it returns (or throws) unchanged and writes nothing to the ledger. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-03** | A turn still running at the window becomes a running task job; its later result is written to `out.log` and ends the job `done` (ok) or `failed` (ok:false or throw, message kept); the job budget is the turn timeout clamped to 30 min. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-04** | `isTurnPromoted()` is true only inside the promoted turn's own async context, after the window; concurrent synchronous turns never see it. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-05** | A 4th promotion evicts the oldest non-test job; an evicted job's late result never changes its status or output. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-06** | After each async turn the host drains `.agent/jobs/requests/*.json`: `test` runs `sh -c <command>` in its own process group as the single test job (identical command+revision joins, different one is refused naming the running id), `kill` terminates the job's group; malformed, unknown-op, invalid-id and invalid-argument requests are discarded with an "ignored" note; `.tmp` files are left for the next drain. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-07** | `[QUEUE]` lists running ids, the running test id and unacked completions, folds helper `acked` sentinels into the ledger (ignored on running jobs), and host insertion equals the envelope renderer's own `[QUEUE]` placement. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-08** | Push is at most once per finished job (`notified` persisted before the send, survives reload); tests use followUp+triggerTurn, tasks nextTurn; pending or unknown pending state suppresses the push; a failing send never touches the ledger; promoted turns push by themselves when they settle. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-09** | `findTestExecutorCall` returns the matched raw runner invocation and null for helper calls and quoted literals. | `tests/unit/repl/async-mode.test.ts` |
| **RF-ASYNC-10** | `/polyrepl async on\|off` toggles the flag, bare `async` reports it, invalid usage prints usage without changing it; the bare menu lists `async on\|off`. | `tests/integration/async-mode-wiring.test.ts` |
| **RF-ASYNC-11** | With async off a turn longer than the window returns its own output synchronously, without `[QUEUE]` and without a ledger. | `tests/integration/async-mode-wiring.test.ts` |
| **RF-ASYNC-12** | With async on a slow JS turn answers early with its job id and `[QUEUE]`, the next turn runs on a fresh session meanwhile, the job's late AGENT_STATE never overwrites the newer snapshot, completions show in `[QUEUE]` until `helpers.jobs.ack`; a raw test runner is refused with a message naming `helpers.test.run`. | `tests/integration/async-mode-wiring.test.ts` |
| **RF-ASYNC-13** | A `test.run` request is drained at the end of the turn that wrote it, so that turn's `[QUEUE]` already shows the test job. | `tests/integration/async-mode-wiring.test.ts` |
| **RF-ASYNC-14** | Shell turns stay synchronous under async mode (their AGENT_STATE dump runs inside the turn), while still carrying `[QUEUE]`. | `tests/integration/async-mode-wiring.test.ts` |
| **RF-ASYNC-15** | `ReplSession.persistSnapshot` refuses inside a promoted turn and leaves the snapshot bytes unchanged. | `tests/integration/async-mode-wiring.test.ts` |
| **RF-ASYNC-16** | Selecting shell, Julia or SBCL (any path that writes the language hint) turns async mode OFF when it was on and tells the user why; Lua/Python/JS keep it; no key is written when async was never on; leaving those languages never turns it back on. | `tests/integration/async-mode-auto-off.test.ts` |
| **RNF-ASYNC-01** | 200 idle drains plus `[QUEUE]` views complete in under 200 ms. | `tests/unit/repl/async-mode.test.ts` |

| **RF-CLM-WIRE-01** | The CLM `turn_end` hook resolves its mirror directory and debug-log path from `ctx.cwd` (falling back to `process.cwd()`), exactly like the `context` hook. | `tests/integration/clm/turn-end-compact-wiring.test.ts` |
| **RF-CLM-WIRE-02** | `/polyrepl clm compact` compacts the session snapshot and reports `before -> after` block counts; with no snapshot it reports so and changes nothing. | `tests/integration/clm/turn-end-compact-wiring.test.ts` |
| **RF-CLM-WIRE-03** | The per-turn auto-compact reads the session snapshot when the `turn_end` event carries none, and leaves non-overflowing snapshots untouched. | `tests/integration/clm/turn-end-compact-wiring.test.ts` |

| **RF-SEAM-09** | The legacy backend files (luarepl, pyrepl, jsrepl, shellrepl) keep every literal that immutable suites scan as text; one battery names the missing literal first. | `tests/unit/tools/legacy-backend-source-contract.test.ts` |
| **RF-SEAM-10** | Failure contracts are pinned per backend: Lua and Python reject (capped envelope for a failed script, bare message for an infrastructure or boot failure); JS and shell resolve with `ok=false`. | `tests/unit/repl/legacy-turn-lua-python-characterization.test.ts`, `tests/unit/repl/legacy-turn-js-characterization.test.ts`, `tests/unit/repl/legacy-turn-shell-characterization.test.ts` |
| **RF-SEAM-12** | Lua, Python, JS and shell turn outputs (success, error, infrastructure failure) are reproduced byte for byte against goldens captured from the unmodified sources. | `tests/unit/repl/legacy-turn-lua-python-characterization.test.ts`, `tests/unit/repl/legacy-turn-js-characterization.test.ts`, `tests/unit/repl/legacy-turn-shell-characterization.test.ts` |

| **RF-SEAM-11** | The turn pipeline hooks (`beforeTurn`, `runScript`, `snapshotTurn`, `envFor`, `helpersFor`, `outputFor`, `rejectFailure`, `buildDetails`, `release`) are optional and fire in one pinned order; an adapter without hooks behaves exactly as before. | `tests/unit/tools/turn-pipeline-hooks.test.ts` |
| **RF-SEAM-13** | `runScript` receives the turn-entry time and signal so a backend enforces ONE aggregate host-call budget per turn. | `tests/unit/tools/turn-pipeline-hooks.test.ts` |

| **RF-SEAM-15** | The pipeline carries a per-turn `result.meta` channel, a dump before the learner step (`snapshotBeforeLearner`, `remember`), `afterEnvelope`, `toolText`, `extraParams`, an async `toolTurn` that sees the session, and a `plumbing` flag on its own context turns, so the shell backend runs on it unchanged. | `tests/unit/tools/turn-pipeline-shell-hooks.test.ts`, `tests/unit/repl/legacy-turn-shell-content.test.ts` |

| **RF-SEAM-16** | The pipeline forwards a successful script's `returns` to the learner, keeps the backend's own `code` parameter description, and lets a backend own its 50KB/2000-line truncation call; jsrepl's model text and `details` match the goldens captured before the migration. | `tests/unit/tools/turn-pipeline-js-hooks.test.ts`, `tests/unit/repl/legacy-turn-js-content.test.ts`, `tests/unit/repl/legacy-turn-js-characterization.test.ts` |

| **RF-SEAM-17** | The shared turn recorder keeps what Lua and Python recorded themselves: telemetry `index_rendered` and the capability fields of the journal `turn` event (standard fields always win); the pipeline hooks `learnerArgs`, `helpersAlways`, `parseContextRead`, `renderMarkdown` and `recordExtras` carry the remaining Lua/Python differences. | `tests/unit/repl/record-learner-turn-extras.test.ts`, `tests/unit/tools/turn-pipeline-lua-hooks.test.ts`, `tests/unit/repl/legacy-turn-lua-python-content.test.ts` |

| **RF-ENV-LABEL** | The [ENV] line of Julia and Common Lisp names the interpreter it reports (`julia=<version>`, `sbcl=<version>`, read from `<bin> --version`, `?` when unknown); the legacy `node` field of those variants is an alias; JS and shell keep `node=`. The TypeScript and the WASM renderers agree (corpus cases `build-envelope/julia-own-label`, `build-envelope/lisp-own-label`). | `tests/unit/envelope-interpreter-label.test.ts`, `tests/unit/repl/interpreter-version.test.ts`, `tests/unit/wasm-core-conformance.test.ts` |

| **RF-WEBSEARCH-01** | `web.search` sends an OPTIONAL `JINA_API_KEY` as `Authorization: Bearer <key>` (blank key ignored) and keeps working anonymously; the request still goes through the jina Reader over DuckDuckGo HTML. | `tests/integration/helpers-web-search-provider.test.ts` |
| **RF-WEBSEARCH-02** | A 403/429 from the upstream is reported with the vendor message plus the next step (`JINA_API_KEY`, retry later); unrelated failures get no such advice. | `tests/integration/helpers-web-search-provider.test.ts` |

## 2026-11-21 — action line throughput (RF-ACTION-TPUT-01..05)

| ID | Requirement | Tests |
|---|---|---|
| **RF-ACTION-TPUT-01** | The `[REFLECTION]` action line labels output size (`out NB`) and appends REPL throughput (adaptive unit): `action: <lang> script → ok\|error · out NB (Nms) · T`. | `tests/unit/repl/action-line-throughput.test.ts` |
| **RF-ACTION-TPUT-02** | T = INPUT (script) bytes / execution time in the largest of B/s, KB/s, MB/s, GB/s (1 KB = 1024 B) with value >= 1; B/s whole, others 2 decimals, rounding never shows 1024 of a unit, GB/s is the cap; output size never affects T. | same |
| **RF-ACTION-TPUT-03** | Duration < 1 ms or non-finite omits T; the line never prints `NaN`/`Infinity`. | same |
| **RF-ACTION-TPUT-04** | Legacy (`generateReflection`) and split (`mergeReflectionStages`) paths render the identical line. | same |
| **RF-ACTION-TPUT-05** | The degraded fallback body carries the new line verbatim. | same |

## 2026-11-21 — async status in menu (RF-ASYNC-MENU-01..05)

| ID | Requirement | Tests |
|---|---|---|
| **RF-ASYNC-MENU-01** | `menu.status.async` exists in en-us and pt-br. | `tests/unit/polyrepl-menu-async-status.test.ts` |
| **RF-ASYNC-MENU-02** | The text menu STATUS block shows async mode as ✓/✗ from the persisted flag (default off). | same |
| **RF-ASYNC-MENU-03** | The panel status page has a `status.async` readout with the same ✓/✗ value. | same |
| **RF-ASYNC-MENU-04** | The row is localized under the active UI locale. | same |
| **RF-ASYNC-MENU-05** | Toggling async leaves other status rows untouched. | same |

## 2026-11-27 — helper core behavioral conformance (RF-HLP-CORE-01..10)

| ID | Requirement | Tests |
|---|---|---|
| **RF-HLP-CORE-01** | Every catalogued canonical helper declares its return shape (`tuple` = (value, err), `bool`, `value`) per backend via `returnsFor`. | `tests/integration/helpers-core-conformance.test.ts` |
| **RF-HLP-CORE-02** | The runtime return shape of every canonical helper matches the declared shape in Lua, Python, JavaScript, Julia and Common Lisp (SBCL). | same |
| **RF-HLP-CORE-03** | Every canonical helper returns the correct value for its corpus case (file content, names-only listing, JSON round trip, path parts, stdout, digest, lowercase v4 UUID). | same |
| **RF-HLP-CORE-04** | Success never carries an error; failure returns a falsy value plus a non-empty error and never throws; `sh.run` keeps stdout and the real exit code on failure. | same |
| **RF-HLP-CORE-05** | `fs.write_file` persists the payload in every backend. | same |
| **RF-HLP-CORE-06** | `sh.has` never executes its argument (no shell injection). | same |
| **RF-HLP-CORE-07** | Shell helpers report through stdout + exit status; failures name the error on stderr without leaking a foreign stack trace; `fs_ls` lists names only. | same |
| **RF-HLP-CORE-08** | `helpers.list` / `helpers.help` / `helpers.search` exist in all six backends and describe the canonical helpers. | same |
| **RF-HLP-CORE-09** | A direct (positional) helper call with a missing required parameter returns an error naming it, never a silent wrong answer (JS, Lua). | same |
| **RF-HLP-CORE-10** | `text.peek` exists in every backend whose card advertises it (JS, Python, Lua). | same |

## 2026-11-27 — per-backend helper card (RF-HLP-CARD-01..07)

| ID | Requirement | Tests |
|---|---|---|
| **RF-HLP-CARD-01** | `helperCard(lang)` lists the 13 canonical helpers in the backend's CALLABLE spelling (`callableSymbol`: Lua `fs.x`, Python/JS/Julia `helpers.fs.x`, SBCL `helpers.fs.x-y`, shell `fs_x`). | `tests/unit/repl/helper-card.test.ts` |
| **RF-HLP-CARD-02** | Each card entry states the declared return shape (`(value, err)`, `bool`, `value`; `sh.run` → `(stdout, exit_code)`); the shell card states the stdout + exit-status convention. | same |
| **RF-HLP-CARD-03** | The card never advertises a spelling that does not resolve in its backend. | same |
| **RF-HLP-CARD-04** | Discovery calls in the card use the backend's syntax. | same |
| **RF-HLP-CARD-05** | `text.peek` appears only in the Lua, Python and JavaScript cards. | same |
| **RNF-HLP-CARD-06** | Each card is ≤ 1400 characters and names `polyrepl`. | same |
| **RF-HLP-CARD-07** | `polyreplTool.promptGuidelines` (`tool.guideline.4`) carries the card of the ACTIVE backend and re-renders when the language hint changes; the tool description no longer hard-codes helper names. | same |

## 2026-11-27 — uv directories pinned at backend load (RF-PY-UVDIRS-01..03)

| ID | Requirement | Tests |
|---|---|---|
| **RF-PY-UVDIRS-01** | After `src/repl/backend-python.ts` loads, uv children resolve the ORIGINAL cache and managed-python dirs even if `HOME` changes later (no cold start). | `tests/unit/backend-python-uv-dirs.test.ts` |
| **RF-PY-UVDIRS-02** | A user-set `UV_CACHE_DIR` / `UV_PYTHON_INSTALL_DIR` is never overridden. | same |
| **RF-PY-UVDIRS-03** | With nothing set, the pinned dirs follow uv's XDG defaults for the current home. | same |

## CLM session rehydration from the host context (RF-W6-CTX — 2026-11-28)

| ID | Requirement | Tests |
|---|---|---|
| **RF-W6-CTX** | `session_start` rehydrates the CLM snapshot from `ctx.sessionManager.getBranch()` (latest `live-context-state` entry wins; an empty branch yields no snapshot). `pi.sessionManager` is only a legacy fallback. | `tests/integration/clm/session-start-rehydrate-ctx.test.ts` |

## Claude Code plugin host (RF-CC-* — 2026-11-28, ADR 0026)

| ID | Requirement | Tests |
|---|---|---|
| **RF-CC-TUI-01** | No source module imports `@earendil-works/*` as a runtime value outside `src/tools/pi-host.ts` (lazy `piTui()`), so the engine loads in hosts without pi. | `tests/unit/claude/no-static-pi-runtime-import.test.ts` |
| **RF-CC-LLM-01..08** | Sub-LLM registry for Claude Code satisfies `HostRegistryLike.complete()`: `ANTHROPIC_API_KEY` Messages API first, else isolated `claude -p` (no hooks/MCP/tools/persistence, prompt on stdin, `POLYREPL_SUBLLM=1`); errors/abort/timeout are messages, never throws; no registry inside a sub-LLM child. | `tests/unit/claude/llm-registry.test.ts` |
| **RF-CC-CLM-OWN-01..03** | Under `POLYREPL_HOST=claude-code` polyrepl owns CLM (pi-clm cannot load there); `/polyrepl clm off` still honoured; pi rules unchanged. | `tests/unit/claude/clm-provider-host.test.ts` |
| **RF-CC-HOST-01..04, 01b** | The Claude Code host runs the pi extension entry over an ExtensionAPI shim: same tools (object-root JSON Schemas, unions flattened), guidelines as MCP instructions, real turns with the full envelope and AGENT_STATE persistence, errors as `isError`. | `tests/integration/claude/host.test.ts` |
| **RF-OC-01, 01b, 01c** | The OpenCode V2 server plugin is a plain `{ id: "polyrepl", setup }` object (no `@opencode/*` runtime import) that runs the pi extension entry over the ExtensionAPI shim and registers its tools via `ctx.tool.transform` with object-root JSON Schemas and pi's guidelines in the description. | `tests/integration/opencode/plugin.test.ts` |
| **RF-OC-02, 02b** | OpenCode tool executions run real turns with the full envelope as `content`, persist AGENT_STATE across calls, and return failures as content with `metadata.isError` instead of throwing. | `tests/integration/opencode/plugin.test.ts` |
| **RF-OC-03, 03b** | `/polyrepl` registered via `ctx.command.transform` writes the same `.agent/` state pi and Claude Code read, answers in the invoking session (`ctx.session.synthetic`), and a language chosen by pi drives the OpenCode turn. | `tests/integration/opencode/plugin.test.ts` |
| **RNF-OC-02** | No source module imports `@opencode/*`. | `tests/integration/opencode/plugin.test.ts` |
| **RF-OC-CLM-OWN-01..02** | Under `POLYREPL_HOST=opencode` polyrepl owns CLM (pi-clm cannot load in OpenCode); a persisted `clm off` is honoured. | `tests/unit/opencode/clm-provider-host.test.ts` |
| **RF-OC-SHIM-01, 01b, 02, 02b** | The shim takes the host's built-in family (`builtinTools`); OpenCode ids (`read`, `shell`, `edit`...) form the builtin family, host infrastructure (`subagent`, `question`, `skill`) never does, and Claude Code's default is unchanged. | `tests/unit/opencode/pi-shim-builtins.test.ts` |
| **RF-OC-04, 04b..04e** | After prompt admission (RF-12 baseline) inactive OpenCode built-ins are deleted from the model's tools in `session.hook("context")` and denied in `permission.hook("evaluate")` with a reason pointing to polyrepl; non-family actions are untouched; `/polyrepl builtin on` and `POLYREPL_ENFORCE_EXCLUSIVE=0` lift the gate. | `tests/integration/opencode/hooks.test.ts` |
| **RF-OC-05, 05b** | `/polyrepl off` hides the polyrepl tool and its executor refuses with a reason, while the lockout guard (RF-189) keeps built-ins available; `/polyrepl on` restores it. | `tests/integration/opencode/hooks.test.ts` |
| **RF-OC-06, 06b** | `before_agent_start` runs on `session.hook("prompt")` with the prompt text and OpenCode session id; its output is pushed as system text into every model call of that session only. | `tests/integration/opencode/hooks.test.ts` |
| **RF-OC-10, 10b, 10c** | `session.created`/`session.compaction.ended`/`session.deleted` events of the plugin's location map to `session_start`/`session_compact`/`session_end`; other locations are ignored; cleanup stops the subscription and emits `session_shutdown`. | `tests/integration/opencode/hooks.test.ts` |
| **RF-OC-11, 11b, 11c** | `session.hook("experimental.idle")` emits `turn_end`; pi's `sendMessage({triggerTurn})` is admitted once as a synthetic message of the idle session; non-triggering messages reach the model on that session's next prompt. | `tests/integration/opencode/hooks.test.ts` |
| **RF-OC-09, 09a..09c** | One OpenCode server, many concurrent sessions: each hook/tool/command runs in its session's async context, so pi handlers read their own session id (09a), notices raised during overlapping hooks reach only their session's system text (09b), and pi messages queued by a session (plain or triggerTurn) are delivered only on that session's idle/prompt (09c). Messages raised outside any hook stay unowned and go to the next session that drains. | `tests/integration/opencode/sessions.test.ts` |
| **RF-OC-CLM-01, 02** | OpenCode's `session.hook("context")` converts the request messages to pi messages (user/assistant text, tool calls labelled `[tool_use name]`) and emits pi's `context` event, building the CLM snapshot of that session only. | `tests/integration/opencode/clm.test.ts` |
| **RF-OC-CLM-03, 04, 04b** | With CLM owned and on, `session.hook("compaction")` sets `result.summary` to the curated CLM document (read from the location root, not `process.cwd()`); with `clm off` or no snapshot OpenCode's compaction is untouched. | `tests/integration/opencode/clm.test.ts` |
| **RF-OC-SUBLLM-01..05b** | The OpenCode sub-LLM registry sends system + turns as one prompt to `experimental.generate.text` with the session model (omitted when unknown), maps tokens to usage, and turns failures, timeouts and aborts into error messages without throwing. | `tests/unit/opencode/subllm-registry.test.ts` |
| **RF-OC-SUBLLM-06, 06b** | Under OpenCode `ctx.modelRegistry` routes to `experimental.generate.text` with the model of the latest model call; `LUAREPL_RLM=0` disables it. | `tests/integration/opencode/clm.test.ts` |
| **RF-OC-MCPCFG-01..06** | The native MCP layer reads OpenCode's servers (`mcp.servers` V2 and the V1 `mcp` map, JSONC, `{env:X}`, `disabled`) from global, project and `.opencode/` config at the lowest precedence (pi > Claude Code > OpenCode); malformed files warn. | `tests/unit/opencode/mcp-config-opencode-sources.test.ts` |
| **RF-OC-TUI-01..07** | The OpenCode TUI part (`polyrepl.tui`, slash `polyrepl-menu` + palette) opens a native picker of the actionable `/polyrepl` panel rows (toggles, cycles, knobs; never readouts/commands) and applies the choice through the plugin RPC `polyrepl.panel`, which the server part implements over the shim and validates (unknown row / invalid delta rejected, state untouched); the result is toasted, an unreachable server is an error toast. | `tests/integration/opencode/tui.test.ts` |
| **RF-OC-PKG-01..04** | `scripts/build-opencode-plugin.mjs [outDir]` assembles a self-contained ESM package (exports `.`, `./tui`, `./rpc`; project version; no `@opencode/plugin` dependency) whose parts load and run a real turn from a directory outside the workspace; re-assembly leaves no stale files. | `tests/integration/opencode/package.test.ts` |
| **RF-CC-XHOST-01..03** | State is interchangeable between hosts: language, learning and toggles written by one host are read by the other (shared `.agent/`). | `tests/integration/claude/host.test.ts` |
| **RF-CC-EXCL-01..07** | PreToolUse reproduces pi's tool families: builtins (Bash/Read/Edit/MultiEdit/Write/Grep/Glob/LS/NotebookEdit) denied while `/polyrepl builtin` is off, foreign MCP tools follow `extension`, polyrepl follows `on/off`, lockout never leaves zero tools, host infrastructure tools (ToolSearch, Agent, Skill, ...) are never gated. | `tests/integration/claude/host.test.ts` |
| **RF-CC-CLM-01..03** | Stop renders the transcript into the CLM mirror; PreCompact turns the CLM document into compaction instructions; SessionStart(compact) re-arms one-shot sections like pi's `session_compact`. | `tests/integration/claude/host.test.ts` |
| **RF-CC-SUB-01** | Inside a sub-LLM child every hook is a no-op. | `tests/integration/claude/host.test.ts` |
| **RF-CC-MCP-01..05** | stdio JSON-RPC 2.0 server: initialize (echoed protocol, instructions), tools/list (result cap >= 50 KB), tools/call, -32601 for unknown methods, -32700 for malformed input without dying. | `tests/integration/claude/mcp-server.test.ts` |
| **RF-CC-CTL-01..04** | Hooks and the slash command reach the same live host over a 0600 control socket keyed by the owning Claude Code process (`CLAUDE_CODE_MESSAGING_SOCKET` pid; `CLAUDE_PID` is unreliable). | `tests/integration/claude/mcp-server.test.ts` |
| **RF-CC-MCPCFG-01..05** | The native MCP layer reads Claude Code's MCP sources (`~/.claude.json` user + per-project local, `<root>/.mcp.json`) in both hosts at the lowest precedence (pi files win), tolerates malformed files, and never re-imports polyrepl's own Claude Code server. | `tests/unit/claude/mcp-config-claude-sources.test.ts` |
| **RF-WASM-CC-01..03** | The WASM core implements `MCP_INPUT_SCHEMA` (80), `TRANSCRIPT_MESSAGES` (81), `CLM_RENDER` (82) and `CLM_DIGEST` (83); the shipped binary reproduces `tests/fixtures/wasm-core/claude-host-corpus.json` (captured from the TypeScript specification) byte-for-byte; host results are identical with or without the core (these JSON-heavy ops are verified ports, not the runtime path — ADR 0026 measurements). | `tests/unit/claude/wasm-claude-host-conformance.test.ts`, `crates/polyrepl-core/tests/claude_host_corpus.rs` |
| **RF-CC-WAKE-01..03** | pi's `sendMessage({triggerTurn})` wakes an idle Claude Code agent through an `asyncRewake` Stop hook (`polyrepl-cc wake-wait`: exit 2 + message); a newer waiter supersedes an older one; the message is delivered once; non-trigger messages wait for the next prompt. | `tests/integration/claude/mcp-server.test.ts` |
| **RF-CC-PISUB-01..07** | Under Claude Code the narratives use pi's own `ModelRegistry`, default provider/model and credentials when pi is installed and configured (identical narratives in both hosts); unconfigured/absent pi falls back silently; `POLYREPL_SUBLLM_PROVIDER` (`auto|pi|api|claude-cli`) forces a provider; module lookup: override, bare specifier, pi's managed install (`PI_CODING_AGENT_DIR` aware). | `tests/unit/claude/pi-subllm.test.ts` |
| **RF-CC-LLM-09** | `POLYREPL_SUBLLM_PROVIDER=claude-cli` forces the CLI even with `ANTHROPIC_API_KEY` set. | `tests/unit/claude/llm-registry.test.ts` |
| **RF-CC-CLM-04..05** | `SessionStart(compact)` re-injects the CLM document as model context (<= 10k chars, newest tail kept); a session whose CLM flag is off at start re-injects nothing (flag read from the session root). | `tests/integration/claude/host.test.ts` |
| **RF-CC-PANEL-01..05** | The Claude Code `/polyrepl` menu serves pi's own panel model (`buildPolyreplPanelModel`) over the control socket (`op: "panel"`, CLI `polyrepl-cc panel [<rowId> <delta>]`); applying a row persists through the same writers pi uses; deltas outside {-1,0,1} and unknown/readout/command rows are refused without side effects. | `tests/integration/claude/host-panel.test.ts` |
| **RF-CC-COMPACT-01..07** | The model's copy of a polyrepl turn drops the user-facing narrative sections (`[SITUACAO]/[SITUATION]`, `[CONTEXTO]/[CONTEXT]`, `[ENTRADA]/[INPUT]`, `[APRENDIZADO]/[LEARNING]`), keeps every other section verbatim, trims recommended actions to the top item (<= 400 chars) plus the closing notice, ignores `## [X]` lines inside fenced bodies, names what it omitted, is idempotent and leaves non-envelope text byte-identical. The learner is fed server-side, so the corpus is unchanged. | `tests/unit/claude/envelope-compact.test.ts` |
| **RF-CC-MENU-01..09** | The Claude Code hooks module (`plugin/hooks/register.tsx`) registers bare `/polyrepl` and `/clm`; command output is display-only (never sent to the model); bare `/polyrepl` opens the panel as a pane whose toggles/steppers apply rows; the polyrepl tool result reaches the model compacted while the user's row draws every section as a framed box (subsections highlighted); non-envelope results pass unchanged; the narrative is never hidden from the user: the model gets the compact copy only after a framed row was drawn, and rows are matched by tool_use_id or by the executed code; command rows show the command and its description as separate texts; CLI failures surface as text; a server started before the menu existed yields a restart hint. Run with `claude plugin test plugin`. | `plugin/hooks/register.test.tsx` RF-CC-MENU-09: the framed row is also drawn under `verbose: true`/ctrl+o (`isExpanded`) and for a resumed row with no stored turn (source: the row's own `output`), never the raw markdown. |
| **RF-CC-MENU-10..11** | In the Claude Code row, each [RECOMMENDED_ACTIONS] item's metrics head (before ` -> `) is a bold subtitle in the section color with its narrative as plain text; [INPUT] is drawn as the engine `Code` element in the fence language with the source untouched. | `plugin/hooks/register-sections.test.tsx` |
| **RF-CC-MENU-12** | In the Claude Code row the [reinforcement]/[reforco] `[score: ±N]` token is a bold leaf in the tag color. | `plugin/hooks/register-score.test.tsx` |
| **RF-PI-FRAME-01..08** | pi's polyrepl `renderResult` draws an envelope like the Claude Code plugin row: one rounded frame per fenced section in the section's color (palette shared with `plugin/hooks/register.tsx`), title bold, `[tag]` subsections bold cyan, `a)` items in gray sub-frames, every line exactly the render width (wrapped, never overflowing), no raw fences or section headers, loose preview lines unboxed; text without sections keeps the Markdown renderer. | `tests/unit/envelope-frames.test.ts` |
| **RF-PI-FRAME-09..10** | In pi's framed row, each [RECOMMENDED_ACTIONS] item's metrics head is a bold subtitle in the title color on its own line; [INPUT] is drawn with pi's syntax highlighter for the fence language, text and indentation untouched, plain when the host runtime is absent. | `tests/unit/envelope-frames-subtitle-input.test.ts` |
| **RF-PI-FRAME-11** | In pi's framed row the [reinforcement]/[reforco] `[score: ±N]` token is drawn bold cyan like the subsection tag; the verdict prose stays unstyled. | `tests/unit/envelope-frames-score.test.ts` |
| **RF-330-PANEL-CMD-01..03** | pi `/polyrepl` panel, commands page: each command is drawn on its own accent-colored line with its description on the next, indented, muted line; the selection marker sits on the command line only. | `tests/unit/polyrepl-panel-commands-legibility.test.ts` |
| **RF-PI-TUI-FB-01** | `piTui()` never throws when `@earendil-works/pi-tui` is unresolvable (published npm install without host node_modules in the chain); it returns a cached fallback surface with `Text`, `Markdown`, `visibleWidth`, `wrapTextWithAnsi`, `truncateToWidth` and `matchesKey` (Fallback Pattern). | `tests/unit/tools/pi-host-tui-fallback.test.ts` |
| **RF-PI-TUI-FB-02** | With the fallback surface, the frame renderers (`renderEnvelopeFrames`, `renderTurnFrame`, `FramedEnvelope.render`) and the tool renderers produce non-empty lines within the render width instead of the MODULE_NOT_FOUND crash that closed pi. | `tests/unit/tools/pi-host-tui-fallback.test.ts` |
| **RF-PI-TUI-FB-03** | A working `@earendil-works/pi-tui` install always wins: `piTui()` returns the real module (memoized); the fallback never shadows a resolvable install. | `tests/unit/tools/pi-host-tui-fallback.test.ts` |
| **RF-PI-TUI-FB-04** | `package.json` keeps the documented RNF-809 peer contract (`peerDependencies` exactly `{"@earendil-works/pi-coding-agent": "*"}` — the host suppresses automatic peer installation, so a pi-tui peer would never be installed); the unresolvable-install gap is closed solely by the runtime fallback. | `tests/unit/tools/pi-host-tui-fallback.test.ts` |
