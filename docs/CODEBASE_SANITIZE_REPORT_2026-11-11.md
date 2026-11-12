# Codebase Sanitization Report — polyrepl

**Date:** 2026-11-11 · **Version analyzed:** 0.29.0 · **Mode:** Read-only audit (Consulta)
**Scope:** entire repository at `/home/einar/Documentos/polyrepl` — `src/`, `tests/`, `scripts/`, `bench/`, `crates/`, `docs/`, root config.
**Author:** polyrepl agent · **Language:** en-US (project rule, Restriction 13)

> **No source file was modified.** This document is a diagnostic artifact. Every removal
> candidate below still requires an explicit approval decision before any code is touched.

---

## 1. Method

| Phase | Technique | Tooling |
|---|---|---|
| Inventory | File/line counts per directory, extension census | `find`, `wc`, `os.walk` |
| Module graph | Relative-specifier resolution (`.ts/.mts/.js/.mjs/.cjs` + `index` + vitest `.js`→`.ts` alias), edge classification (`import` / `reexport` / `dynamic` / `sideeffect`) | custom Node analyzer |
| Reachability | BFS from `src/index.ts` over the resolved edge set | custom Node analyzer |
| Symbol liveness | Export declaration extraction + per-symbol consumer map + whole-corpus word-boundary occurrence sweep | custom Node analyzer + `grep -w` cross-check |
| Duplication | Contiguous block hashing (window 15 lines, ≥8 non-trivial lines) + pairwise unique-line intersection | custom Python analyzer |
| Python / Lua | `def`/`class` and `function` extraction + identifier frequency index | custom Python analyzer |
| Markers / deps | `TODO/FIXME/XXX/HACK/TEMP/DEBUG` sweep; `package.json` dependency usage sweep | `grep` |
| Verification | Every candidate re-checked with an independent `grep -rIn -w` and a file-level occurrence breakdown | `grep` |

Corpus for symbol sweeps: `src/`, `tests/`, `scripts/`, `bench/`, root `*.md`/`*.json`.
Excluded from every sweep: `node_modules/`, `dist/`, `crates/*/target/`, `.git/`, `.jj/`, `.agent/`,
`.vector-memory/`, `.codebase-index/`, `__pycache__/`, `docs/` (gitignored working notes).

**Deliberate blind spots** (each one can hide real dead code — see §9):
dynamic `import()` with a computed specifier, Python `getattr`/`__main__` dispatch, shell entry
points invoked by path, and Lua helper packs loaded by name.

---

## 2. Repository inventory

### 2.1 Size by area

| Area | Files | Lines | Notes |
|---|---:|---:|---|
| `src/` | 468 | 66,110 | includes 137 `.pyc` + 4 runtime artifacts (see §7.3) |
| `tests/` | 541 | 74,687 | 436 test files per the last recorded run |
| `scripts/` | 15 | 2,004 | |
| `docs/` | 284 | 54,073 | gitignored except 4 files (§7.4) |
| `crates/` | 835 | 1,088,957 | dominated by `crates/polyrepl-core/target/` |
| `bench/` | 2 | 233 | |
| `.pi/` (skills) | 260 | 10,111 | agent skills, not product code |

### 2.2 Source LOC per `src/` subdirectory (excluding `__pycache__`)

| Directory | Files | Lines | Share |
|---|---:|---:|---:|
| `src/repl/` | 59 | 14,801 | 28 % |
| `src/python/` | 83 | 11,963 | 23 % |
| `src/js/` | 45 | 7,086 | 13 % |
| `src/tools/` | 18 | 6,224 | 12 % |
| `src/clm/` | 39 | 3,183 | 6 % |
| `src/mcp/` | 16 | 2,858 | 6 % |
| `src/lua/` | 19 | 2,797 | 5 % |
| `src/rlm/` | 15 | 2,166 | 4 % |
| `src/shell/` | 14 | 1,590 | 3 % |
| `src/i18n/` | 4 | 1,006 | 2 % |
| `src/wasm/` | 4 | 606 | 1 % |
| `src/cli/` | 1 | 108 | <1 % |
| `src/julia/` + `src/sbcl/` | 4 | 1,201 | 2 % |

Extension census of `src/`: 158 `.ts` · 83 `.py` · 44 `.js` · 19 `.lua` · 12 `.sh` · 2 `.jl` · 2 `.lisp` · 2 `.mjs` · 137 `.pyc`.

### 2.3 Baseline health

Last recorded validation: **3,928 tests passing**, typecheck 0 errors, build 0 warnings
(`fix_situation` commit `79f0e32e`; working copy clean at scan time). All findings below are
**additive to a green baseline** — none of them is a regression.

---

## 3. Executive summary

