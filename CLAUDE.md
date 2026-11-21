# AGENTS.md — Agent Directives for polyrepl

> **Version**: 1.8.0 — rev. 2026-11-10 (backend model reconciled to SIX SEPARATE LANGUAGES — Julia and Common Lisp/SBCL are distinct; `/polyrepl` inventory reconciled with `src/tools/builtin-toggle.ts`; test counts and suite SLO remeasured; RF/RNF traceability gate added in §5.7; WASM artifact identity gate). Previous revision 2026-09-25: FAZER MAIS COM MENOS policy adopted (Restriction 16 + §15); §5.6 adds TDD battery invariants 1.1 (brainstorming/maximum) and 1.3 (integral coverage); glossary gains FAZER MAIS COM MENOS / Comunicação Enxuta / Densidade informacional. Skill applied: gerador-diretrizes-agents-md v3.: Restriction 13 carve-out — runtime envelope + reflection prose locale-aware under `__polyrepl_ui_locale__` in `.agent/polyrepl-state.json`; authored project artifacts (code, comments, documentation, commit messages, logs, snapshots, READMEs) remain en-US. Restrictions #2/#4 INVIOLABLE — TDD battery strictly BEFORE any source code; test batteries must be EXHAUSTIVE (brainstormed maximum), BROAD, EXTENSIVE, COMPREHENSIVE, requirement-traceable; mediocre tests expressly rejected. Project at M+ (six backends, RLM, committed WASM core, 420 test files / 3,797 cases).
> **Project**: pi coding agent extension that defines the custom tool `polyrepl` (six separate languages: POSIX shell, Lua, Python, JavaScript, Julia, and Common Lisp (SBCL)) + the meta-command `/polyrepl` as the **exclusive action surface** for the agent. **SEAM STATUS (2026-11-21):** all six backends share ONE turn pipeline (`src/tools/turn-pipeline.ts`) and the `SessionPort` seam (`src/repl/session-port.ts`). Only shell, Lua, Python and JavaScript implement `InterpreterBackend` (`src/repl/backend.ts`); Julia (`src/repl/julia-session.ts`) and Common Lisp/SBCL (`src/repl/sbcl-session.ts`) still bypass it and reimplement spawn/nonce/kill — that gap stays open, do NOT describe `InterpreterBackend` as uniform until it lands. The JavaScript REPL is the default everywhere (RF-140); there is no platform-specific default.

---

## ⚠️ CRITICAL RESTRICTIONS — READ FIRST (binary, unconditional)

<!-- Source: user request (13 explicit prohibitions) + project state M+ | Why: maximum damage if violated; compliance requires front-loading -->

1. **EXCLUSIVE ACTION TOOL: `polyrepl`.** Every action on system (file read/write/edit, list, search, execute, build, test, lint, jj, etc.) MUST occur as Lua/TS script inside `polyrepl` tool. Standard pi tools (`read` `write` `edit` `bash` `grep` `find` `ls` `agent_browser`) are **FORBIDDEN** for project actions. Knowledge enters via MCP; action exits exclusively via polyrepl tools.

   **Subdomain inventory of `/polyrepl` meta-command (RF-99/RF-185 + RF-189):** command has TWELVE subdomains (authoritative inventory: `src/tools/builtin-toggle.ts:3-18`) — `builtin` `extension` (tool families), `locale [<id>]`, `caps [learn|json]`, `clm on|off`, `learning on|off`, `strict-follow [reflection|recommended_actions] on|off` (the closing notice of [REFLECTION]/[RECOMMENDED_ACTIONS] becomes MANDATORY: the agent must act on at least one item) `libraries install|status` and `binaries install|status` (RF-902/RF-903, RF-BIN-01..07: BOTH are SYNCHRONOUS — the user waits; `scripts/postinstall.mjs:4` additionally schedules a DETACHED, fail-open bootstrap at install time, so the two paths differ by design; the learner itself is ON by default since 0.26.0, RF-636 amended, applied on the very next invocation), bare `on|off|activate|deactivate` (no language prefix), plus the language subdomains `lua` `python` `js` `julia` `lisp` `shell` (auto-exclusive). `builtin`/`extension` toggle those tool families (RF-12, RF-110..112). The bare-tool subdomain (RF-189) explicitly activates or deactivates **polyrepl tool itself** in active tool set. When `/polyrepl off` is invoked, runtime records user intent and removes `polyrepl` from `getActiveTools()`agent is then expected to use builtins or extensions (re-activate via `/polyrepl builtin on`  `/polyrepl extension on`) or invoke `/polyrepl on` to restore polyrepl. **Lockout prevention invariant:** `src/index.ts`'s `before_agent_start` MUST guarantee post-deactivate active set is non-empty; if user's toggles (polyrepl off + builtins off + extensions off) would leave zero tools available, guard re-adds `polyrepl` and emits notice — but it does NOT mutate user-intent state, so next `/polyrepl on` is still required to mark tool as intentionally active again.
