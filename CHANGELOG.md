# Changelog

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [SemVer 2.0.0](https://semver.org/).

## [0.4.1] — 2026-08-27

### Fixed
- **TUI whole-frame collapse (RF-59)**: ctrl+o left the luarepl result frame tall
  (per-section truncation kept all six envelope sections). `buildCollapsedPreview` now
  emits a compact few-line summary (env, state keys, INPUT/OUTPUT line counts, DUMP
  status, expand hint) so the entire frame collapses like every other pi tool. Expanded
  view and [INPUT] Lua syntax highlighting are unchanged; the full envelope still ships
  to the model context.

## [0.3.0] — 2026-08-26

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

## [0.2.0] — 2026-08-26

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

## [0.1.0] — 2026-08-26

- Initial version declared in the manifest (greenfield; no extension code yet).


## [0.5.0] — 2026-08-28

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

## 0.5.0 — Jupyter Python REPL core (M3b)

- feat(env): envelope [ENV] now branches on Lua/Python kernel — Lua turns carry { lua, rep, luarepl }; Python/Jupyter turns carry { lang:"python", py, ipykernel, jc, zmq, rep, luarepl }.
- feat(repl): kill() awaits child 'exit' (3s timeout) with killGroup fallback; ensureAlive() awaits terminating before respawn; process.on('exit') + SIGINT handlers SIGKILL every tracked group pid — no more orphan Python children after a session ends.
- feat(jw): BootInfo widened with optional cmd? field (jupyter-wire.ts).
- fix(env): EnvelopeInput.env widened to a Lua-or-Python union; buildEnvelope falls back to env.py when env.lua is absent.
- docs: README + CHANGELOG updated for 0.5.0 (this release).
- chore: tests/integration/pyrepl.test.ts — 8/10 green on real ipykernel 7.3.0 (RF-80/84/82-state/85-runtime/RNF-25/RF-92). Known slow-path issues tracked for follow-ups: RF-82 cold-boot timeout, RF-85 syntax iopub quirk, RF-86 respawn race.