| # | Finding | Category | Severity | Confidence | Action |
|---|---|---|---|---|---|
| F-01 | **19 `src/` modules have zero production importers** — reachable only from tests | Dead code (structural) | Important | 95 % | Report / decide: wire, retire, or mark |
| F-02 | **7 runtime symbols declared and never referenced anywhere** | Dead code (symbol) | Important | 99 % | Safe to delete (verify §5.1) |
| F-03 | **36 runtime symbols exported but used only inside their own file** | Over-exporting | Cosmetic | 99 % | Drop the `export` keyword |
| F-04 | **13 unused imports in `src/`** (31 incl. tests) | Dead code (import) | Cosmetic | 99 % | Safe to delete |
| F-05 | **4 Lua functions declared and never referenced** | Dead code (symbol) | Recommendation | 80 % | Verify pack surface, then delete |
| F-06 | **27 Python `def`/`class` with zero external references** | Dead code (symbol) | Recommendation | 75 % | Verify dynamic dispatch, then delete |
| F-07 | **147 duplicated 15-line blocks; up to 307 identical lines between two backends** | Duplication | Important | 99 % | Extract a shared turn pipeline |
| F-08 | **Runtime artifacts and bytecode inside `src/`** (4 files + 137 `.pyc`) | Hygiene / operation | Cosmetic | 100 % | Delete + prevent regeneration |
| F-09 | **`docs/` is gitignored — this report is untracked** | Operation | Important | 100 % | Owner decision |
| F-10 | `typesafe-sdk` optional dependency is stale (its only RF was removed 2026-11-07) | Dependency | Recommendation | 95 % | Remove the dependency entry |
| F-11 | 3 invisible entry points (subprocess-spawned) defeat static reachability | Structural | Recommendation | 100 % | Document the spawn map |
| F-12 | `src/shell/bridge.d.mts` duplicates the 40-symbol contract of `bridge.mjs` | Duplication | Recommendation | 90 % | Generate it, or keep in sync manually |
| F-13 | 4 `TODO` markers in `src/tools/builtin-toggle.ts` | False positive | — | 100 % | **Not debt** — intentional TODO-aesthetic menu (RNF-818) |

Totals: **13 findings** · 1 structural-important, 1 important, 1 important, 1 important,
3 recommendation-level, 2 cosmetic, 1 false positive.

---

## 4. Dead code — structural findings

### 4.1 F-01 — 19 modules with no production importer (Important, 95 %)

These modules are compiled and shipped in `dist/`, but **no file under `src/` imports them**.
Their only consumers are test files. They are therefore *live code with no production caller*.

| Module | LOC (approx.) | Imported by | Note |
|---|---:|---|---|
| `src/rlm/chunking.ts` | 300 | `tests/unit/rlm/chunking.test.ts` | AGENTS.md already flags RLM as frozen |
| `src/rlm/compaction.ts` | 120 | `tests/unit/rlm/notes-compaction.test.ts` | |
| `src/rlm/jit.ts` | 260 | `tests/unit/rlm/jit.test.ts` | |
| `src/rlm/memory-store.ts` | 110 | `tests/unit/rlm/memory-store.test.ts` | |
| `src/rlm/notes.ts` | 90 | `tests/unit/rlm/notes-compaction.test.ts` | |
| `src/rlm/progress.ts` | 60 | `tests/unit/rlm/progress.test.ts` | |
| `src/rlm/reflect.ts` | 80 | `tests/unit/rlm/reflect.test.ts` | |
| `src/rlm/turn-wiring.ts` | 70 | `tests/unit/rlm/turn-wiring.test.ts` | |
| `src/rlm/window-telemetry.ts` | 70 | `tests/unit/rlm/window-telemetry.test.ts` | |
| `src/repl/agent-state.ts` | 260 | `tests/unit/repl/agent-state-canonical.test.ts`, `tests/unit/cross-repl-shared-state.test.ts` | canonical state format, 9 test imports |
| `src/repl/backend-julia-discovery.ts` | 80 | `tests/unit/repl/backend-julia-discovery.test.ts`, `tests/unit/tools/julia-sbcl-repl.test.ts` | Julia/SBCL do not implement `InterpreterBackend` |
| `src/repl/backend-sbcl-discovery.ts` | 80 | `tests/unit/repl/backend-sbcl-discovery.test.ts`, `tests/unit/tools/julia-sbcl-repl.test.ts` | same |
| `src/repl/consume-reflection.ts` | 140 | `tests/unit/reflection-consumption.test.ts`, `tests/unit/reflection-marker-i18n.test.ts` | |
| `src/repl/helper-catalog.ts` | 90 | `tests/unit/repl/helper-catalog.test.ts`, `tests/unit/repl/helper-parity.test.ts` | |
| `src/repl/jupyter-hmac.ts` | 50 | `tests/unit/jupyter-hmac.test.ts` | |
| `src/clm/budget.ts` | 120 | `tests/unit/clm/budget.test.ts` | |
| `src/clm/pressure.ts` | 130 | `tests/unit/clm/pressure.test.ts` | |
| `src/clm/test-types.ts` | 60 | `tests/unit/clm/live-context-tool.test.ts` | |
| `src/wasm/ops.ts` | 90 | `tests/unit/narrative-resilience.test.ts` | WASM delegation layer — see §5.1 |

**Interpretation.** Most of these are *not* accidents: they are subsystems built ahead of their
wiring (RLM v2 features, the Julia/SBCL backend seam, the canonical `AGENT_STATE` format).
The hygiene defect is **not the code** — it is the absence of a machine-readable statement
that the code is intentionally dormant. `AGENTS.md` §11 states this for `src/rlm/`, but no
equivalent marker exists in the files themselves, and no tooling enforces it.

**Recommended handling (owner decision, one option each):**

1. *Mark dormant* — add a module-header comment (`// DORMANT: no production importer (RF-xxx)`)
   and list them in a `docs/` ledger. Zero behavior change. **Lowest risk.**