2. **TDD BEFORE CODE (INVIOLABLE).** It is EXPRESSLY FORBIDDEN to develop any source code without FIRST generating complete TDD test battery for functionality — tests first, solution code after, with proven RED, no exceptions and no partial batteries. See §5.
3. **DESIGN PATTERNS BEFORE IMPLEMENTING.** Forbidden to write source code without FIRST consulting `design-patterns` MCP and recording: pattern chosen, alternatives, justification. See §7.
4. **MEDIOCRE TESTS PROHIBITED (INVIOLABLE).** agent MUST REJECT mediocre, self-evident, simple, simplistic, obvious, stupid, or unnecessary tests (literal I-6 list, §5). Every test battery MUST be EXHAUSTIVE — brainstorm maximum possible number of tests covering solution — BROAD, EXTENSIVE, and COMPREHENSIVE, all directed at (i) requirements of user's request AND (ii) application's cross-cutting requirements across every applicable aspect: performance, security, low coupling, high cohesion, quality, robustness, boundaries, failure modes (brainstorm aspects too). Every test MUST: (a) be traceable to user RF/RNF (name `RF-NN`/`RNF-NN`); (b) fail when behavior is violated; (c) satisfy high cohesion × low coupling, security, performance, simplicity. See §5 and literal I-6 list.
5. **MEMORY FIRST.** Forbidden to write any code without FIRST consulting project memory and state (`vector-memory` + `codebase-state-manager`fallback `.agent/`). See §6.
6. **CLOSEOUT WITH RECORD.** Forbidden to end session without writing summary to `vector-memory` (memories) + `codebase-state-manager` (state, via `new_state_transition_tool`) + `.agent/events.log` append.
7. **STATE NEVER "INACTIVE" WITHOUT REPAIR.** Forbidden to deem `codebase-state-manager` inactive without FIRST running `fix_volume_path_tool` + `repair_consistency_tool` and recording result.
8. **100% TEST GATE.** Forbidden to end session without validating 100% of tests related to request, **without skip**. On new feature or relevant change: 100% of ALL tests, without skip.
9. **FLAWLESS TYPECHECK + BUILD.** Forbidden to end session without typecheck and build at **0 errors and 0 warnings**.
10. **SECRETS AND DESTRUCTION.** Never commit secrets/credentials. Never execute destructive/irreversible operations (`rm -rf` `git push --force` `reset --hard`bulk `os.remove`) without explicit user approval — including via `os.execute`/`io.popen` inside REPL.
11. **AUDITABLE TURN.** Every `polyrepl` turn MUST print model `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]` (§10). Action without verifiable output = non-conformity.
12. **VERSIONING SPLIT GIT/JJ.** AI agent operates versioning **EXCLUSIVELY via `jj`** (Jujutsu; colocated repo with git). Direct `git` commands are **FORBIDDEN for agent** — `git` is **USER's EXCLUSIVE** tool. Destructive `jj` operations require approval.
13. **OFFICIAL LANGUAGE: AMERICAN ENGLISH (NON-NEGOTIABLE).** Every artifact produced in this project — source code, comments, documentation, commit messages, error messages, logs, snapshots, READMEs, `[OUTPUT]` envelope messages — MUST be written in **American English (en-US)**. Applies to all new code, docs, tests, comments, and configuration written from this point forward (zero tolerance). **SOLE EXCEPTION — INTERNATIONALIZATION (i18n/l10n):** when internationalization/localization is explicitly mentioned by user or implemented in scope, artifacts that ARE i18n subject matter — translation catalogs, locale/message files (e.g. `.po` `.json` locale bundles), i18n test fixtures, and user-facing strings under that i18n scope — MAY and SHOULD be written in target language(s) (Portuguese, English, or any other locale in scope). exception is strictly scoped: source code, comments, documentation, commit messages, logs, envelope messages when no UI locale is configured (when `.agent/polyrepl-state.json`'s `__polyrepl_ui_locale__` is `en-US` or unset, `[OUTPUT]` envelope labels `[REFLECTION]` reasoning prose stay en-US; when non-en-US locale such as `pt-br` is configured, `[OUTPUT]` envelope labels — `[ENV]`/`[STATE]`/`[INPUT]`/`[OUTPUT]`/`[REFLECTION]`/`[REFLEXÃO]`/`[CONTEXT]`/`[HELPERS]`/`[DUMP]`/`[END]` — `[REFLECTION]` / `[REFLEXÃO]` reasoning prose, `[REFLECTION_NOTICE]` and synthetic subagent / dump / notice strings inside that scope are emitted in configured target language), and any artifact outside i18n subject matter remain en-US.

14. **AGENT_STATE CONTEXT-IN / CONTEXT-OUT (MANDATORY).** It is EXPRESSLY FORBIDDEN to send any instruction to `polyrepl` tool without FIRST obtaining necessary context from `AGENT_STATE`scan existing keys (by metadata — `type()`length, sliced previews, `helpers.state.keys()`) and select keys holding desired context before composing action. It is equally FORBIDDEN to end `polyrepl` instruction WITHOUT FIRST REGISTERING comprehensive context of actions performed in `AGENT_STATE` (mnemonic key per RF-207/208/209: intent, files touched, decisions, results, residual risks) so next turn/session can recover it. **The same rule applies to subagents and sub-LLM calls** (RLM orchestrator/workers): they MUST read their required context from `AGENT_STATE` before acting and MUST write back comprehensible context record before returning.

---

15. **EXISTING TESTS ARE IMMUTABLE — NEVER MODIFY PRIOR TESTS TO MAKE THEM PASS (INVIOLABLE).** It is EXPRESSLY FORBIDDEN to alter, edit, weaken, soften, delete, comment out, rename, skip, raise thresholds on, mock around, or otherwise modify ANY test that was already defined in test battery before current turn — INCLUDING tests authored in prior sessions, in prior turns of current session, or by humans. Tests are **regression contract**; weakening contract to make implementation "pass" is **regression camouflage** and is REJECTED. EXCLUSIVE exceptions — each MUST be justified in `AGENT_STATE` under `tests_modified` key with `exception_id` `evidence` `user_authorization`and agent's `[REFLECTION]` block MUST reference registration: (a) **Documented RF/RNF amendment** — test was written against RF/RNF user has explicitly amended (cite prior RF/RNF + user's amendment); (b) **Test is provably wrong** — assertion contradicts documented RF/RNF, contract, or business rule (cite contradiction); (c) **Test infrastructure-only fix** — purely non-behavioral change (typo, import, env var, mock setup) with NO change to what is asserted; (d) **Explicit in-turn user instruction** — user states, in current turn, precise test to modify and (e) **Previous-session tests definitively wrong or approach definitively fails user requirements** — applies to existing tests authored in previous session, prior turn, or by humans. agent MUST hold to **"definitivamente confirmado"** bar: at least ONE of following must hold, with verbatim citation: (i) user explicitly states in current turn that test OR its approach is wrong / fails to meet their requirements (cite user's statement verbatim); (ii) documented RF/RNF, contract, or business rule explicitly contradicts test OR its approach (cite contradicting document and clause); (iii) test OR its approach demonstrably fails clearly stated, currently-active user requirement (cite requirement verbatim and demonstrate failure). Subjective opinion ("looks wrong", "feels inefficient"), stylistic preferences not anchored to documented requirement, convenience, frustration, schedule pressure, and "what-if" scenarios are NEVER acceptable bases for (e). change MUST be logged in `AGENT_STATE.tests_modified` with `exception_id: "e"`citable evidence, and diff summary. reason. In ALL other cases SOURCE CODE under test MUST be modified to satisfy existing tests — NEVER reverse. Subagents and sub-LLM calls (RLM orchestrator/workers) inherit this restriction: subagent MAY NOT modify existing test unless its parent has explicitly authorized change under (a)–(d) and included authorization in task brief. See §5.5 for elaboration and §13 (Before closing) for checklist gate.

---

16. **FAZER MAIS COM MENOS — TOKEN & OUTPUT DENSITY (CRITICAL, INVIOLABLE).** Every interaction — code, comment, documentation, commit message, log, snapshot, README, `[OUTPUT]` envelope, `[REFLECTION]` prose, response to user — MUST minimize tokens while preserving 100% of meaning. agent MUST refuse to emit verbose, repetitive, redundant, or padded content. Prefer shortest form that retains clarity. This restriction is binary, unconditional, and overrides any prior convention. Full specification: §15. See Appendix E (PR checklist) for corresponding gate.

## 3. Mandatory Execution Cycle

<!-- Source: project state M+ (was M0) | Why: procedural invariant -->

| Phase | Objective | Required (specialized polyrepl / polyrepl) |
|-------|-----------|---------------------------------------|
| **1. Context acquisition** | Recover memory, state, artifacts, tools | Full MCP discovery (§6.1); `vector-memory` search; `codebase-state-manager` `get_current_state_info_tool`; restore of `AGENT_STATE` in the REPL; fallback `.agent/state.json` + `events.log` |
| **2. Reflection** | Understand the problem and plan | 5W2H (§4); `design-patterns` MCP consultation (Restriction 3); risks; **write tests first** (§5) |
| **3. Action** | Minimum sufficient change | Implement **via `polyrepl`** only what is needed for tests to pass |
| **4. Result** | Collect evidence | Tests/lint/typecheck/build **executed via Lua/TS scripts in the REPL**; diff; metrics |
| **5. Analysis** | Result vs. objective | Deviations, confidence, remaining risks; sensitivity sanity check on tests (§5) |
| **6. Correction** | Adjust deviations | Fix with tests green; rollback or escalate |
| **7. Context storage** | Persist continuity | `vector-memory` store (cycle summary) + `codebase-state-manager` `new_state_transition_tool` + `AGENT_STATE` dump + append `events.log` |

 cycle may repeat phases 3–6 until compliance, but **never skips phase 1 or phase 7**.

---

## 4. 5W2H of the Project (Specialized)

<!-- Source: actual M+ state | Why: minimum framework filled with real answers -->

| Dimension | Answers for this project |
|-----------|--------------------------|
| **WHAT** | pi extension defining ONE consolidated tool (`polyrepl`, RF-99) with SIX language backends behind the `InterpreterBackend` seam (`src/repl/backend.ts`): POSIX shell (`src/shell/bridge.mjs`), Lua (pure `-i` interpreter, RF-78), Python (`src/python/bridge.py` → live `ipykernel`, M3b), JavaScript (`src/js/bridge.mjs` on Node.js ≥18), Julia (`src/julia/bridge.jl`), Common Lisp/SBCL (`src/sbcl/bridge.lisp`) + ONE meta-command (`/polyrepl`) as the exclusive action surface. Shared envelope `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[REFLECTION]/[CONTEXT]/[HELPERS]/[DUMP]/[END]`. RLM (sub-LLM, chunking, JIT, memory) subsystem in `src/rlm/`. |
| **WHO** | Maintainer/stakeholder: einar (user). Consumer: any pi agent on this project. Validator: vitest (unit + integration) + tsc + build + smoke `pi -e .`. |
| **WHEN** | Milestones: **M0** bootstrap (tool registered + smoke green) DONE; **M1** MVP (REPL + persistence + envelope) DONE; **M2** RLM DONE; **M3b** Python REPL via Jupyter DONE; **M3c** helpers framework DONE; **current** `/polyrepl` meta-command + polyrepl tool + default=JavaScript everywhere (RF-140) + project rename. |
| **WHERE** | Local, Linux, cwd `/home/einar/Documentos/polyrepl` (pre-rename). Lua runtime: pure interpreter in interactive mode (`<lua> -i`), resolved automatically in order lua5.5→lua5.4→…→lua (current host: lua5.5 / Lua 5.5.1); override via env `LUAREPL_LUA`. Python runtime: `PYREPL_PYTHON` override → `uv`-managed pinned (3.14/3.13/3.12/3.11) → system `python3`; hermetic CI via `PYREPL_UV_NO_DOWNLOAD=1`. Default framework/runtime: **Bun** (`bun`, `bunx`, `bun run`; bun 1.3.0+ on the host, CI pins 1.1.42 — `.github/workflows/ci.yml:24`; `node` remains the PRODUCT runtime for the JS/shell bridges and is invoked by the existing `scripts/*.mjs` hooks). Extension stack: TypeScript ≥5.4, vitest ≥2, typebox. No data-jurisdiction restriction (local project). |
| **WHY** | Granular tools waste context (each read/grep dumps raw bytes into the window — "context rot"). RLM (arXiv:2512.24601) treats context as an external variable and scales inputs ~100× larger than the window. Out-of-core analogy: REPL = small fast memory managing large data on variables. Polyglot = the LLM needs both Lua (concise) and Python (rich stdlib / scientific / ML). Lua: minimal footprint, embeddable. Python: full ecosystem via Jupyter. |
| **HOW** | TS extension as pi package (`package.json` field `pi`, `peerDependencies` `@earendil-works/*`), executed via Bun; the `polyrepl` tool spawns two persistent interpreters (Lua `-i`, Python via `bridge.py` → ipykernel), stdin/stdout pipe, own sentinel-nonce protocol, one physical line per turn; state via `AGENT_STATE` + serialized snapshot (Memento); 50KB/2000-line truncation; strict TDD (§5); layered memory (§6); split versioning git/jj (Restriction 12); patterns consulted in the MCP (§7). |
| **HOW MUCH** | Team: 1 human + agents. Infra: ~zero (local). Test SLOs (RNF): unit <10 ms, integration <100 ms, e2e <500 ms, full suite ≤25 min (measured 1453 s on the 2026-10-25 run — the old <20 min target is BREACHED and recorded, never restated as met). Coverage per critical path: `src/tools/**` ≥90%, others ≥70%. Tests: 420 files / 3,797 cases (330 unit, 84 integration, 2 e2e, 1 scenario, 3 root; 0 `.skip`/`.todo`; remeasured 2026-11-11 for v0.28.0, full suite 953 s). |

Mandatory deepening questions for each new feature (per §4): domain REPL rules/invariants? critical paths (persistence, subprocess execution, truncation)? verifiable acceptance criteria? who approves?

---

## 5. TDD and Validation

<!-- Source: project state M+ + skill pi-extension-developer-tdd | Why: non-negotiable quality policy -->

Central rule: **tests before code**. Flow: **RED → GREEN → REFACTOR → REPEAT**.

**Exhaustiveness mandate (Restrictions 2/4):** before writing any battery, run explicit brainstorming pass (use `sequential-thinking` MCP when non-trivial) over two axes — (1) SCENARIOS: happy paths, boundaries, exceptions, concurrency, state transitions, external failures, security abuse cases, performance envelopes, regression sentinels; (2) REQUIREMENTS: every RF/RNF of user's request PLUS application's cross-cutting requirements (performance, security, low coupling, high cohesion, quality). Maximize number of distinct requirement-traceable tests — quantity is goal ONLY while every test stays non-trivial (I-6) and regression-sensitive. battery that is small because brainstorming was skipped is as rejected as battery of stupid tests.

### Required test quality (I-5)

 battery MUST be: **advanced** (transition states, exceptions, concurrency, boundaries, external failures, domain logic); **dynamic** (generated data, parameterization, example tables, combination sweeps); **flexible** (behavior/contracts/invariants, not implementation); **requirement-oriented** (traceable to RF/RNF/use case/contract/business rule/acceptance criterion).

### Prohibited/rejected tests (I-6 — literal, invariant)

Considered **obvious, self-evident, or stupid** and must be discarded, rewritten, or flagged for review:

1. Checks that test language itself, standard library, or framework (e.g., `expect(true).toBe(true)` `expect(1 + 1).toBe(2)`).
2. Tests that merely repeat implementation line by line without validating behavior.
3. Unit tests with constant data and single scenario that do not explore variations or boundary conditions.
4. Unit tests that do not verify side effects, state transitions, or domain invariants.
5. API/E2E tests that only access page or endpoint without validating response, persistence, or business flow.
6. Tests that mask failures with excessive mocks, creating parallel reality.
7. Tests whose name does not explain expected behavior, or that accumulate multiple unrelated assertions.
8. "Coverage tests" written only to increase percentage without semantic value.

### Mandatory test-acceptance decision tree

1. Fails on RED? No → REJECT. 2. Traceable to RF/RNF? No → REJECT. 3. Detects regression (fails under bug)? No → REJECT. 4. Exercises non-trivial behavior? No → REJECT. 5. Name documents behavior in domain language? No → rename. Yes to all → ACCEPT.

**Mandatory sanity check per battery**: temporarily inject bug in implementation and verify that ≥1 test fails. battery that does not fail under deliberate bug is **rejected as permissive** — redo.

**Mocks**: forbidden to mock layer under test. Prefer real integration on critical path (e.g., real spawn of Lua interpreter or real `ipykernel` via `bridge.py` in integration tests).

### Negative/positive example (project standard)

```ts
// ❌ REJECTED — I-6 #1/#2: tests the framework, not the domain; no RF.
test("tool exists", () => { expect(polyreplTool).toBeDefined(); });

// ❌ REJECTED — I-6 #3/#6: single scenario, mocks the very layer under test.
test("executes lua", async () => {
  const fake = { run: () => "ok" };
  expect(fake.run("=1")).toBe("ok"); // never touches real interpreter
});

// ✅ ACCEPTED — traceable, non-trivial, regression-sensitive.
test("RF-03: variable assigned in one turn is readable next turn after restore", async () => {
  await repl.execute("AGENT_STATE.total = 41"); await repl.persistSnapshot();
  const repl2 = await ReplSession.fresh();   // new <lua> -i process
  expect(await repl2.execute("return AGENT_STATE.total")).toMatch(/41/);
});
```

### Pyramid and commands (I-7 + P-2)

- **Unit** (pure rules: state serialization, truncation, output parsing, command parsers) → **Integration** (real spawn of Lua interpreter OR real `ipykernel` via bridge, persistence on disk) → **Contract** (tool typebox schema, output envelope) → **E2E** (`createAgentSession` from pi SDK) → **Security/Performance/Regression** by risk.
- Commands (P-2, all via **Bun**): test `bun run vitest run`file-scoped `bunx vitest run tests/unit/<file>.test.ts`typecheck `bunx tsc --noEmit`typecheck `bun run lint` (= `tsc --noEmit`; the repo has no separate linter)build `bun run build`smoke `bunx pi -e ./dist/index.js --print "smoke"`.
- **Speed invariants (RNF)**: unit <10 ms, integration <100 ms, full suite ≤25 min (§4 HOW MUCH is the single source of truth).
- **Minimum validation before concluding** (I-5 + Restrictions 8/9): relevant tests executed; 100% green without skip (related; ALL on feature/relevant change); typecheck+build 0 errors/0 warnings; failures explained or fixed; regression sensitivity demonstrated; residual risks recorded.

---

### 5.5 Test Immutability — Existing Tests Are the Regression Contract (INVIOLABLE)

Tests already present in battery are **IMMUTABLE** by default. agent MUST fix implementation to satisfy them — NOT relax contract. This subsection operationalizes Restriction 15.

**Three categories of test treatment**:

| Category | Definition | Default action |
|---|---|---|
| **Existing test** | Defined before the current turn (prior session, prior turn, or human-authored) | **DO NOT MODIFY** (see exceptions) |
| **New test** | Authored in the current turn to cover new behavior | Free to write under I-5 / I-6 |
| **Deleted test** | Removed in the current turn | **PROHIBITED** unless exception (a) / (b) / (d) applies |

**EXCLUSIVE exception gates** — each requires explicit justification in `AGENT_STATE.tests_modified`

| ID | Gate | Required evidence | Authorization |
|---|---|---|---|
| (a) | Documented RF/RNF amendment | Cite prior RF/RNF + user's amendment | User (explicit) |
| (b) | Test contradicts RF/RNF / contract | Cite contradicting RF/RNF | User (explicit) |
| (c) | Infrastructure-only fix | Diff shows ONLY non-behavioral changes | Logged to `AGENT_STATE` |
| (d) | Explicit in-turn instruction | User's exact statement in current turn | User (in-turn, explicit) || (e) | Previous-session test is definitively wrong OR its approach definitively fails user requirements | Cite user's statement OR contradicting RF/RNF OR failing requirement (verbatim) + failure demonstration | User (explicit) + rigorous evidence |

**Exception (e) — previous-session tests — "definitivamente confirmado" standard**:

Exception (e) is **specialized gate** that applies to tests authored in previous session, prior turn, or by humans. It does NOT loosen rule for tests agent is currently writing — those are governed by I-5 / I-6 from start. Exception (e) recognizes two distinct failure modes that, when **definitively confirmed**, justify modification of existing test:

1. **The test itself is definitively wrong** — verifiable evidence (RF/RNF, contract, behavior trace, or verbatim user statement) shows assertion does not reflect intended behavior.
2. **The approach used in test definitively fails to meet user's stated requirements** — assertion may even be defensible, but test's approach (state setup, mocking strategy, fixture arrangement, or coverage surface) does not satisfy what user has asked for.

**The "definitivamente confirmado" bar is HIGH**. agent MUST NOT use any of following as basis for triggering (e):
- Subjective opinion ("this looks wrong", "this is inefficient", "this could be cleaner").
- Stylistic preferences not anchored to documented requirement.
- Hypothetical failures or "what-if" scenarios.
-  agent's own intuition about what user "probably wanted".
- Convenience, frustration, or schedule pressure.

**Acceptable evidence for (e)** — at least ONE, with verbatim citation:
-  user's explicit statement in current turn, e.g. "this test is wrong", "this approach doesn't meet my requirements", or equivalent direct language (quote verbatim).
-  documented RF/RNF, contract, or business rule that explicitly contradicts test or its approach (cite document and clause verbatim).
-  demonstrable, reproducible failure against currently-active user requirement (RF/RNF, contract, or in-turn statement), with requirement cited verbatim and failure reproduced step by step.

**Logging**: every (e)-gated modification MUST be recorded in `AGENT_STATE.tests_modified` with `exception_id: "e"`exact citable evidence (verbatim quote + source), user authorization (if any), and diff summary. agent's `[REFLECTION]` MUST reference this registration.

**Subagent / sub-LLM inheritance**: exception (e) is **most easily abused** of all gates. Subagents and sub-LLM calls MUST NOT trigger (e) on parent's behalf without parent first independently verifying "definitivamente confirmado" bar against criteria above. Parents who delegate test modifications under (e) must explicitly cite evidence in task brief.

**Forbidden workarounds** (each is violation):

1. Softening assertion (`toBe` → `toContain`exact → fuzzy, strict → loose).
2. Skipping with `.skip` / `.todo` / `xit` / `xdescribe` / `it.skip` / `xcontext` / `fdescribe`.
3. Raising thresholds or relaxing tolerance to mask failures.
4. Removing test cases or scenarios from parameterized block.
5. Commenting out tests (`// FIXME` `/* legacy */` `# noqa`) with intent to make suite pass.
6. Renaming tests to hide regressions ("legacy", "old", "deprecated").
7. Adding `.only` / `fdescribe` to bypass rest of suite.
8. Deleting test file or its `describe` / `context` block.
9. Mocking layer under test to make stub pass.
10. Lowering test specificity in any other form.

**Default response when test fails**:

1. Run test in isolation; capture failure.
2. Read assertion; identify what behavior is violated.
3. **Inspect implementation, NOT test**, for root cause.
4. If implementation is wrong → fix implementation.
5. If (and only if) one of four exception gates (a)–(d) applies → modify test AND log to `AGENT_STATE.tests_modified` with all required fields.
6.  `[REFLECTION]` block MUST reference `tests_modified` registration whenever exception was used.

**Subagent / sub-LLM rule**: orchestrators and workers inherit Restriction 15. subagent MAY NOT modify existing test unless its parent has explicitly authorized change under (a)–(d) and included authorization in task brief.

**Sensitivity sanity check (mandatory)**: when suite passes, temporarily inject regression in implementation already covered by existing test and verify that at least one existing test fails. If no existing test fails, existing test was already weakened — treat it as violation of Restriction 15 and re-strengthen it before declaring turn complete.

### 5.6 Additional TDD Battery Invariants (1.1 / 1.3 — RF-TDD-1.1, RF-TDD-1.3)

> **🔴 Invariants** — appended in this version per skill `gerador-diretrizes-agents-md` v3. Together with §5.5 (invariance 1.2) they form the **TDD triple invariant**: brainstorming maximum, previous-session test protection, integral coverage.

**a) Maximum tests via brainstorming (1.1 — RF-TDD-1.1).** Before writing any source code (Restriction 2), RED battery MUST contain **maximum possible number of tests** traceable to requirement. agent MUST apply structured techniques: equivalence partitioning, boundary values, exception flow, error states, race conditions, domain invariants, security abuse cases, performance envelopes. battery MUST be EXHAUSTIVE, BROAD, EXTENSIVE, COMPREHENSIVE, and requirement-traceable. Mediocre tests (I-6 list — §5.2) are EXPRESSLY REJECTED.

