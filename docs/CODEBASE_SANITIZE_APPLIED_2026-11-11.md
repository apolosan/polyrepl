# Codebase Sanitization — Applied Ledger

**Date:** 2026-11-11 · **Base:** `646a64a3` (0.29.0) · **Source plan:** `docs/CODEBASE_SANITIZE_REPORT_2026-11-11.md`
**Rule:** zero observable behavior change; one jj revision per lot; compiler (`tsc --noUnusedLocals`) is the authority for "unused", not the report's text scanner.

## 1. Applied lots

| Lot | jj revision (first line) | Scope | Validation |
|---|---|---|---|
| L1 | `refactor(hygiene): remove unused imports and locals in src` | 14 files: 11 report imports + 13 compiler-found dead locals/functions (`forceExcludesPiClm`, `isForceExcluded`, `exhaustedMessage`, `DEFAULT_CONNECT_TIMEOUT_MS` (duplicate of `transport.ts:119` default), `realSetTimeout`/`realClearTimeout`, `EMPTY_INDEX`, `RawEntry`, `readBodiesEnabledFlag`, `readCurrentSignal`, …). Whole-module import removals checked for top-level side effects (none). | 92 files / 916 tests green |
| L1b | `test(hygiene): drop unused imports and dead top-level helpers in tests` | 22 test files, imports and never-called top-level helpers only | 22 files green |
| L2 | `refactor(hygiene): narrow export surface of internal-only symbols` | `export` dropped from **62** symbols (report says 36; its own table lists 62) | tsc (covers `tests/`) + build |
| L3 | `refactor(hygiene): delete declared-but-never-referenced symbols` | `resetTurnForTests`, `stripNoiseViaCore`, `buildEnvelopeViaCore`, `chunkByTokensViaCore`, `truncateHeadViaCore`, `isSyncCoreEnabled` | 13 files / 133 tests green |
| L6 | `refactor(hygiene): delete unreferenced Lua and Python definitions` | Lua `crypto.lua`: `srl`, `ror`, `ror32`, `hex2bin`. Python: `cluster_fingerprint`, `kkeras.degraded_reason`, `kkeras.reset_cache_for_tests`, `status.refresh_card`, `pyrepl_state.dump_state_with_scope` + orphaned `import hashlib` | 9 files / 93 tests green; `luac -p`; `ast.parse` |
| L5 | `chore(deps): drop stale typesafe-sdk pin` | `package.json`, `bun.lock`, `scripts/test-python.sh` | `bun install --frozen-lockfile` |
| L7 | `docs(hygiene): mark the 19 test-only modules as DORMANT` | line-2 marker `// DORMANT: …` in the 19 F-01 modules (`grep -rl '^// DORMANT:' src`) | 21 files / 195 tests green |
| L4 | `chore(test): keep Python bytecode out of src during test:py` | `PYTHONDONTWRITEBYTECODE=1` in `test-python.sh`; working tree: 137 `.pyc` removed, stray `src/.agent/` learner store (HMAC key + SQLite, 2026-09-26) moved out of the tree (untracked, gitignored) | `ci-test-py-script` green |
| L5b | `refactor(hygiene): drop orphaned JEV credential block and test` | `tests/unit/python/advisor_prompt_recommendations.test.py` deleted: it imported `helpers.jev`, `helpers.credentials_store` and `tests/fixtures/typesafe-mock.py`, all deleted by `ed627718` (JEV/TypeSafeAI removal, owner instruction 2026-11-07) — `test:py` was red at base `646a64a3`. Restriction 15 exception (a), logged in `AGENT_STATE.tests_modified_hygiene_2026_11_11`. Inert `try: from helpers import credentials_store` block removed from `preamble.py` (`helpers` is imported earlier; the ImportError was always swallowed). | `preamble.test.py` + `test:py` 71/71 |
| L11 | `docs(hygiene): track the sanitize report and this ledger` | `.gitignore` exceptions for both documents | — |