2. *Wire them* — the RLM chunking/JIT/compaction stack and `src/wasm/ops.ts` are the most
   valuable candidates; `src/repl/agent-state.ts` is the clearest gap (canonical state format
   is implemented but the runtime still uses the legacy path).
3. *Retire them* — delete module + its test file in one batch. Requires an explicit
   "previous-session tests are definitively wrong" decision per §5.5 of `AGENTS.md` — do **not**
   do this casually.

### 4.2 F-11 — Invisible entry points defeat static reachability (Recommendation, 100 %)

Three `src/` modules have **zero importers** but are executed as subprocesses:

| Module | Spawned by | Evidence |
|---|---|---|
| `src/mcp/broker.ts` | `src/mcp/broker-spawn.ts:54` — `path.join(dirname(file), isTs ? "broker.ts" : "broker.js")` | detached, per `projectRoot` |
| `src/mcp/cli.ts` | `src/shell/bridge.mjs:659`, `src/repl/backend-shell.ts:119` — `new URL("../mcp/cli.js")` / `path.resolve(..., "mcp", "cli.js")` | fresh process per MCP call |
| `src/cli/provision-binaries.ts` | `scripts/postinstall.mjs:57` — `join(packageRoot, "dist", "cli", "provision-binaries.js")` | postinstall / `--detach` bootstrap |

**These are NOT dead code.** They are, however, invisible to any import-graph tool, which is why
a naive reachability scan flags them. Record them (this report plus a short comment in each file)
so future audits do not re-litigate them.

A fourth invisible surface: `src/js/bridge.mjs` + the 44 files in `src/js/helpers/` are loaded
by the JS backend at runtime (`src/js/bridge.mjs:29-30` reads `helpers/index.js`); the 44 pack
sources are concatenated into `src/js/helpers/index.js` by `scripts/gen-js-helpers.mjs`, which is
**generated — do not hand-edit**. The generator already fails the build when the bundle is stale
(`gen-js-helpers.mjs:80`).

---

## 5. Dead code — symbol level

### 5.1 F-02 — 7 symbols declared and never referenced (Important, 99 %)

Verified twice: (a) not in any import map, (b) the identifier appears on **exactly one line in
the whole repository** — its own declaration.

| Symbol | Location | Consequence of removal |
|---|---|---|
| `resetTurnForTests` | `src/mcp/turn-budget.ts:304` | Exported test hook with no caller — either wire it into a test or delete it |
| `NARRATIVE_RENDER_RESERVE_MS` | `src/repl/learner-pipeline.ts:455` | Budget constant never applied — **likely a missing wiring bug**, not just dead code |
| `stripNoiseViaCore` | `src/wasm/ops.ts:35` | WASM delegation entry point with no caller |
| `buildEnvelopeViaCore` | `src/wasm/ops.ts:50` | same |
| `chunkByTokensViaCore` | `src/wasm/ops.ts:58` | same |
| `truncateHeadViaCore` | `src/wasm/ops.ts:72` | same |
| `isSyncCoreEnabled` | `src/wasm/sync-ops.ts:35` | Sync-core switch never consulted |

**Combined picture.** `src/wasm/ops.ts` exposes five WASM delegation entry points; exactly one
(`parseSentinelViaCore`) has a consumer, and that consumer is a test
(`tests/unit/wasm-core-abi.test.ts`). `src/wasm/sync-ops.ts`'s `isSyncCoreEnabled` has none.
The entire `src/wasm/ops.ts` + `src/wasm/sync-ops.ts` delegation surface is therefore
**production-unreachable** — the Rust core ships in `assets/polyrepl_core.wasm` but is not on
any production code path. `AGENTS.md` describes the WASM core as the "executable specification and
fallback (RF-WASM-06)"; the report and the code disagree.

> ⚠ `NARRATIVE_RENDER_RESERVE_MS` deserves a **behavioural** check, not a deletion: a reserve that
> is declared and never applied usually means a budget was intended but silently dropped.
> Investigate before removing.

### 5.2 F-03 — 36 over-exported runtime symbols (Cosmetic, 99 %)

Exported, but **every occurrence is inside the declaring file**. The `export` keyword widens the
public surface with no consumer. Dropping it is a zero-behavior-change edit that makes the
real API visible in the diff.