**b) Integral coverage (1.3 — RF-TDD-1.3).** Every test MUST satisfy triple traceability: (i) user's request; (ii) all functional and non-functional requirements (RF/RNF in `tests/REQUIREMENTS.md`) defined for application; (iii) project's quality attributes — scalability, security, performance, high cohesion, low coupling, observability, and other applicable `-ilities` for domain. Tests that do not satisfy this triple coverage are rejected by gate (§5.5 sensitivity sanity check + §13 closing checklist). 1.2 protection (§5.5) ensures previous-session regression net is preserved while 1.3 expands surface battery must address.

<!-- Source: gerador-diretrizes-agents-md v3 §5.1.5 gate (invariantes 1.1 / 1.3) | Why: skill v3 mandates these invariants; current §5.5 covers only 1.2 -->

### 5.7 RF/RNF Traceability Gate (RF-TRACE-1 — measured 2026-11-10)

<!-- Source: project analysis 2026-11-10 (three read-only audits) | Why: the "every test names an RF in REQUIREMENTS.md" gate was unenforceable — drift was invisible -->

The catalogue `tests/REQUIREMENTS.md` and the test tree are audited mechanically by `bun run audit:requirements --check` (script `scripts/audit-requirements.mjs`, wired into `.github/workflows/ci.yml`). It rewrites `tests/requirements.snapshot.md` on every run and fails only on NEW drift:

| State (measured 2026-11-10) | Count |
|---|---|
| ids defined in the catalogue | 452 |
| distinct ids cited by tests | 372 |
| cited by a test, defined nowhere (phantoms) | 99 — baseline in `tests/requirements.allow-phantoms.txt` |
| defined with no citing test | 179 — baseline in `tests/requirements.allow-unreferenced.txt` |

Rules: both allowlists may only SHRINK; a new phantom fails CI; an allowlist entry that stops being cited must be pruned in the same change. Tests remain IMMUTABLE (Restriction 15) — the fix always lands in the catalogue (define the id, or record it as retired), never in a test assertion.

## 6. Context, Memory, State, and MCP

### 6.1 Mandatory MCP Discovery (I-8)

Before any action: list servers, status (`ready`/`needsAuth`/`error`), tools, and schemas; inspect schema before calling; never call by historical/transcript name; never claim capability without evidence in current session; discovery failure → abort or ask for guidance.

**Expected MCP catalog for this project** (P-5):

| Server | Purpose here | Mandatory use |
|---|---|---|
| `design-patterns` | Pattern consultation before implementing (Restriction 3) | Yes — every implementation |
| `vector-memory` | Semantic memory of decisions/summaries (Restrictions 5/6) | Yes — start and end of cycle |
| `codebase-state-manager` | Versioned codebase state (Restrictions 5/6/7); `VOLUME_PATH=/opt/luarepl_branches/` | Yes — start and end of cycle |
| `sequential-thinking` | Multi-round reasoning on complex problems | When complex |
| `taskmanager` | Task decomposition/tracking | Medium+ features |
| `ripgrep`, `grep`, `desktop-commander` | Search/file capabilities | **Not used for actions** — actions via `polyrepl` (Restriction 1) |

### 6.2 Project memory architecture (layers)

| Layer | Where it lives | Cost | When to read |
|---|---|---|---|
| **T0 Working** | model context window | very high (re-charged every turn) | minimum essential |
| **T1 REPL (context-as-variable)** | Lua variables / Python globals / `AGENT_STATE` | zero until `print()` | inspection by metadata: `type()`, `#t`, peek-style slices |
| **T2 Episodic** | `.agent/events.log` (append-only) + `~/.luarepl_history` + `.agent/snapshots/agent_state.{lua,py,json}` | zero until directed read | audit, replay, debugging |
| **T3 Semantic** | `vector-memory` MCP | per query | decisions, learnings, "how we did X" |
| **T4 Codebase state** | `codebase-state-manager` (sqlite, volume `/opt/luarepl_branches/`) | per query | continuity between sessions, transitions |

Rules: T0 is last resort, not first; large data is **never** promoted to T0 without slicing; `AGENT_STATE` stores only serializable pure data (functions/userdata do not serialize — reconstruct via rcfile/helpers).

### 6.3 Before Acting / After Acting (I-8)

- **Before**: load state T4 (`get_current_state_info_tool`), memories T3 (`search_memories`), artifacts and constraints; restore `AGENT_STATE`record relevant and discarded tools.
- **After**: record timestamp, objective, consulted context, MCP tools used/ignored + justification, decisions, tests/results, affected files, risks, next step — in T3 (store) + T4 (`new_state_transition_tool`) + T2 (append `events.log`).

### 6.4 Local Fallback (I-9)

If memory/state MCPs are unavailable **and** after running `fix_volume_path_tool` + `repair_consistency_tool` (Restriction 7): use `.agent/state.json` + `.agent/events.log` + `.agent/snapshots/` with minimum contracts. Fallback is **registered** degraded mode, never silent.

---

## 7. Design Patterns and Architecture

 problem→pattern table applies (Adapter/Facade/Gateway; Factory/Builder; Strategy/Template; Chain/Decorator; Observer/Event Sourcing; Memento/Unit of Work; Repository/Data Mapper; Retry/Timeout/Circuit Breaker/Bulkhead; Hexagonal/Clean; CQRS).

**Mandatory consultation (Restriction 3)**: before implementing any code, call `design-patterns_find_patterns` (or `search_patterns`) with problem description, obtain pattern details, and record in cycle: problem, pattern, discarded alternatives, complexity cost, test impact.

**Dominant patterns proposed for this extension** (P-6):

| Pattern | Where in polyrepl | Why |
|---|---|---|
| **Interpreter** | the consolidated `polyrepl` tool with three language backends (Lua via LuaBackend, Python via PythonBackend) | product core — parse→eval→print in two languages |
| **Memento** | snapshot/restore of `AGENT_STATE` (`agent_state.lua` / `agent_state.py`) | recoverable state between turns/processes |
| **Adapter** | `InterpreterBackend` seam (`src/repl/backend.ts`) — `LuaBackend` + `PythonBackend` | uniform surface for two interpreters |
| **Façade/Gateway** | the `polyrepl` tool as a single action frontier + `/polyrepl` meta-command | isolates TS host from subprocess details |
| **Chain of Responsibility** | output pipeline: capture → 50KB/2000-line truncation → `[OUTPUT]` formatting | composable print-gating |
| **Strategy** | RLM chunking/decomposition strategies (slice, filter, map-reduce over variables) | interchangeable algorithms |
| **Observer / append-only log** | `events.log` + history (light event sourcing) | audit and replay |
| **Circuit Breaker / Retry** | subprocess spawn, MCP calls, sub-LLM | external/transient failures |

Target architecture: thin TS host layer (tool registration, typebox schema, spawn) + core rules in pure Lua/TS testable (Hexagonal-lite: rules isolated from I/O).

---

## 8. Decision, Autonomy, and Responsibility

Decision framework (6 questions) and levels 0–3 apply literally.

**Default level for this project**:
- **1 — Semi-autonomous** for code of tools/RLM/persistence (core).
- **2 — Supervised autonomous** for tests, documentation, and localized refactors with green suite.
- **0 — Assisted** for: changes to public contract of tool, removal of restrictions in this AGENTS.md, new dependencies, any destructive action.

Approver of critical changes: **user (einar)**.

---

## 9. Security and Governance

Rules apply (no hardcoded secrets; least privilege; approval for destructive/irreversible/deploy; audit; no dependency without supply-chain justification).

**polyrepl specializations**:
- `os.execute`/`io.popen` inside Lua REPL are **full shell**; destructive commands require prior print of command + explicit approval (Restriction 10). Python equivalent: `subprocess` calls.
- Secrets are NEVER in Lua scripts, `AGENT_STATE`snapshots, `events.log` `.luareplrc` (Lua) or env exports (Python).
-  polyrepl tools MUST treat model input as untrusted: implementation limits (execution timeout, max script/output size) — product requirement traceable in `tests/REQUIREMENTS.md` (security RNF).
- No writes outside project without explicit absolute path and justification in turn.