## 2. Report corrections (verified against the code)

| Report claim | Finding |
|---|---|
| F-04: `builtin-toggle.ts` imports `getBuiltinGuard`/`setBuiltinGuard`/`BuiltinGuardFn` unused | False positive — it is a **re-export** (`export { … } from "../repl/builtin-guard.js"`), the module's facade. |
| F-02/§5.1: the whole `src/wasm/ops.ts` + `sync-ops.ts` surface is production-unreachable | Only `ops.ts` is. `sync-ops.ts` is live: `repl/context.ts` and `repl/narrative-fallback.ts` import it. |
| F-03: 36 symbols | 62 symbols. |
| F-06: 27 Python defs with zero external references | 22 of 27 are used inside their own module (the sweep excluded same-file use). 5 were truly dead. |
| F-04 (tests): 18 | 41 compiler diagnostics; see §3 for the ones left on purpose. |
| §7.1: `builtin-toggle.ts:772` created `src/.agent/learning` | That line only *reports* the store path; the store came from a learner run with cwd=`src/`. |
| F-11: add a comment to each spawned entry point | Already present: `broker.ts`, `cli.ts`, `provision-binaries.ts` headers state how they are spawned. No edit. |

## 3. Deliberately not applied

| Item | Reason |
|---|---|
| `NARRATIVE_RENDER_RESERVE_MS` (`learner-pipeline.ts`) | Dead, but may be an unapplied render budget. Wiring it changes behavior; deleting it erases the evidence. Owner decision. |
| Unused locals inside test bodies (`mock`, `seenAborted`, `msg`, `originalCwd`, `lower`, `r`, `action`, `name`, `path` in `settings.test.ts`, `triggerConsolidationIfLearning`) | Removing them edits setup/body code, not imports (Restriction 15). |
| `jev` pack entry (`helpers/framework.py`) | Its module is gone, but the entry yields an observable degraded stub (`helpers.jev.*` raises a clear error; `repl/capabilities.ts` lists it). Removing it changes the REPL surface. Owner decision. |
| Anchor the learner store to the project root | Behavior change, out of hygiene scope. |
| L8 WASM delegation fate · L9 turn-pipeline extraction · L10 duplicated constants · L12 `bridge.d.mts` generation | Architecture/behavior decisions or high blast radius; report recommends a dedicated cycle. |

## 4. Residual debt found during application

| Item | Evidence |
|---|---|
| A vitest test spawns Python with an env that drops `PYTHONDONTWRITEBYTECODE` | 6 `src/python/libhub/__pycache__/*.pyc` reappeared at 23:37:09, inside the full vitest run window; `test:py` no longer writes any. |
| `advisor.prompt_recommendations` / `POLYREPL_JEV_PLANNER` gate (`advisor.py`, `repl/capabilities.ts`) | `helpers.jev_planner` is gone; the path always degrades to `[]`. Already recorded as residual debt in `tests/REQUIREMENTS.md`. |
| `bun.lock` workspace name is `luarepl` | Pre-rename leftover; lockfile edits left to the owner. |
| `tests/unit/python/test_polyrepl_skills_removal.py` is not matched by the `*.test.py` runner glob | Never executed by `test:py` (6/6 pass when run directly). |

## 5. Final gates (revision after all lots)

| Gate | Result |
|---|---|
| `bunx tsc --noEmit` | 0 errors |
| `bun run build` | 0 warnings |
| `bun run audit:requirements --check` | OK, no new drift (defined=455 cited=375) |
| `bunx vitest run` (full) | 437 files / 3,939 tests passed, 0 skipped, exit 0 (1,091 s) |
| vitest re-run of the 42 files reading files changed after the full run | 42 / 359 passed |
| `bun run test:py` | 71 files passed, exit 0 |
| Version | 0.29.0 → 0.29.1 (PATCH: internal refactor, public entry `dist/index.js` unchanged) |