| File | Symbols |
|---|---|
| `src/clm/projection.ts:10` | `selectVisibleMessages` |
| `src/clm/provider.ts:36,79` | `CLM_TOOL_NAMES`, `matchesPiClmSpec` |
| `src/i18n/index.ts:23` | `LIST_LOCALES` |
| `src/mcp/catalog.ts:46` | `MAX_TOOLS_PER_SERVER` |
| `src/mcp/frame-codec.ts:13` | `FRAME_KINDS` |
| `src/mcp/host-calls.ts:14` | `MCP_HOST_KINDS` |
| `src/mcp/transport.ts:48` | `MCP_PROTOCOL_VERSION` |
| `src/mcp/turn-budget.ts:38` | `TURN_MARKER_SUFFIX` |
| `src/repl/backend-shell.ts:38,59` | `MCP_SOCKET_CLIENT_PY`, `shellSingleQuote` |
| `src/repl/consume-reflection.ts:51` | `CANONICAL_SUBSECTIONS` |
| `src/repl/context-store.ts:136` | `hashBody` |
| `src/repl/degradation-cause.ts:57` | `NARRATIVE_CARRIED_CAUSES` |
| `src/repl/envelope.ts:432` | `INTELLIGENCE_CAP_CHARS` |
| `src/repl/install-progress.ts:40` | `MIN_REDRAW_MS` |
| `src/repl/journal.ts:49` | `LEARNING_EVENT_MAX_BYTES` |
| `src/repl/jupyter-wire.ts:92` | `buildCmd` |
| `src/repl/learner-channel.ts:69,101,112,137` | `DEFAULT_LEARNER_CHANNEL_TIMEOUT_MS`, `encodeLearnerRequest`, `decodeLearnerResponse`, `spawnLearnerWorker` |
| `src/repl/learner-pipeline.ts:398` | `RECOMMEND_BACKGROUND_BUDGET_MS` |
| `src/repl/learning-context-store.ts:14` | `LAST_CONTEXT_REL` |
| `src/repl/learning-v3.ts:24,25,33,102,193` | `V3_STATUS_REL`, `RECOMMENDATIONS_REL`, `RECOMMENDED_ITEM_MIN`, `readV3Status`, `clampNarrative` |
| `src/repl/libhub-autoinstall.ts:26` | `LIBHUB_STATE_REL` |
| `src/repl/narrative-probe.ts:39,41,43,45,47` | `NARRATIVE_PROBE_MAX_TOKENS`, `NARRATIVE_PROBE_THINKING_TOKENS`, `NARRATIVE_PROBE_REASONING_EFFORT`, `NARRATIVE_PROBE_REPEATS`, `NARRATIVE_PROBE_PROMPTS` |
| `src/repl/normalize-reflection.ts:114` | `getResolver` |
| `src/repl/session.ts:944,946,948` | `ROLLOVER_GRACE_MS`, `ROLLOVER_CONFIRM_MS`, `ROLLOVER_CONFIRM_POLL_MS` |
| `src/repl/state-file.ts:26` | `SHARED_STATE_FILE` |
| `src/repl/toolchain-bootstrap.ts:118,119,124,125,126,201,205,689` | `JULIA_VERSION`, `SBCL_VERSION`, `LOCK_STALE_MS`, `STATE_FILE_NAME`, `LOCK_FILE_NAME`, `toolDir`, `toolBinPath`, `POSTINSTALL_MARKER_KEY` |
| `src/rlm/backend.ts:278,984` | `extractToolCalls`, `reasoningModelKey` |
| `src/rlm/reasoning-reserve.ts:23,25` | `REASONING_RESERVE_HEADROOM`, `REASONING_RESERVE_RELEASE` |
| `src/rlm/jit.ts:3` | `CtxVarNotFoundError` |
| `src/rlm/llm-query.ts:65,72` | `BudgetExceededError`, `DepthExceededError` |
| `src/tools/builtin-toggle.ts:141,284,299,354` | `activateBuiltins`, `handleLanguageList`, `handleLanguageSwitch`, `handleToolsSubcommand` |
| `src/tools/polyrepl-panel.ts:470` | `polyreplPanelOverlayOptions` |
| `src/tools/polyrepl.ts:118` | `SHELL_ACTIVE_KEY` |
| `src/tools/repl-toggle.ts:98` | `deactivateRepl` |

### 5.3 F-04 — Unused imports (Cosmetic, 99 %)

**In `src/` (13):**

| File | Unused binding | Source module |
|---|---|---|
| `src/clm/recovery.ts` | `loadSessionState` | `./session-persistence.js` |
| `src/clm/size-trailer.ts` | `DocumentBlock` | `./types.js` |
| `src/clm/wiring.ts` | `annotateBlockIfOversize` | `./size-trailer.js` |
| `src/clm/wiring.ts` | `getObservations` | `./observation-cap.js` |
| `src/index.ts` | `getClmBufferSize` | `./clm/live-context-tool.js` |
| `src/index.ts` | `resetClmSessionForTests` | `./clm/live-context-tool.js` |
| `src/index.ts` | `recallClmActive` | `./clm/clm-flag.js` |
| `src/mcp/socket-server.ts` | `FrameKind` | `./frame-codec.js` |
| `src/repl/context.ts` | `narrativeBody` | `./narrative-text.js` |
| `src/repl/learner-pipeline.ts` | `ReflectionStageB` | `./reflection-stages.js` |
| `src/tools/builtin-toggle.ts` | `getBuiltinGuard` | `../repl/builtin-guard.js` |
| `src/tools/builtin-toggle.ts` | `setBuiltinGuard` | `../repl/builtin-guard.js` |
| `src/tools/builtin-toggle.ts` | `BuiltinGuardFn` | `../repl/builtin-guard.js` |

> The three `builtin-toggle.ts` rows are worth a second look: `src/repl/builtin-guard.ts` exports a
> guard API, `src/tools/builtin-toggle.ts` imports all three of its symbols, and then never uses
> them. Either the guard is meant to be invoked there and the wiring is missing, or the import is
> stale. Same pattern for `src/index.ts` → `getClmBufferSize` / `resetClmSessionForTests` /
> `recallClmActive`.