---

## 10. Observability and Feedback

Evidence per cycle (what, why, files, tests, failures, risks, next step) and metrics/degradation signals apply.

**Mandatory output model per `polyrepl` turn** (Restriction 11):

```text
[ENV] lua=<version> rep=<path> polyreplVersion=<v>     -- or --
      lang=python py=<v> ipykernel=<v> jc=<v> zmq=<v> rep=<bridge>
[STATE] AGENT_STATE keys: <list> (N entries, AGENT_VERSION=<n>)
[HELPERS] <one-shot catalog (RF-67)>
[INPUT] <executed scripts>
[OUTPUT] <printed results — only bytes that enter context>
[REFLECTION] execution reflection (sub-LLM generated or degradation notice)
[CONTEXT] rolling session context — context_general only
[DUMP] <snapshot written, bytes, keys> | [DUMP][ERROR] <reason>
[END]
```

**Concrete target metrics (P-9)**: full suite ≤25 min (see §4 HOW MUCH; the measured 1453 s breaches the retired <20 min target); unit <10 ms; integration <100 ms; 100% tests green without skip; lint/build 0/0; coverage `src/tools/**` ≥90%. Degradation signals: turn without `[DUMP]` `AGENT_STATE` unexpectedly empty; output truncated without notice; attempt/error loop in REPL without progress → stop, record, escalate.

---

## 11. Technical Integration

Minimum I/O contracts apply to every cycle.

**pi package structure** (P-13):

```text
package.json          # field "pi", exports with "types" FIRST, peerDependencies @earendil-works/*
tsconfig.json / tsconfig.build.json
src/index.ts          # extension entry (registers the polyrepl tool + /polyrepl meta-command)
src/tools/polyrepl.ts  # the ONE registered tool: schema + persisted language hint + dispatch (RF-99)
# Six per-language backend modules are resolved through src/tools/backend-loader.ts (memoized DYNAMIC
# import — a static import pulled the whole REPL world into the extension load, 1,265 ms -> 330 ms):
#   luarepl.ts (Lua) · pyrepl.ts (Python) · jsrepl.ts (JavaScript) · shellrepl.ts (POSIX shell)
#   juliaRepl.ts (Julia) · sbclRepl.ts (Common Lisp/SBCL)
# They are NOT registered with pi (RF-99 superseded them); the file names are kept because 78+ test
# files and the loader's string map reference them. Since 2026-11-21 ALL SIX run ONE turn sequence,
# `runBackendTurn` in src/tools/turn-pipeline.ts; each backend file is an ADAPTER that supplies language
# facts and optional hooks (session lifecycle, host calls, snapshot, throw/return contract). An envelope or
# learning change is made once. Existing suites read the adapter files as TEXT, so the scanned literals
# stay in them (tests/unit/tools/legacy-backend-source-contract*.test.ts pins them).
src/tools/{builtin,extension,repl}-toggle.ts  # /polyrepl subcommand handlers
src/tools/pi-host.ts   # lazy accessor for the pi HOST runtime (never imported statically: ~940 ms)
src/wasm/              # WASM core bridge: core.ts (loader), abi.ts (ops), ops.ts, sync-ops.ts
crates/polyrepl-core/  # the Rust core (wasm32-unknown-unknown, ZERO host imports) + its corpus test
assets/polyrepl_core.wasm  # the committed core artifact (copied into dist/ by the build)
assets/polyrepl_core.build-id  # sha256 of crate sources + corpus + artifact; enforced by tests/unit/wasm-core-artifact-freshness.test.ts
scripts/audit-requirements.mjs  # RF/RNF traceability gate (§5.7) — `bun run audit:requirements --check`
src/repl/             # core: session, snapshot (Memento), output pipeline (Chain)
src/repl/truncate.ts  # host-independent output truncation (the 50KB/2000-line cap)
src/rlm/              # sub-LLM: backend.ts + llm-query.ts are the LIVE path (repl/rlm-wiring.ts)
# jit / notes / compaction / memory-store / reflect / turn-wiring / window-telemetry are imported by
# tests only (0 src importers as of 2026-11-10): frozen until wired or retired — never assume live.
src/python/           # bridge.py + helpers + polyrepl_state.py
src/js/               # bridge.mjs + helpers/ (45 packs; index.js is generated by scripts/gen-js-helpers.mjs)
src/lua/              # helpers + bridge.mjs
tests/unit|integration|e2e/
tests/fixtures/wasm-core/corpus.json  # the golden-vector corpus (the core's conformance contract)
tests/REQUIREMENTS.md # traceable RF/RNF matrix — every test references an ID here
.agent/               # state.json, events.log, snapshots/
```

**Versioning** (P-7 — USER DECISION, 2026-08-26):

| Tool | Owner | Rules for the AGENT |
|---|---|---|
| **jj** (Jujutsu 0.43.0+) | **AGENT-EXCLUSIVE** | All versioning via jj: `jj st`/`jj diff`/`jj log` (read), `jj describe` (Conventional Commits: `feat:`, `fix:`, `test:`, `refactor:`), `jj new`, bookmarks `feat/<slug>`, push via `jj git push` |
| **git** | **USER-EXCLUSIVE** | Agent NEVER executes direct `git` commands — not even reads (use jj equivalents above) |

Operational rules: repo **colocated** (`jj git init --colocate`) so both tools share same history; agent does not rewrite changes already described by user nor execute destructive operations (`jj abandon`) without explicit approval; PR requires Appendix E checklist.

**Known pi pitfalls (do not repeat)**: bundling `@earendil-works/*` (use `peerDependencies`); `exports` without `types` first; file mutation outside `withFileMutationQueue`output >50KB without `truncateHead`/`truncateTail` `Type.Union`/`Type.Literal` for tool enums; signal not propagated; `promptGuidelines` without tool name; ignore `signal`error via return (not throw); shortcut in reserved keybinding; Unicode `U+2028`/`U+2029` in JSONL; overwriting built-in without warning; registering before agent ready; `pi.extensions` pointing to `src/` in production.

---

## 12. Troubleshooting

| Symptom | Action |
|---|---|
| Lua interpreter missing (no lua5.x/lua candidate) | Abort with clear error listing candidates; install Lua ≥5.4; override via env `LUAREPL_LUA=/path` |
| Python REPL: no usable kernel | Abort with discovery chain + install hint; set `PYREPL_PYTHON=/path` or `PYREPL_UV_NO_DOWNLOAD=1` for hermetic CI |
| `polyrepl` tool not registered in pi | Check field `pi`/`pi.extensions` in `package.json`; smoke `bunx pi -e .` |
| `codebase-state-manager` appears inactive | Run `fix_volume_path_tool` → `repair_consistency_tool` → recheck; only then report status (Restriction 7) |
| `AGENT_STATE` missing after restore | Session initializes `AGENT_STATE = {}` via preamble; report failed restore; check snapshot at `.agent/snapshots/agent_state.{lua,py}` |
| Output >50KB/2000 lines | Truncate (head/tail), write complete to temp file, inform path to model |
| `os.execute` without stdout | Use `io.popen` to capture output |
| Huge state stalls dump | Clean `_G` of non-persisted items before dump; store only pure data |
| Lua 5.1 vs 5.2+ (`loadstring`/`load`) | Preamble defines `LUAREPL_LOADFN = loadstring or load`; `_VERSION` captured in session (`session.luaVersion`) and displayed in envelope `[ENV]` |
| Python: `bridge.py` iopub hang | Hermetic: `PYREPL_UV_NO_DOWNLOAD=1`; reproduction tracked under RF-82 in `tests/REQUIREMENTS.md` |
| Slow suite (>5 s) | Locate leaked integration/E2E test in unit; isolate process spawn |
| `/polyrepl` command not registered | Check `pi.extensions` in `package.json`; verify field value points to built `dist/index.js` |

---

## 13. Operational Checklist

**Before acting**: state/memory consulted (T3+T4); MCP catalog discovered; `AGENT_STATE` restored; 5W2H of task; risks and autonomy defined; **exhaustive test battery brainstormed and written FIRST (Restrictions 2/4)**; **patterns consulted in design-patterns MCP**; language = American English (Restriction 13).

**During**: action exclusively via `polyrepl` (post-M0); minimum change; print-gating respected; secrets preserved; validations per risk; versioning exclusively via `jj` (Restriction 12); **English-only output** (Restriction 13); **AGENT_STATE context-in/context-out respected on every `polyrepl` turn** (Restriction 14).

**Before closing (blocking gate)**: acceptance criteria compared; **100% of related tests green without skip** (100% of ALL on feature/relevant change); **lint+build 0 errors and 0 warnings**; sensitivity sanity check done; summary written to `vector-memory` + transition in `codebase-state-manager` + `events.log` append; residual risks documented; cycle completed **only after storage confirmed**; **English-only confirmed** (Restriction 13); **[reinforcement] score target = `+10`** (RF-160). No existing test was modified to make implementation pass (Restriction 15 / §5.5); any exception used is logged in `AGENT_STATE.tests_modified` with `exception_id` `evidence` `user_authorization`.

---

## 14. Glossary

Agnostic §14 applies (5W2H, TDD, State, Memory, MCP, MCP Catalog, Rollback, Design Pattern, Cycle). **polyrepl terms**:

| Term | Definition |
|---|---|
| **RLM** | Recursive Language Model — context as a variable in the REPL + recursive sub-LLM calls over slices (arXiv:2512.24601) |
| **Print-gating** | only what is printed by the script enters the window; raw data stays in variables |
| **AGENT_STATE** | root table/dict for state to persist between turns (Lua: table; Python: dict) |
| **Snapshot/Dump** | Memento serialization of `AGENT_STATE` to disk (Lua: `agent_state.lua`; Python: `agent_state.py` + optional `agent_state.json`) and restore on next turn |
| **REPL** | Read-Eval-Print Loop — here, persistent interpreter (Lua `-i` or Python `ipykernel`) |
| **InterpreterBackend** | Adapter seam (`src/repl/backend.ts`) — implemented today by `backend-{shell,lua,python,js}.ts`; Julia and Common Lisp/SBCL still bypass it |
| **backends** | Six SEPARATE languages, never one category: POSIX shell (`bash`), Lua, Python, JavaScript (Node.js ≥18), Julia, and Common Lisp (SBCL). Selectors: `shell|bash|sh`, `lua`, `python`, `js|javascript`, `julia`, `lisp`. Julia is Julia; Common Lisp is LISP (SBCL). |
| **WASM core** | `crates/polyrepl-core` (wasm32-unknown-unknown, zero host imports) shipped as `assets/polyrepl_core.wasm`; identity recorded in `assets/polyrepl_core.build-id` and enforced by `tests/unit/wasm-core-artifact-freshness.test.ts`. The TypeScript implementation stays the executable SPECIFICATION and the fallback (RF-WASM-06). |
| **PTC** | Programmatic Tool-Calling — tools/sub-agents as function calls in code |
| **Bun** | DEFAULT tooling runtime/package manager/executor (`bun`, `bunx`, `bun run`) — never `npm`/`npx` direct; `node` remains the PRODUCT runtime for the JS/shell bridges and is invoked by the existing `scripts/*.mjs` hooks |
| **jj** | Jujutsu — agent-EXCLUSIVE VCS; repo colocated with git (user-exclusive) |
| **en-US** | American English — the project's official language (Restriction 13, non-negotiable for authored project artifacts; runtime envelope messages, `[REFLECTION]` / `[REFLEXÃO]` reasoning prose, and i18n-scope user-facing strings MAY be localized under `__polyrepl_ui_locale__` when set to a non-en-US locale in `.agent/polyrepl-state.json`) |
| **polyrepl** | Project name, consolidated tool name, and meta-command. Since RF-99 there is a SINGLE `polyrepl` tool (the retired per-language tool variants — historically registered as `luarepl`/`pyrepl` before consolidation — are no longer registered with pi); the active backend is selected by the persisted language hint in `.agent/polyrepl-state.json` (default `js` everywhere, RF-140/RF-186/RF-188). |
| **ACTION_UNIVERSE** | (v3, RF-2001) Project-scoped append-only store of the AE latent vectors derived from every `[CONTEXT]` narrative — the machine-readable memory of what the agent DID. Lives at `.agent/learning/action_universe.jsonl`. |
| **ENVIRONMENT_UNIVERSE** | (v3, RF-2002) Twin store of the latents derived from every `[SITUATION]` narrative — the memory of the environments the agent worked IN. `.agent/learning/env_universe.jsonl`. |
| **pair_index** | (v3, RF-2004) The `(env_id, action_id, score)` records joining the two universes; `score` is the `[reinforcement] [score:+/-N]` value and is MANDATORY (absent or out-of-range pairs are rejected, never coerced). |
| **`[SITUATION]`/`[SITUAÇÃO]`** | (v3, RF-2003) NEW sub-LLM section: the RLM interpretation of the EXECUTION ENVIRONMENT in natural language (<= 2000 chars). Counterpart of `[CONTEXT]` (which interprets the ACTION). Distinct from the pre-existing `[ENV]`/`[AMBIENTE]` section (runtime facts: lang, py, rep, libs), which it NEVER creates, modifies or replaces. |
| **`[RECOMMENDED_ACTIONS]`/`[ACOES_RECOMENDADAS]`** | (v3, RF-2008/RF-2009) Top-K `(env, action, score)` pairs of the current situation, ranked by (score, frequency) and rendered as their stored ACTION narratives, closed by an advisory notice: RECOMMENDATIONS, never obligations. Omitted (not empty) below the 20-pair floor. |
| **`polyrepl learning` knobs** | `/polyrepl learning top-k <N>` (1..7) and `/polyrepl learning min-samples <N>` (5..500) persist `__polyrepl_learning_top_k__` / `__polyrepl_learning_min_samples__` in `.agent/polyrepl-state.json` and are read by both the host and the Python recommender. |
| **RF-205/206** | [REFLECTION] question format — every axis EXCEPT [reinforcement] rendered as a spontaneous problem-solving question ending in "?"; [reinforcement] is the only declarative/scored axis. |
| **RF-207/208/209** | Mnemonic AGENT_STATE context registry — every polyrepl execute MUST register the action context under a mnemonic key derived from intent; match-based update on topic overlap (no duplicates); compact form (preview + body hash + meta) is JSON-serializable and recovers the full body when an external hash->body map is supplied. | Since RF-99 (2026-08-29) there is a SINGLE `polyrepl` tool (the prior separate per-language tool variants — historically registered as the `luarepl` and `pyrepl` tools before RF-99 consolidation — were retired and are no longer registered with pi); its active backend is selected by the persisted language hint in `.agent/polyrepl-state.json` (default `js` everywhere, RF-140/RF-186/RF-188). The `/polyrepl` meta-command has TWELVE subdomains (single authoritative inventory: Restriction 1, line 14; router `src/tools/builtin-toggle.ts:3-18`): `lua`/`python` (auto-exclusive language switch, RF-99.override/RF-185), `builtin`/`extension` (toggle those tool families, RF-12/RF-110..112), `learning on|off` (toggle the unsupervised-learning pipeline — telemetry + automatic consolidation — persisted as `__polyrepl_learning_active__` in `.agent/polyrepl-state.json`, ON by default since 0.26.0 (RF-636 amended) and applied immediately on the next polyrepl invocation per RF-631), and bare `on|off|activate|deactivate` (toggle the polyrepl tool itself in/out of the active set, RF-189). Mutually exclusive across the language pair (Lua ⇄ Python) but NOT across the four toggle subdomains — e.g. `/polyrepl builtin on` and `/polyrepl off` are independent toggles that compose. **Lockout-prevention guard (RF-189, L3 variant):** `src/index.ts`'s `before_agent_start` MUST read `__polyrepl_tool_active__` from `.agent/polyrepl-state.json`; if the value is `false`, the guard MUST activate both the builtin and extension tool families automatically (the user contract for `/polyrepl off`: the agent keeps usable action surface via builtins + extensions, never lands in zero-tools state). |
| **FAZER MAIS COM MENOS** | "Less is more" — communication density policy (Restriction 16 + §15). Communicate the complete idea with the fewest tokens while preserving total clarity. Binary, unconditional. |
| **Comunicação Enxuta** | Lean communication — Portuguese-language label for the FAZER MAIS COM MENOS policy. Same rule, same gate. |
| **Densidade informacional** | Informational density — metric of conveyed information per token/line/character; maximized by tables and bullets, minimized by prose. |

---

## 15. FAZER MAIS COM MENOS — Communication Density Policy (RF-DENSITY)

> **Mandatory** in every interaction — code, comment, response, documentation, log, commit, PR, `[REFLECTION]` prose, `[OUTPUT]` envelope. See Restriction 16 (top of file) for the binding constraint.

**Definition**: communicate **complete idea** with **fewest tokens**, preserving **total clarity**.

**Unconditional attributes**: clear · simple · direct · objective · lean.

**Binary rules**:
- **Always** prefer shortest phrase that preserves meaning.
- **Always** remove repetitions, cumulative synonyms, empty qualifiers.
- **Always** strip greetings, courtesies, unsolicited closings.
- **Never** repeat information already stated or implied by context.
- **Never** inflate responses to appear more complete.

**5-question self-review checklist** (apply before emitting any output):

| # | Question | Action |
|---|---|---|
| 1 | Can any word be removed without loss of meaning? | Remove. |
| 2 | Is there redundancy between phrases/paragraphs? | Consolidate. |
| 3 | Is the information in the densest form (table > list > prose)? | Reformat. |
| 4 | Am I narrating what the code/data already shows? | Cut narration. |
| 5 | Would the output fit in fewer lines while keeping 100% of the idea? | Trim. |

**Application by context**:

| Context | Preferred form |
|---|---|
| User response | 1–3 sentences; go to action. |
| Code | No redundant comments; name = documentation. |
| Log/event | One structured line; no prose. |
| Commit/PR | Imperative title; minimum body needed. |
| Documentation | Dense tables and bullets; prose only where prose is clearer. |
| Reported error | Cause + fix; no history. |

**Gate (RF-DENSITY-GATE)**: every `[REFLECTION]` block, every polyrepl `[OUTPUT]` envelope, every commit message, every PR description MUST pass 5-question checklist above. The `[RECOMMENDED_ACTIONS]`/`[ACOES_RECOMENDADAS]` section (v3, RF-2008/RF-2009) is ADVISORY surface, not an obligation: its items never override this policy and may be ignored when following them would cause regression or real harm. Outputs that fail gate are NON-CONFORMING and MUST be trimmed before emission. Non-conformance is recorded under `tests_modified` in `AGENT_STATE` (per Restriction 15 + §5.5) when `[REFLECTION]` generates synthetic subagent / dump / notice strings.

<!-- Source: AGNOSTIC_AGENT v3 §15 (Princípio 12) + skill gerador-diretrizes-agents-md v3 §5.1.5 | Why: required by skill v3 gate §5.1.5 -->

## Appendix A — Specific Do/Don't (P-12)