**In `tests/` (18)** — same class of finding; listed here for completeness:
`tests/integration/clm/clm-end-to-end.test.ts` (`shouldCancelNativeCompaction`,
`isUserMessageProtected`), `tests/integration/rlm-locale-directive.test.ts` (`t`),
`tests/unit/clm/block-integrity.test.ts` (`IntegrityCheckResult`), `tests/unit/clm/clm-flag.test.ts` (`ClmMode`),
`tests/unit/clm/hooks.test.ts` (`HookEvent`), `tests/unit/clm/mirror-guard.test.ts` (`resetMirrorGuard`),
`tests/unit/clm/recovery.test.ts` (`RecoveryReport`), `tests/unit/defaults-off.test.ts`
(`generateReflection`, `ReflectionInput`, `rememberLanguage`, `resetLiveLanguageForTests`),
`tests/unit/narrative-regression-fix.test.ts` (`makeWrites`),
`tests/unit/polyrepl-cwd-writer.test.ts` (`ReplLanguage`),
`tests/unit/repl/narrative-cause-preservation.test.ts` (`tmpRoot`),
`tests/unit/repl/narrative-prose-survival.test.ts` (`tmpRoot`),
`tests/unit/repl/narrative-turn-ceiling-enforcement.test.ts` (`flush`),
`tests/unit/repl/reflection-budget.test.ts` (`REFLECTION_SCORED`).

> Per `AGENTS.md` §5.5, an unused import is an edit to an **existing test file**. It is
> behavior-neutral (no assertion changes), but it still requires the `tests_modified` registration
> with `exception_id: "c"` (infrastructure-only fix).

### 5.4 F-05 — Lua functions declared and never referenced (Recommendation, 80 %)

`src/lua/helpers/crypto.lua` declares four helpers whose identifier appears on exactly one line
in the entire repository:

| Symbol | Location |
|---|---|
| `srl` | `src/lua/helpers/crypto.lua:13` |
| `ror` | `src/lua/helpers/crypto.lua:14` |
| `ror32` | `src/lua/helpers/crypto.lua:67` |
| `hex2bin` | `src/lua/helpers/crypto.lua:134` |

**Confidence is 80 %, not 99 %**, because Lua helper packs are loaded by *name* through
`src/lua/helpers.lua` (`loadstring(src, "@helpers/" .. name .. ".lua")`) and exposed as global
tables. A `local function` that is never referenced inside its own pack cannot be reached from
outside — but confirm each is declared `local` (not global) before deleting.

The other 17 Lua functions initially flagged (`dir_of`, `m32`, `sha256_block`, `sha256_bytes`,
`hmac_bytes`, `hex_to_pair`, `safe_call`, `assign_pos`, `json_value`, `u32`, `_sha256_hex`,
`_topic_tokens`, `_topic_overlap`, `_compact_payload`, `html_unescape`) **are** used inside their
own files — **false positives**, no action.

### 5.5 F-06 — Python definitions with zero external references (Recommendation, 75 %)

| Location | Symbol |
|---|---|
| `src/python/bridge.py:28` | `marker_of` |
| `src/python/bridge.py:45` | `KernelDied` |
| `src/python/bridge.py:292` | `run_turn_v2` |
| `src/python/bridge.py:313` | `BridgeRef` |
| `src/python/helpers/framework.py:333` | `HelpersNamespace` |
| `src/python/learning/ae_train.py:63` | `corpus_vectors` |
| `src/python/learning/generalize.py:61` | `label_for` |
| `src/python/learning/generalize.py:104` | `cluster_fingerprint` |
| `src/python/learning/journal.py:26` | `journal_path` |
| `src/python/learning/keras_ae.py:134` | `JSONLinearAE` |
| `src/python/learning/keras_ae.py:396` | `read_sidecar` |
| `src/python/learning/kkeras.py:17` | `ensure_backend` |
| `src/python/learning/kkeras.py:52` | `degraded_reason` |
| `src/python/learning/kkeras.py:59` | `reset_cache_for_tests` |
| `src/python/learning/libs.py:35` | `manifest_path` |
| `src/python/learning/reduce.py:206` | `PcaReducer` |
| `src/python/learning/status.py:249` | `refresh_card` |
| `src/python/learning/train.py:69` | `random_corpus` |
| `src/python/learning/train.py:123` | `save_artifact` |
| `src/python/learning/universes.py:43` | `action_path` |
| `src/python/learning/xmeans.py:16` | `XMeansResult` |
| `src/python/libhub/autoinstall.py:106` | `default_probe` |
| `src/python/libhub/autoinstall.py:225` | `default_runner` |
| `src/python/libhub/targets.py:53` | `import_name_for` |
| `src/python/libhub/targets.py:91` | `running_minor` |
| `src/python/pyrepl_state.py:225` | `dump_state_with_scope` |
| `scripts/train_autoencoder_keras.py:22` | `sha256_file` |

**Confidence 75 %.** The Python side is invoked as a *module* (`python -m learning.recommend`,
built in `src/repl/learning-v3.ts` per `src/repl/learner-python.ts:5`), so cross-module references
are invisible to a name sweep. Candidates whose name matches a `python -m <module>` target, or
that are called via `getattr`, must be verified by reading the caller.

`src/python/learning/` holds **29 modules** and `src/python/helpers/` **36 packs**; both are
loaded dynamically (`framework.py` auto-registration, `python -m learning.*`), so the raw
"module never imported" list (134 entries) is **almost entirely noise** and is not reported here.