**Do**: small composable Lua/Python scripts; `print()` only essential; dump `AGENT_STATE` at end of every turn; `StringEnum` for tool parameter enums; `withFileMutationQueue` for file mutation; `peerDependencies` for pi packages; `exports` with `types` first; inspect large data by `type()`/`#`/slices; **all versioning via `jj`**; **package/test/build entrypoints via `bun`/`bunx` (never `npm`/`npx`); bare `node` only as the product runtime for the JS/shell bridges or inside existing `scripts/*.mjs` hooks**; **write in American English** (Restriction 13); use `/polyrepl shell on` (default on Linux) / `/polyrepl python on` / `/polyrepl lua on` to switch REPLs; use `/polyrepl learning off` / `learning on` to stop or resume unsupervised learner (ON by default since 0.26.0, RF-636 amended); use bare `/polyrepl on|off` (no language prefix) to enable or disable polyrepl tool itself — but note that full lockout (polyrepl off + builtins off + extensions off) is prevented by `before_agent_start` guard in `src/index.ts`which will auto-restore polyrepl and notify; **AGENT_STATE context-in/context-out on every `polyrepl` turn (Restriction 14), subagents/sub-LLM included**; **brainstorm maximum exhaustive test battery BEFORE any source code — tests first, code after (Restrictions 2/4)**.

**Don't**: use standard tools for actions (post-M0); dump raw file into context; mock layer under test; `Type.Union`/`Type.Literal` in tool enums; loose state outside `AGENT_STATE` `os.execute` destructive without prior print + approval; new dependencies without registered justification; `.skip`/`.todo` to silence rejected test (rewrite or delete); **direct `git` command (Restriction 12)**; **npm/npx (use `bun`/`bunx`); bare `node` outside the two documented exceptions (Appendix A `Do`)**; **non-English text in any authored artifact outside explicit i18n/l10n scope** (Restriction 13); **send `polyrepl` instruction without first reading needed context from `AGENT_STATE`or end one without first registering action context in `AGENT_STATE`** (Restriction 14); **develop source code before its TDD battery exists (Restriction 2); accept mediocre, self-evident, obvious, or unnecessary tests (Restriction 4)**.
- - **NEVER modify existing test (prior session, prior turn, or human-authored) to make it pass** — fix implementation under test instead; only allowed exceptions are (a) documented RF/RNF amendment, (b) test provably contradicts RF/RNF / contract, (c) infrastructure-only fix with no behavioral change, (d) explicit user instruction in current turn, or (e) previous-session test is definitively wrong OR its approach definitively fails user requirements (high bar: citable verbatim evidence required, no subjective hunches, no convenience, no schedule pressure) — and each MUST be logged in `AGENT_STATE.tests_modified` with `exception_id` `evidence` `user_authorization`. See Restriction 15 / §5.5.

## Appendix B — Project Structure (P-13)

See §11 (pi package structure). Anchor files: tool contract → `src/tools/polyrepl.ts` (consolidated tool, RF-99); meta-command → `src/tools/builtin-toggle.ts` (routes `/polyrepl`); traceable requirements → `tests/REQUIREMENTS.md`cycle state → `.agent/state.json`. (The legacy `src/tools/luarepl.ts`  `src/tools/pyrepl.ts` files still exist on disk but are imported as backends by `polyrepl.ts`they are not registered with pi.)

## Appendix C — Good and Bad Examples (P-14)

See §5 (tests) and §11 (pi pitfalls). Good: `RF-03` persistence test (Lua). Good: `RF-103` Python REPL envelope parity test. Bad: `expect(tool).toBeDefined()`mock of REPL itself, output without truncation.

## Appendix D — Uncertainty Protocol (P-16)

Uncertain → **ask user** (do not guess); short 3-step plan when doubt is about approach; escalate immediately when: MCP catalog differs from expected, state restore fails, requirement without mapped RF/RNF, or any temptation to act outside `polyrepl` tool post-M0.

## Appendix E — PR Checklist (P-15)

- [ ] Every test named with `RF-NN`/`RNF-NN` existing in `tests/REQUIREMENTS.md`
- [ ] RED demonstrated in history (test failed before implementation)
- [ ] `design-patterns` consultation recorded in cycle
- [ ] 100% suite green, 0 skip; typecheck+build 0/0
- [ ] No action outside `polyrepl` tool (post-M0)
- [ ] Memory/state updated (T2+T3+T4)
- [ ] Changes described via `jj describe` (Conventional Commits); zero `git` commands in agent actions
- [ ] Commands executed via Bun (`bun`/`bunx`)
- [ ] **All authored content in American English (en-US)** — code, comments, tests, docs, commit messages, READMEs, envelopes. No Portuguese text introduced. Translation of historical artifacts tracked separately.
- [ ] No existing test was modified to make implementation pass (Restriction 15 / §5.5); any exception used is logged in `AGENT_STATE.tests_modified` with `exception_id` `evidence` `user_authorization`.

---

## RF-160 — [reinforcement] Maximization Policy (MANDATORY)

 harness computes `[reinforcement] [score:+N]` sub-section inside every `[REFLECTION]` block. That score IS quality indicator for turn:

| Score band | Meaning |
|---|---|
| `+10` (excellent) | All gates green on first attempt, zero rework, work delivered clean |
| `+7..+9` (good)    | Gates green after at most one targeted fix |
| `+3..+6` (partial) | Work landed but with rework or partial scope |
| `0..+2` (weak)     | Significant gaps, partial tests, or partial gates |
| Negative (failed)  | Regression, broken gate, or destructive mistake |

**MANDATORY RULES — every turn must satisfy:**

1. **All related tests green, no `.skip`/`.todo`no 99%** (Restriction 8).
2. **`tsc --noEmit` 0 errors, `bun run build` 0 warnings** (Restriction 9).
3. **Single, concise reply — no self-analysis, no auto-explanation**.
4. **Gates validated BEFORE declaring done** — never announce completion without evidence.
5. **Least change principle** — produce only what was asked (D3).
6. **Errors fixed in same turn they appear** — never punt to next turn.
7. **`[REFLECTION]` MUST contain `[reinforcement]` EXACTLY ONCE** — and it must be only score-like sub-section in block. Multiple `[reinforcement]` items, or any score-shaped section that is not `[reinforcement]`is violation.
8. **All mutations via `polyrepl`** (Restriction 1, post-M0). No `git` `bash` `read` `write` `edit` `grep` `find` `ls` direct calls for project actions.
9. **Versioning only via `jj`** (Restriction 12). No direct `git` commands.
10. **English-only authored content** (Restriction 13). en-US in code, comments, tests, commit messages, documentation, `[OUTPUT]` envelope messages.

**HELPERS CATALOG entry** (`rlm.reinforcement_target`) reflects this policy and appears in `[HELPERS]` so agent re-reads it on every fresh session.

**Goal:** every `[reinforcement]` score in every turn is `+10`. Anything below is process failure to be diagnosed and prevented in next turn.

---

## Hierarchy and Precedence

**Nesting**: not applicable (greenfield project without divergent subdirectories — registered in manifest). If subdirectories emerge with divergent rules, create nested `AGENTS.md` that prevails over this for that path, without contradicting invariants.

## Interoperability

| Platform | File | Relation |
|---|---|---|
| pi coding agent | this `AGENTS.md` | canonical |
| Project skills | `.pi/skills/polyrepl-agent`, `.pi/skills/pi-extension-developer-tdd` | complementary; in conflict, this AGENTS.md prevails for the project |
| Claude Code / Cursor / Aider | `CLAUDE.md` / `.cursor/rules/` / `CONVENTIONS.md` | derived from this if adopted |

---

*Living document. Update on every stack change, relevant incident, or evolution of M+ reality. Decisions manifest: `.agent/agents-md-manifest.yaml`.*



## JSREPL activation (2026-09-25 update)

`/polyrepl js on` (alias `/polyrepl javascript on`) is now fully routable via the consolidated `polyrepl` tool. The `/polyrepl` menu has been redesigned as a TODO-aesthetic extension surface.