---

## 6. Duplication and redundancy

### 6.1 F-07 — The six backend tools are copy-pasted (Important, 99 %)

`src/tools/` contains six near-identical turn pipelines. Measured as the count of shared
*unique* non-blank lines:

| Pair | Shared lines | File sizes |
|---|---:|---|
| `luarepl.ts` ↔ `pyrepl.ts` | **307** | 484 / 544 |
| `juliaRepl.ts` ↔ `sbclRepl.ts` | **225** | 339 / 338 |
| `jsrepl.ts` ↔ `pyrepl.ts` | 206 | 468 / 544 |
| `jsrepl.ts` ↔ `luarepl.ts` | 202 | 468 / 484 |
| `juliaRepl.ts`/`sbclRepl.ts` ↔ `shellrepl.ts` | 153 | 339/338 / 519 |
| `jsrepl.ts` ↔ `shellrepl.ts` | 108 | 468 / 519 |
| `polyrepl.ts` ↔ any backend | 33–57 | 717 |

A contiguous-block scan (15-line window, ≥8 non-trivial lines) found **147 duplicated blocks**
across `src/`. Representative clusters:

| Block | Files |
|---|---|
| envelope assembly | `jsrepl.ts:198`, `luarepl.ts:199`, `pyrepl.ts:235` (+12 more offsets) |
| learning/narrative section | `jsrepl.ts:330`, `luarepl.ts:375`, `pyrepl.ts:438` |
| backend preamble | `juliaRepl.ts:251`, `sbclRepl.ts:250`, `shellrepl.ts:402` (+12) |
| header/import block | `jsrepl.ts:8`, `luarepl.ts:9` (+10) |
| language-switch block | `luarepl.ts:132`, `pyrepl.ts:145` (+2) |

`AGENTS.md` §11 already records this: *"the turn pipeline is currently COPY-PASTED across the
six (323 identical lines luarepl↔pyrepl)"*. The measured value (307 shared unique lines) is
consistent.

**Cost.** Every envelope/learning/i18n change must be applied six times; a missed backend is a
silent behavioural divergence. This is the single highest-value hygiene fix in the repository.

**Recommended shape.** Extract one `src/tools/turn-pipeline.ts` exporting a
`buildTurnPipeline(config)` factory, parameterised by `{ language, backend, turnHandler, locale }`;
the six backends become thin adapters. The existing `src/repl/backend.ts` `InterpreterBackend`
seam is the natural host for the parameterised half.

**Risk.** High blast radius: the turn pipeline is the product's core and is covered by the
3,928-test battery. This is a multi-lot refactor, not a single-batch edit.

### 6.2 F-12 — `src/shell/bridge.d.mts` duplicates the `bridge.mjs` contract (Recommendation, 90 %)

`src/shell/bridge.d.mts` declares 43 ambient symbols that must stay in sync with
`src/shell/bridge.mjs` (`SAFE_ENV_KEYS`, `buildSanitizedEnv`, `classifyShellRisk`,
`shellStateCommit`, `ShellSession`, …). Two hand-maintained copies of one contract will drift.
Options: generate the `.d.mts` from the `.mjs`, or co-locate the declarations in the `.mjs` and
delete the ambient file.

### 6.3 Cross-language helper parity (informational)

The same helper packs are implemented four times by design — Python (`src/python/helpers/`, 36 packs),
JavaScript (`src/js/helpers/`, 44 packs), Lua (`src/lua/helpers/`, 18 packs), shell
(`src/shell/helpers/`, 10 packs). This is the polyglot product contract (helper parity is enforced
by `tests/unit/repl/helper-parity.test.ts` and `tests/unit/python/helpers_canonical_parity.test.py`),
**not** accidental duplication — no action, but every helper change costs 4 implementations.

---

## 7. Operation, security and dependency hygiene

### 7.1 F-08 — Runtime artifacts inside the source tree (Cosmetic, 100 %)

| Artifact | Location | Size | Origin |
|---|---|---:|---|
| `src/.agent/learning/config.json` | `src/.agent/learning/` | 871 B | runtime learner state, dated 2026-09-26 |
| `src/.agent/learning/key` | " | 64 B | HMAC key |
| `src/.agent/learning/learning.sqlite` | " | 100 KB | pair index / telemetry |
| `src/.agent/learning/skills/` | " | dir | learned skills |
| `__pycache__/` + 137 `*.pyc` | `src/python/**/` | — | Python bytecode |

`src/.agent/learning/` was created because `src/tools/builtin-toggle.ts:772` resolves
`${ctx?.cwd ?? process.cwd()}/.agent/learning` — when the process cwd was `src/`, the learner
store landed **inside the source tree**. It contains a **secret key** and a SQLite database.

Both classes are covered by `.gitignore` (`.*/` and `__pycache__/`), so they never reach version
control — but they pollute every `find src`, every source-tree scan (137 of the 468 "files" in
`src/` are bytecode), and the learner store now sits next to source instead of at the project root.

**Recommended:** delete `src/.agent/` and `src/python/**/__pycache__/`; add `src/.agent/` to
`.gitignore` explicitly (it currently only matches via `.*/`); and make the learner store path
absolute relative to the *project root* rather than `process.cwd()`.

### 7.2 F-10 — Stale optional dependency (Recommendation, 95 %)

```json
"optionalDependencies": { "typesafe-sdk": ">=0.6.0,<0.7" }
```

The only requirement that referenced it — **RF-typesafeai-score-rubric** — was *removed on
2026-11-07* (explicit user instruction: remove the Tool mode and the JEV/TypeSafeAI scoring path).
`tests/REQUIREMENTS.md:947` records the removal and the pinning is now a historical footnote only.
The `helpers.jev` pack still exists in the Python catalog but fails at runtime
(`jev.JevUnavailable — dependency unavailable`).

**Recommended:** drop `typesafe-sdk` from `optionalDependencies` and retire the `jev` pack
(or keep the pack and mark it explicitly optional with a documented install path).

### 7.3 F-09 — `docs/` is gitignored; this report is untracked (Important, 100 %)

`.gitignore:7` contains `docs/*`, with only four explicit exceptions
(`!docs/CONTINUATION.md`, `!docs/TIMEOUT_PLAN.md`, `!docs/DEBUG_REPORT_2026-11-11.md`,
`!docs/FIX_PLAN_2026-11-11.md`).

```
$ git check-ignore -v docs/CODEBASE_SANITIZE_REPORT_2026-11-11.md
.gitignore:7:docs/*   docs/CODEBASE_SANITIZE_REPORT_2026-11-11.md
```

**Consequence:** `docs/CODEBASE_SANITIZE_REPORT_2026-11-11.md` — this file — is **not tracked by
git and will not appear in `jj status`**. The same is true of the 284 other files in `docs/`
(54,073 lines), which include the `CODE_REVIEW_2026-11-11-C.md` review, the fix plans and the
diagnostic briefs.

**Owner decision required:** either add an exception line for this report (and any other document
that must be durable), or accept that `docs/` is a scratch area. A codebase audit that cannot be
reviewed by a second pair of eyes has limited value.

### 7.4 Secret exposure — inventory, values withheld

`src/.agent/learning/key` (64 B) holds what appears to be a learner HMAC key inside the source
tree. Per the skill's security rule, the value is **not** reproduced here. It is gitignored, so
the exposure risk is local-only, but §7.1 addresses the location. No hardcoded credential was
found in any tracked source file.

### 7.5 Markers — false positive

The sweep found 4 `TODO` tokens, all in `src/tools/builtin-toggle.ts:328,329,339,503`. Inspection
shows they are **intentional**: the `/polyrepl` menu is deliberately rendered in a TODO-aesthetic
style, and `RNF-818` *requires* the `[ ]` checkbox glyphs. These are **not** debt and must not be
removed. Recorded here so a future sweep does not "fix" them.

### 7.6 Unused dependencies — false positives

`@types/node`, `@vitest/coverage-v8` and `typescript` show no textual import in `src/`; they are
consumed implicitly by the compiler and the test runner. **No action.**

---

## 8. Named tautologies and redundant aliases

| Location | Observation | Assessment |
|---|---|---|
| `src/repl/backend-shell.ts:59` | `shellSingleQuote` — a shell-quoting helper while `src/shell/bridge.mjs` owns the real quoting | Likely a duplicate implementation of a bridge concern; verify before removing |
| `src/clm/provider.ts:36` | `CLM_TOOL_NAMES` duplicates the tool-name list in `src/repl/provider.ts` and `src/tools/polyrepl-panel.ts` | Triplicated source of truth for the same name list |
| `src/repl/toolchain-bootstrap.ts:118-119` | `JULIA_VERSION`, `SBCL_VERSION` pinned here while `src/cli/provision-binaries.ts:54` prints its own version banner | Two version authorities for the same toolchain |
| `src/repl/state-file.ts:26` | `SHARED_STATE_FILE` vs `src/shell/bridge.mjs:273` `SHARED_STATE_FILENAME` | Same constant, two languages, two names |
| `src/i18n/index.ts:23` | `LIST_LOCALES` vs `listLocales()` in `src/i18n/index.ts` | Two spellings of one concept in one file |
| `src/tools/polyrepl.ts:118` | `SHELL_ACTIVE_KEY` vs the language-switch key set | Duplicated key namespace |
| `src/repl/agent-state.ts:8` | `AGENT_STATE_BACKENDS` | No consumer (see §5.2 family) |

---

## 9. Blind spots — what this scan could not see

These are the places where dead code can hide unnoticed. Each one is a genuine limitation of
the method, not a finding.

1. **Computed dynamic imports.** `src/tools/backend-loader.ts:50-71` holds a string map
   (`{ lua: { module: "./luarepl.js", exportName: "luareplTool" }, … }`) and loads each backend
   with `await import(...)`. A static scanner sees six "unused" `*ReplTool` exports; in fact all
   six are live entry points. The scanner resolved this case correctly *only* because the
   specifiers are literals — a computed specifier would have produced a false positive.
2. **Subprocess entry points.** `src/mcp/broker.ts`, `src/mcp/cli.ts`, `src/cli/provision-binaries.ts`
   (§4.2) are spawned by path.
3. **Python module dispatch.** `python -m learning.recommend` and `framework.py` auto-registration
   (§5.5).
4. **Lua pack dispatch by name.** `src/lua/helpers.lua` loads 18 packs by name
   (`framework → sh → fs → json → text → web → state → time → path → vcs → proc → crypto →
   random → math → rlm_pack → sys → bench → assertion`).