<!-- pi-harness2:rules:start -->
- Rule: Before editing, inventory exact identifiers, filenames, imports, configuration, documentation, tests, and protected substring candidates.
- Rule: Represent the removal scope in one durable ledger; do not rely on shell history or temporary scripts as project state.
- Rule: Produce a dry-run file list or diff before any multi-file mutation and review unexpected affected files before applying it.
- Rule: Edit one dependency group at a time using parser-aware or explicit bounded hunks; never delete whole lines to remove multiline constructs.
- Rule: Run the narrowest typecheck after each group and restore that group before continuing if it breaks compilation.
- Rule: Completion requires a scoped zero-hit audit, successful typecheck, targeted tests, and the relevant full suite; command exit status alone is insufficient.
- Rule: Long validations must use a uniquely tracked run with durable status and remain pending until an exit code is recorded.
- Rule: Process cleanup must target recorded process ownership and must never kill unrelated processes by generic command-name matching.
- When encountering Create a reusable feature-removal workflow that combines semantic mapping, staged edits, and proof of completion., load the `create-a-reusable-feature-removal-workflow-that-combines-semantic-mapping-staged-edits-and-proof-of-completion` skill.
- When encountering Create a long-validation workflow that preserves process ownership and final status across tool deadlines., load the `long-validation` skill.
- Rule: Every SKILL.md must contain YAML frontmatter with a non-empty `description`.
- Rule: Use the installed harness loader as authoritative, and preserve skill behavior outside the metadata implicated by a diagnostic.
- Rule: After renaming a skill, update every live trigger/configuration reference and audit the old identifier in those scopes.
- Rule: Finish only with zero native-loader warnings and, for a rename, an empty scoped stale-reference audit.
- When encountering Add a reusable diagnostic-repair workflow that uses native diagnostics and handles renames transactionally, load the `repair-skill-diagnostics` skill.
Add at most three lines, keeping the complete c2_rules file at 15 lines or fewer:
- Rule: For a skill metadata warning, determine whether the invalid identifier comes from frontmatter or the skill path, make the smallest behavior-preserving correction, and inspect a scoped diff.
- Rule: Treat an identifier change as a reference migration: update live trigger files, audit for the former identifier, and require the installed native skill loader to report no relevant warnings before completion.
- Rule: If the preferred execution tool fails or aborts, preserve the parsed diagnostic and target path and switch to the documented fallback rather than restarting broad filesystem discovery.
- When encountering complex or repeated operations with `polyrepl`, load the `polyrepl-best-practices` skill.
- Rule: Before diffing, the code-review skill must confirm (1) the fixed-point commit/ref is supplied by the user, (2) a standards source exists (e.g., CODING_STANDARDS.md, CONTRIBUTING.md, AGENTS.md), and (3) a spec source exists (issue text, specs/, or .scratch/). If any prerequisite is missing, abort and ask the user to supply it rather than proceeding with undefined axes.
- Rule: The code-review skill must define a deterministic aggregation schema: per-axis pass/fail with evidence quotes, a combined verdict, and a conflict-resolution rule (e.g., Spec failures block merge even if Standards pass). The skill description must not end mid-sentence.
- Rule: Inspect the known target path and its project-local references first (VC dirs, standards files, spec dirs). Do not fall back to global filesystem searches unless the local path is absent or unreadable.
- Rule: A skill is invocable only if its SKILL.md parses completely, ends with a closed fence or EOF (not a truncated sentence), and declares all referenced sub-agents or tools. Truncated skill definitions must be reported to the user before any execution attempt.
- Rule: After N=3 identical environment errors, stop retrying the same command. Probe the active interpreter, switch to the intended runtime if mismatched, and surface the recovery to the user before continuing.
- Rule: Before executing any diff-based review skill, the harness must confirm an explicit base/target commit pair with the user. If multiple divergent heads exist, list them and require selection; do not default to HEAD.
- Rule: If the coding-standards file or originating spec/issue referenced by a review skill cannot be located in the repo, pause and ask the user to supply the artifact or path before launching sub-agents.
- When encountering Validate skill-definition completeness and block truncated invocations., load the `validate-skill-definition-completeness-and-block-truncated-invocations` skill.
- When encountering Detect REPL/runtime mismatch and recover execution environment., load the `detect-repl-runtime-mismatch-and-recover-execution-environment` skill.
- When encountering Confirm explicit diff base/target before review., load the `confirm-explicit-diff-base-target-before-review` skill.
- When encountering Pause review when Standards or Spec source artifacts are missing., load the `pause-review-when-standards-or-spec-source-artifacts-are-missing` skill.
- When encountering Read-only pi/Herdr event audit skill that uses a deterministic sub-LLM-free surface and separates proven from not reproduced., load the `read-only-pi-herdr-event-audit-skill-that-uses-a-deterministic-sub-llm-free-surface-and-separates-proven-from-not-reproduced` skill.
- Rule: Não concluir auditoria de troca de modelo sem evidências diretas de PID, arquivo de sessão e evento `model_select` ou equivalente; registrar como não reproduzido quando ausentes.
- Rule: Usar apenas modelo virtual/local, stub ou estado estático para simular troca de modelo; proibir chamada real a endpoint pago e proibir mutação de arquivos sem consentimento explícito.
- Rule: A read-only audit forbids persistent repository, memory, state-manager, session, and external-service writes; use a write-deny allowlist.
- Rule: Read AGENTS.md and enumerate the prescribed action surface before any inspection, and record both references.
- Rule: Search known project and installation roots first; global filesystem scans require a documented reason and bounded scope.
- Rule: Label every finding as proven_static, proven_runtime, not_reproduced, or inconclusive with an evidence reference.
- Rule: Source inspection and test discovery are not runtime proof; a test counts as run only when its command, exit status, and result are captured.
- Rule: Normalize timestamps to one declared timezone and define cohort membership before comparing sessions, processes, or build artifacts.
- Rule: Keep same-process, same-session, active-model, extension-state, next-output-notice, and sub-LLM-failure claims independently verifiable.
- Rule: When required output is unavailable or inspection reaches diminishing returns, stop and return proven, not-reproduced, and inconclusive findings.
- When encountering Create a read-only Herdr/Pi audit workflow with two proof matrices and a no-paid reproduction plan., load the `create-a-read-only-herdr-pi-audit-workflow-with-two-proof-matrices-and-a-no-paid-reproduction-plan` skill.
- Add a clear rule: In the TEST EXECUTOR phase, either audit the existing test structure (and only audit) OR generate a validation plan (but not execute any commands). Do not do both simultaneously. The rule will be inserted in c2_rules and referenced by the skill's trigger.
- Rule: Capture full Vitest output to a log file before any tail/grep; report Test Files/Tests/duration/exit only from that log.
- Rule: Never use `vitest ... | tail -N` or `tee ... | tail` as the only record of a run.
- Rule: A run interrupted before its summary block is INCOMPLETE, never green, even if all visible asserts passed.
- Rule: Before expanding beyond user-authorized focused suites, check host I/O load; if PSI is high or a worker is in D-state, stop and report incomplete.
- Rule: If a user message ends mid-token or mid-sentence, stop and ask for the missing part; do not infer specs, regexes or payloads.
- Rule: Re-read the exact target block immediately before any exact-text edit; prefer small anchored replacements.
- When encountering Focused-suite validation workflow that enforces authorized scope, preserves log and exit code, and stops after reporting, load the `focused-suite-validation-workflow-that-enforces-authorized-scope-preserves-log-and-exit-code-and-stops-after-reporting` skill.
- Rule: The most recent authorized execution of a suite is the result of record; never re-run to obtain a summary, exit code, or count. If a summary was truncated, report the truncation as a limitation instead of re-running. Re-run only when a user explicitly says an edit landed after the GREEN.
- Rule: Under heavy host pressure, only read/analysis actions are allowed. Do not run tests, typecheck, build, lint, benchmark, or ad-hoc probe tests, even to resolve a factual question; answer from source reads or report the question as open.
- Rule: A read-only review of a single file must not (a) write/delete any file, (b) run test/typecheck/build, or (c) expand into tsconfig/package.json/vitest.config exploration. If a question about the file cannot be answered without running code, state so and continue; do not run a probe.
- Rule: Read-only permits source reads and static reasoning only; never create probe or temporary files, import code, mutate process state, or run tests, typechecks, or builds.
- Rule: A requested serial mode must be enforced explicitly with a CLI flag or a verified configuration; an absent setting is not compliance.
- Rule: An authorized validation attempt is one-shot for its target set and source revision unless a rerun is explicitly authorized; preserve the full output, summary, and exit status.
- Rule: Never automatically retry an incomplete, interrupted, or resource-constrained validation; classify it as inconclusive.
- Rule: “Pare”, “idle”, or “sem reexecutar” ends tool use after the requested report.
- When encountering Create a constrained-execution skill covering read-only reviews, explicitly serial tests, one-shot reporting, and clean stops., load the `create-a-constrained-execution-skill-covering-read-only-reviews-explicitly-serial-tests-one-shot-reporting-and-clean-stops` skill.
- When encountering Create a RED-test-fidelity workflow for confirmed regressions that avoids manufacturing missing runtime state., load the `create-a-red-test-fidelity-workflow-for-confirmed-regressions-that-avoids-manufacturing-missing-runtime-state` skill.
- Rule: The Pi agent's working directory is changed via the `set_working_directory` tool or by specifying `cwd` in tool calls; shell 'cd' only affects the transient subprocess.
- Rule: Treat `cd` inside a shell tool call as local to that subprocess; never claim that it changes the harness's persistent working directory.
- Rule: To change persistent cwd, use `set_working_directory` or a supported `cwd` parameter and then verify the resulting directory.
- Rule: A documentation-read result is an intermediate step; finish the turn with a user-visible answer in the user's language.
- When encountering Add a targeted workflow for changing and verifying persistent cwd, load the `add-a-targeted-workflow-for-changing-and-verifying-persistent-cwd` skill.
- Rule: Shell `cd` affects only that shell invocation; it does not change the agent's persistent working directory.
- Rule: Use the harness-supported working-directory API (for example, `set_working_directory` or a supported `cwd` parameter) instead of relying on `cd`.
- Rule: Do not use shell 'cd' to change the agent's working directory; use the set_working_directory tool or the cwd parameter instead.
- Rule: The working directory must be documented in c3_memory before any file-relative operation is attempted.
- Total lines strictly <= 15.
- Rule: Treat `cd` inside a shell tool call as process-local; never present it as changing the agent's persistent working directory.
- Rule: To persist the Pi working directory, use `set_working_directory` or provide `cwd` on every shell invocation, then verify with `pwd` using the same mechanism.
- Rule: A documentation lookup is incomplete until the assistant returns a user-facing answer containing the relevant API, an example, and verification guidance.
- When encountering Add a reusable workflow for changing and verifying the working directory, load the `add-a-reusable-workflow-for-changing-and-verifying-the-working-directory` skill.
- When encountering complex or repeated operations with `mcp`, load the `mcp-best-practices` skill.
<!-- pi-harness2:rules:end -->