5. **Shell bridges** invoked by path from `src/repl/backend-shell.ts` and `scripts/postinstall.mjs`.
6. **Reflection / string-keyed access** in the CLM and MCP layers.
7. **`.agent/` working notes** were excluded; several of them reference modules under
   investigation, but they are not authoritative.

---

## 10. Proposed remediation plan (not applied)

Ordered by value / risk. Every batch must keep the suite green and must be a separate,
revertible change (`AGENTS.md` §5, Restriction 15).

| Lot | Scope | Risk | Estimated effect |
|---|---|---|---|
| **L1** | Delete the 13 unused `src/` imports (F-04) | Very low | −13 lines, zero behavior change |
| **L2** | Drop `export` from the 36 over-exported symbols (F-03) | Very low | narrows 36 public surfaces |
| **L3** | Delete the 7 dead symbols (F-02) — **after** investigating `NARRATIVE_RENDER_RESERVE_MS` | Low | −≈30 lines |
| **L4** | Delete `src/.agent/` + `src/python/**/__pycache__/`; add `src/.agent/` to `.gitignore`; anchor the learner store to the project root (F-08) | Low | 141 noise files gone; secret key leaves `src/` |
| **L5** | Remove `typesafe-sdk`; retire the `jev` pack (F-10) | Low | −1 dependency |
| **L6** | Verify and delete the 4 Lua helpers (F-05) + the 27 Python definitions (F-06) | Medium | ≈31 definitions |
| **L7** | Add the `DORMANT` marker + a `docs/` ledger for the 19 test-only modules (F-01) | Very low | makes dormancy explicit and machine-checkable |
| **L8** | Decide the fate of the WASM delegation surface (`src/wasm/ops.ts`, `src/wasm/sync-ops.ts`) — wire it or retire it (F-02) | Medium | resolves the RF-WASM-06 contradiction |
| **L9** | Extract the shared turn pipeline from the six backend tools (F-07) | **High** | removes ≈1,200 duplicated lines; multi-lot |
| **L10** | Resolve the source of truth for the duplicated constants (§8) | Medium | 6 duplication sites |
| **L11** | Decide the `docs/` versioning policy; add an exception for this report (F-09) | Very low | makes audits reviewable |
| **L12** | Generate or co-locate `src/shell/bridge.d.mts` (F-12) | Low | removes a 43-symbol sync obligation |

**Not recommended without a dedicated cycle:** L9 (turn-pipeline extraction). It touches the
core of every backend and should not ride along with a hygiene sweep.

---

## 11. Verification checklist for any future application

- [ ] `bun run vitest run` — 100 % green, 0 `.skip` / `.todo`
- [ ] `bunx tsc --noEmit` — 0 errors, 0 warnings
- [ ] `bun run build` — 0 warnings
- [ ] `bun run audit:requirements --check` — no new RF/RNF drift
- [ ] Sensitivity sanity check: inject a regression in each touched path and confirm an existing test fails
- [ ] `AGENT_STATE.tests_modified` populated for every existing test touched (exception `(c)` for import-only edits)
- [ ] Changes described with `jj describe` (Conventional Commits); **no `git` commands**
- [ ] `vector-memory` + `codebase-state-manager` transition + `.agent/events.log` append

---

## 12. Appendix — raw scan output

Scripts used (temporary, outside the repository): `/tmp/hygiene-ts.mjs`, `/tmp/verify.mjs`,
`/tmp/h2.mjs`, `/tmp/h3.py`, `/tmp/h4.py`, `/tmp/h5.mjs`, `/tmp/h6.mjs`, `/tmp/h7.mjs`.
Machine-readable dumps: `/tmp/hygiene-ts.json` (module graph), `/tmp/h3.out`, `/tmp/h4.out`,
`/tmp/h5.out`, `/tmp/h6.out`.

Key raw counters:

| Metric | Value |
|---|---:|
| `src/` modules analyzed (TS/JS) | 205 |
| Modules with zero importer | 49 (46 of them runtime-loaded or generated) |
| Modules unreachable from `src/index.ts` | 72 |
| Modules with **no production importer** | **19** |
| Exported symbols never imported | 385 (of which 115 runtime, 270 type-only) |
| Runtime symbols never imported | 115 |
| … of which **truly dead** (declaration-only) | **7** |
| … of which **over-exported** (internal-only) | **36** |
| … resolved as dynamic-import consumers | 72 |
| Unused imports (`src/` + `tests/`) | 13 + 18 = **31** |
| Duplicate 15-line blocks in `src/` | **147** |
| Python defs with zero external refs | 27 |
| Lua functions with zero external refs | 4 (verified dead) |
| `TODO`/`FIXME`/`HACK` markers in `src/` | 4 (all intentional) |
| Unused `package.json` dependencies | 1 genuine (`typesafe-sdk`) |
| Unresolved relative imports | 2 (both in tests, both intentional build-artifact references) |

> The two "unresolved" imports are `tests/unit/polyrepl-esm-compat.test.ts:80`
> (`./dist/tools/polyrepl.js` — a deliberate *built-artifact* check) and
> `tests/unit/polyrepl-lazy-backend.test.ts:139` (a literal `"..."` placeholder inside a
> template). Neither is a broken import.
