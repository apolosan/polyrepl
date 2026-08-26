# luarepl — Definitive Implementation Plan (Roadmap M1–M12)

> **Base**: `docs/IMPROVEMENTS_REPORT.md` (analysis 2026-08-26) + feasibility verification
> against `node_modules/@earendil-works/{pi-ai,pi-coding-agent}` + consultation of MCP `design-patterns`
> + skill `pi-extension-developer-tdd` (D1–D10, P1–P5).
> **STATUS**: PLAN DEFINED AND FROZEN — execution NOT started nor authorized (user decision, 2026-08-26).
> **Q1 APPROVED**: cuts retained — M6 KILL, M5 MERGE into M2, M10 DEFER, M11 KILL-default.
> **UPDATE 2026-08-26**: local evidence confirms ModelRegistry route — `complete()` public on the "exposed to extensions" facade; S0 reduced to behavioral validation; public package skips `pi-ai`. See §2.
> **Posture**: extremely skeptical. Every milestone received a GO / GO-CUTS / MERGE /
> KILL / DEFER verdict with justification. Nothing enters the schedule without enumerated RED test,
> kill criterion and rollback plan.
> **Governance**: actions exclusively via tool `luarepl`; versioning via jj
> (Conventional Commits); execution via Bun; strict TDD RED→GREEN→REFACTOR.

---

## 0. Skeptical verdict per milestone (executive summary)

| Milestone | Theme (report) | Verdict | Condensed reason |
|---|---|---|---|
| **S0** *(new)* | Sub-LLM viability spike | **GO — mandatory first** | `pi-ai`/`ExtensionContext` API surface NOT confirmed via static inspection; entire M1 depends on it |
| **M1** | Sub-LLM PTC | **GO** after S0 green | The only milestone that creates real RLM value; paper shows gains >114% |
| **M2** | Chunking strategies | **GO** | Pure functions, zero dependency, absorbs M5 |
| **M3** | Memory tiers T3/T4 | **GO-CUTS** | Local store `.agent/memory` (JSONL+index); MCP wrapper only if extension has access to MCP client — NOT verified |
| **M4a** | Window detection + telemetry | **GO — parallel NOW** | Only depends on host ctx (`getContextUsage`, L243); zero sub-LLM |
| **M4b** | Smart compaction + notes | **GO (after M1)** | Auto-compact needs sub-LLM; Anthropic technique validated; adaptive trigger by levels |
| **M5** | JIT retrieval | **MERGE into M2** | `peek`/`grep`/`partition` ARE the JIT primitives; dedicated module would be duplication |
| **M6** | Sub-agent decomposition | **KILL as standalone** | Each `llm_query` already runs in isolated window; paper uses depth=1; only tracing remains → becomes part of journal (RF-26) |
| **M7** | Reflexion loop | **GO-LITE** | Thin loop over M1 (~80 lines + tests); high value/cost |
| **M8** | Circuit breaker + adaptive timeout | **GO** | Simple counter + p50×1.5 heuristic with floor/cap; no ML, no magic |
| **M9** | Streaming | **GO-LITE** | Only progress via `onUpdate` — pi tool protocol does NOT deliver partial text to LLM mid-execution; promising more would be a lie |
| **M10** | Tree/Graph of Thoughts | **DEFER** until M12 evidences demand | Token-hungry, speculative; without a benchmark showing the bottleneck, it's over-engineering |
| **M11** | Local embeddings | **KILL (default)** | New heavy dep (`@xenova/*`) violates supply-chain discipline (AGENTS.md P-5); optional behind env flag WITHOUT new dep in default |
| **M12** | OOLONG/BrowseComp-lite benchmarks | **GO — mandatory gate** | Without M12, "better than traditional agent" remains an opinion |

**EXECUTION GATE**: no front starts without explicit user authorization.

**Honest cut**: 13 items from the report become **8 work fronts** (S0, M1, M2[+M5], M3, M4, M7, M8, M9-lite) + **gate M12**, with M6/M11 killed and M10 deferred by default. Mastery ≠ building everything; mastery = building what holds up under scrutiny and proving it with a benchmark.

---

## 1. Consolidated requirement elicitation (P3)

Single matrix that will govern ALL new tests. No `it(` without an ID from this list (D7/P2).

### 1.1 New Functional Requirements

| ID | Requirement | Milestone |
|---|---|---|
| **RF-13** | `llm_query(prompt, ctx?, opts?)` available as a global function in the REPL; context passed BY REFERENCE to a Lua variable (large string never copied to root prompt); returns assistant string | S0/M1 |
| **RF-14** | `llm_query_batched(jobs, opts)` runs parallel fan-out respecting `opts.max_concurrent` (default 4, cap 8); returns array in input order; individual failures do not crash the batch (`Promise.allSettled`) | M1 |
| **RF-15** | `rlm_query(query, ctx, opts)` tracks depth; exceeding `opts.max_depth` (default 1) ⇒ immediate error `RLM_DEPTH_EXCEEDED` without network call | M1 |
| **RF-16** | Per-turn budget: global counter `AGENT_STATE._budget = {subcalls, tokens_in_est, tokens_out_est}`; exceeding `opts.max_subcalls_per_turn` (default 16) blocks new calls with a clear error | M1 |
| **RF-17** | Pure chunking strategies: `chunk_by_lines(n)`, `chunk_by_tokens(n)`, `chunk_by_separator(sep)`, `chunk_by_regex(pat)`, `chunk_overlap(base, n)` — deterministic (same input ⇒ same boundaries) | M2 |
| **RF-18** | JIT primitives exposed to REPL: `ctx_peek(var_or_path, bytes)`, `ctx_grep(pattern)` (returns lines+offsets), `ctx_partition(n)` — operate on large strings without fully copying into output | M2 (=M5) |
| **RF-19** | Local append-only memory: `memory.store(text, meta)` writes JSONL to `.agent/memory/events.jsonl`; `memory.search(q, {limit})` does keyword/FTS-lite search over index at `.agent/memory/index.json` | M3 |
| **RF-20** | SMART compaction of REPL state (NOT of session window — explicit boundary): dual signals — REAL via `ctx.getContextUsage()` (primary) and chars/4 heuristic (documented fallback); adaptive policy by levels: INFO (>70% or >24k est) recorded in envelope; SOFT (>85% or >27k) suggests `compact_now()` to agent; HARD (>95% or >30k OR slope projecting overflow in ≤3 turns) auto-compacts TRANSACTIONALLY (sub-LLM summarizes eras → `.agent/eras/<ts>.json` → working set restarted; backend failure keeps working set intact). Optional delegation `session_compact()` = thin opt-in wrapper over `ctx.compact` (L1253) | M4b |
| **RF-21** | Notes: `note.write(title, body)`, `note.read(title)`, `note.list()` persisted in `.agent/notes/*.md` (append-safe, with ts frontmatter) | M4 |
| **RF-22** | Reflexion: `rlm_reflect(task_fn, rubric, {max_iters=3})` iterates try→critique→refine until rubric is satisfied or iterations are exhausted; each iteration recorded in journal | M7 |
| **RF-23** | Circuit breaker: state in `AGENT_STATE.cb={failures, opened_at}`; N consecutive failures (default 3) open circuit for `cooldown_ms` (default 5000); calls during OPEN fail-fast without network; HALF_OPEN allows 1 probe | M8 |
| **RF-24** | Adaptive timeout: duration history per script signature in `AGENT_STATE._timing`; next timeout = min(cap, max(floor, p50×1.5)); floor 100ms, cap 120000ms | M8 |
| **RF-25** | Sub-calls >2s emit progress via `onUpdate` (percentage/phase), without polluting final `[OUTPUT]` | M9 |
| **RF-26** | Journal extends schema: events `sub_llm_start/sub_llm_end/sub_llm_error` with `subcall_id`, model, duration, estimated tokens — auditable and replay-able | M1 |
| **RF-27** | PER-TURN window telemetry: reads `ctx.getContextUsage()` (REAL usage of active model; chars/4 heuristic fallback over working set when undefined); computes slope (Δtokens/Δturn, last k measurements) and ETA to limit; classifies level INFO/SOFT/HARD; exposes in envelope `[STATE]` (`window_usage`, `level`, `eta_turns`) and records level transitions in journal (`window_level`) | M4a |

### 1.2 New RNFs

| ID | Metric | Target | How tested |
|---|---|---|---|
| **RNF-07** | Sub-LLM P50 latency | < 2 s (FAKE backend in test; real measured in M12) | fake clock + backend stub |
| **RNF-08** | Effective fan-out | ≥ 8 parallel without pool error (sync stub) | batched with 8 jobs |
| **RNF-09** | Token economy | RLM ≤ 1.5× direct-call in OOLONG-lite (M12) | benchmark |
| **RNF-10** | Depth cap | `max_depth` violated ⇒ error < 5 ms, zero network | pure unit |
| **RNF-11** | Concurrency cap | >8 simultaneous ⇒ enqueued, order preserved | unit with stub counting peaks |
| **RNF-12** | Secrets | NEVER in sub-LLM logs; redactor removes `sk-\w{8,}`-like by default | unit on logger |
| **RNF-13** | CB recovery | OPEN→HALF_OPEN in ≤ cooldown+100 ms | fake timers |
| **RNF-14** | Total suite | remains < 5 s — TODO LLM backend in unit/integration is injectable FAKE | vitest run |
| **RNF-15** | Coverage `src/rlm/**` | ≥ 90% statements, 100% on error/cap paths | coverage v8 |
| **RNF-16** | Backend unavailable | typed error in < 200 ms, REPL session alive | stub throwing ECONNREFUSED |
| **RNF-17** | Observable cost | every turn with subcalls logs estimated tokens in/out in envelope `[STATE]` | envelope assert |
| **RNF-18** | Compaction quality | ratio ≥10× on golden fixture; `note.*` facts 100% preserved; level decision deterministic given same history | golden-file + property |

### 1.3 Canonical scenarios to cover (per front)

- Nominal: simple query with small ctx; batch 4×; chunk 10k→10×1k.
- Variant: null ctx; empty prompt (rejected); overlap preserving sentence at boundary.
- Exception: depth violated; budget violated; backend down; malformed response (non-string).
- Race: two concurrent sub-calls writing journal; abort mid-batch (remaining canceled).
- Partial failure: job 2/4 fails ⇒ results 1,3,4 present + typed error in slot 2.
- Idempotency: duplicate `memory.store` generates 2 entries (append is a fact), `search` stable.

---

## 2. Technical feasibility — collected evidence (skeptical, with declared gaps)

| Hypothesis | Evidence | Status |
|---|---|---|
| `pi-ai` exports completion function usable by extensions | `dist/compat.d.ts` references `complete/streamComplete`; per-provider modules (`openai-completions`, `anthropic-messages`, …) exist; **top-level export not confirmed** by grep in `index.d.ts`. SUPERSEDED: `compat` route abandoned (2026-08-26) in favor of host facade | ✅ OK via Route R |
| Extension accesses credentials | `AuthStorage.setRuntimeApiKey(provider, key)` used in official e2e skill examples | ✅ |
| Extension accesses models | `ModelRegistry` exported from `pi-coding-agent/dist/index.d.ts:L11` | ✅ |
| `ExtensionContext` exposes registry/auth to tool | Type not located where searched (`extensions/types.d.ts` missing); located: `core/extensions/types.d.ts:L209` — `ctx.modelRegistry: ModelRegistry` ("for API key resolution", L221) and `ctx.model` (L223) | ✅ CONFIRMED |
| **Route R (PRIMARY, NEW)** | `ctx.modelRegistry.complete(model, context, options?): Promise<AssistantMessage>` — public facade "Synchronous compatibility facade exposed to extensions"; resolves key/OAuth/retry in host; `find(provider,modelId)` for alternative model; `getApiKeyForProvider(p)`; `registerProvider(name, ProviderConfigInput)` for local backends (vLLM/Ollama) | ✅ CONFIRMED (`model-registry.d.ts:L37,L30,L36,L45`) — ZERO `pi-ai` import |
| Tool can emit incremental updates | `onUpdate` present in signature `execute(toolCallId, params, signal, onUpdate, ctx)` (skill, Step 3) | ✅ |
| Real streaming of tokens to the caller LLM | Tool protocol of pi does not define partial text to model during execute | ❌ → M9 stays GO-LITE |

**Decisional consequence (UPDATED 2026-08-26, post-ModelRegistry evidence)**: S0 validates behaviorally (~hours): 1 real call via `ctx.modelRegistry.complete`, `Context` format (systemPrompt+messages), text extraction from `AssistantMessage`, fields accepted by `registerProvider(name, ProviderConfigInput)`. NO-GO fallback: OpenAI-compatible fetch adapter via env `LUAREPL_LLM_BASE_URL/_MODEL/_KEY` (~80 lines, covers vLLM/Ollama/LM Studio/Groq) — also without `pi-ai`.

---

## 3. Design patterns (D6 — consultation recorded)

Source: MCP `design-patterns` in this session. Discarded alternatives with reason.

| Front | Problem | Chosen pattern (confidence) | Discarded alternatives | Complexity cost | Test impact |
|---|---|---|---|---|---|
| M1/S0 | LLM call as code function | **Gateway/Facade** (`src/rlm/backend.ts`) over `ctx.modelRegistry` — host facade; zero `pi-ai` import | Scattered direct provider (coupling); SDK session round-trip (not real PTC) | Low — 1 interface + adapters | Injectable FakeBackend ⇒ unit without network (RNF-14) |
| M1 | Individual failure in batch | **Parallelization Pattern** (71%) + allSettled | Promise.all (total failure); serial queue (latency) | Low | Partial-failure test enumerated (§1.3) |
| M2 | Interchangeable slicing algorithms | **Strategy** (99%) | Giant if/else (OCP violated); single regex (fragile) | Medium-low — pure families | Per-strategy case table; determinism property |
| M3 | Search without vector server | **Data Partitioning** (55%) simplified: JSONL + inverted keyword index | SQLite/better-sqlite3 (new dep — P-5 requires strong justification; DENIED for now); native FTS5 (binary dep) | Low | Fixture corpus + stable ranking asserts |
| M4 | Era summary + notes | Light **Template Method** (compact pipeline) | Implicit compaction in host (opaque) | Low | Golden-file of summary with FakeBackend |
| M7 | Critique/refine loop | Adapted **Retry-with-Backoff** (72%) with rubric predicate | Full-paper Reflexion with external episodic memory (over-engineering v1) | Low | FakeBackend scripted per iteration |
| M8 | Transient subprocess/API failures | **Retry Pattern** (65%) + **Exception Handling & Recovery** (62%); breaker = Memento counter in `AGENT_STATE.cb` | External lib (opossum — unnecessary dep) | Low | Fake timers; fail→fail→fail→OPEN→half-open sequence |
| M8b | Adaptive timeout | p50×1.5 heuristic with floor/cap (no heavy pattern) | EWMA/ML (unjustifiable) | Minimal | Synthetic duration series |
| M9 | Perceived progress | Native Observer (`onUpdate`) | Token stream (protocol doesn't support) | Zero | Assert onUpdate events received |
| Transversal | Sub-call audit | Light event-sourcing on existing journal (Observer) | Loose log to stdout (not replayable) | Zero-new | Versioned event schema |

---

## 4. Target architecture (delta over current)

```
src/
  tools/luarepl.ts          # injects RLM globals into turn preamble (single glue point)
  rlm/
    backend.ts              # LLMBackend interface + FakeBackend (tests) + HostRegistryBackend (Route R, primary) + FetchEnvBackend (env fallback, no pi-ai)
    llm-query.ts            # llm_query / llm_query_batched / rlm_query + budget + caps
    chunking/
      index.ts              # Strategy registry: lines/tokens/separator/regex/overlap
      jit.ts                # ctx_peek / ctx_grep / ctx_partition (RF-18)
    memory-store.ts         # JSONL + inverted keyword index (RF-19)
    compaction.ts           # eras + summarize-via-subllm (RF-20)
    notes.ts                # note.write/read/list (RF-21)
    reflect.ts              # rlm_reflect (RF-22)
    resilience.ts           # circuit breaker + adaptive timeout (RF-23/24)
    redact.ts               # secrets redactor for logs (RNF-12)
    progress.ts             # onUpdate throttle (RF-25)
tests/
  unit/rlm/{backend,llm-query,chunking,jit,memory-store,compaction,notes,reflect,resilience,redact}.test.ts
  integration/rlm/{preamble-injection,budget-turn,journal-subevents}.test.ts   # spawn REAL lua -i + FakeBackend
  e2e/rlm/session.test.ts                                                       # createAgentSession + stub tool
  bench/oolong-lite.bench.ts                                                    # M12 (outside <5s suite)
```

Glue rules: `tools/luarepl.ts` receives `deps` via factory (existing `setBuiltinGuard` pattern); preamble declares globals only if `deps.rlm.enabled`. No `pi-ai` import outside `backend.ts`.

---

## 5. Plan per front (minimal scope, enumerated RED, kill criteria, rollback)

### S0 — SUB-LLM viability SPIKE (0.5–1 day) — mandatory GO
- **Scope** (UPDATED 2026-08-26): behaviorally validate Route R — prototype calling `ctx.modelRegistry.complete(model, context)` inside execute(); confirm `Context` format, `AssistantMessage`→string extraction, and fields accepted by `registerProvider(name, ProviderConfigInput)`.
- **RED (contract test)**: `tests/unit/rlm/backend.test.ts` → `it('RF-13/S0: HostRegistryBackend completes via ctx.modelRegistry and returns string (FakeRegistry in test)')`.
- **GO if**: 1 real call returns text; compiles under `verbatimModuleSyntax` WITHOUT importing `pi-ai`; `peerDependencies` stays only `pi-coding-agent`.
- **NO-GO if**: facade fails at runtime. Fallback already specified: FetchEnvBackend via `LUAREPL_LLM_*` (no new dep). Reopen §9.Q2 only if both fail.
- **Rollback**: spike is a disposable branch; nothing enters `src/`.

### M1 — Sub-LLM PTC (2–3 weeks) — GO after S0
- **Scope**: `backend.ts`, `llm-query.ts`, budget, caps, journal RF-26, redactor RNF-12, preamble injection. REMOVE `@earendil-works/pi-ai` from `peerDependencies` (public package depends only on `pi-coding-agent`).
- **RED tests (canonical names)**:
  - `RF-13: llm_query injected into preamble resolves and returns text from FakeBackend`
  - `RF-13: context by reference — 200k string does not appear in root transcript (envelope assert)`
  - `RF-14: batched with 8 jobs respects max_concurrent=4 (peak observed by stub)`
  - `RF-14: failing job 2/4 preserves results 1,3,4 and typed error in slot`
  - `RF-15: depth exceeded error RLM_DEPTH_EXCEEDED without touching backend (spy zero calls)`
  - `RF-16: 17th subcall of turn blocked with BUDGET_EXCEEDED; counter reset on new turn`
  - `RF-26: journal contains sub_llm_start/end with subcall_id and estimated tokens`
  - `RNF-12: logger NEVER emits sk-... key (corpus with seeded secret)`
  - `RNF-16: backend ECONNREFUSED ⇒ typed error <200ms, next turn alive`
- **Kill criteria**: real cost per query > 3× estimated in manual smoke ⇒ review default model before proceeding.
- **Rollback**: feature flag `LUAREPL_RLM=0` disables globals injection; M0 base suite untouched.

### M2(+M5) — Chunking + JIT primitives (1–2 weeks)
- **RED**: `RF-17: chunk_by_tokens deterministic on random corpus (property, 100 runs)`; `RF-17: chunk_overlap preserves sentence at boundary`; `RF-18: ctx_grep returns offsets and does NOT dump body into OUTPUT`; `RF-18: partition(4)+batched resolves OOLONG-mini-like count end-to-end with FakeBackend`.
- **Kill criteria**: if any strategy requires exact vendor tokenizer ⇒ replace with documented chars/4 heuristic (precision is not the goal here; determinism is).
- **Rollback**: isolated module; removal does not affect M1.

### M3 — Local memory store (1 week) — GO-CUTS
- **Cut scope**: MCP `vector-memory`/`codebase-state-manager` wrapper DEFERRED until confirming MCP client access by extension (question §9.Q3). Delivered: local RF-19.
- **RED**: `RF-19: store+search roundtrip with stable ranking (200 doc fixture corpus)`; `RNF: search 1k entries <50ms (unit, in-mem)`; `RF-19: crash between append and index rebuild auto-repairs on load`.
- **Kill criteria**: keyword index shows recall <70% on labeled fixture ⇒ escalate decision (Q4) before growing scope.
- **Rollback**: `.agent/memory` directory is data, not code; delete = clean reset.

### M4a — Window detection + telemetry (0.5–1 week, PARALLEL from now)
- **Why now**: depends only on host `ctx` (already in every tool execute); does NOT wait for M1. Gives the agent visibility BEFORE any compaction exists.
- **RED**: `RF-27: envelope [STATE] carries window_usage REAL when getContextUsage available (FakeCtx)`; `RF-27: chars/4 fallback when return undefined`; `RF-27: slope+ETA computed from synthetic series; level classified deterministically`; `RF-27: INFO→SOFT→HARD transitions recorded in journal`.
- **Kill criteria**: if `ContextUsage` does not expose usable % ⇒ document conversion and proceed with heuristic as primary (decision recorded).
- **Rollback**: feature flag `LUAREPL_WINDOW_TELEMETRY=0`; no other module affected.

### M4b — Smart compaction + notes (1–2 weeks, after M1)
- **Right moment**: right after M1 and BEFORE M12 — benchmarks consume long context; running them without HARD auto-compact would inflate cost and contaminate metrics.
- **Scope**: level policy over M4a signals (HARD ⇒ transactional auto-compact via sub-LLM); eras + notes (RF-21); opt-in delegation `session_compact()` over `ctx.compact`.
- **RED**: `RF-20: HARD triggers auto-compact and archives era`; `RF-20: decision uses REAL signal when present (heuristic only as fallback — assert path)`; `RF-20: slope projects overflow ≤3 turns ⇒ HARD even below fixed threshold`; `RF-20: note.* facts survive`; `RF-20: backend failure keeps working set intact`; `RF-21: note.write/read/list roundtrip with frontmatter`; `RNF-18: ratio ≥10× on golden fixture`.
- **Kill criteria**: ratio <10× ⇒ adjust summary prompt BEFORE exposing public flag.
- **Rollback**: eras are files; `LUAREPL_AUTO_COMPACT=0` leaves HARD only suggesting.

### M7 — Reflexion lite (3–4 days, after M1)
- **RED**: `RF-22: converges in 2 iterations with satisfied rubric (scripted backend)`; `RF-22: max_iters respected and last attempt returned with exhausted flag`; `RF-22: each iteration in journal`.
- **Rollback**: pure helper; delete = no trace.

### M8 — Resilience (1 week; independent of M1 except integration)
- **RED**: `RF-23: 3 failures ⇒ OPEN; call during OPEN fail-fast (<5ms, zero network)`; `RF-23: HALF_OPEN after cooldown allows 1 probe; success closes`; `RF-24: series [1s,1s,2s] ⇒ next timeout ≈ p50×1.5 clamped`; `RF-24: floor/cap respected`; `RNF-13: recovery ≤ cooldown+100ms (fake timers)`.
- **Rollback**: `AGENT_STATE.cb=nil` resets; heuristic has switch `LUAREPL_ADAPTIVE_TIMEOUT=0`.

### M9-lite — onUpdate progress (2–3 days, after M1)
- **RED**: `RF-25: subcall >2s emits ≥1 onUpdate before resolving (fake clock)`; `RF-25: final OUTPUT identical with and without progress (no leakage)`.
- **Kill criteria**: if onUpdate saturates UI in 8× batch ⇒ throttle to 1 ev/s (already specified in progress.ts).

### M12 — Benchmark gate (2 weeks, after M1+M2)
- **Scope**: `bench/oolong-lite.bench.ts` synthetic generator OFFLINE (no download; zero license): 60 distributional queries over 40–90k token corpus; arms: direct-call vs RLM(M1+M2); metrics score/cost/time. BrowseComp-lite idem with 300 docs.
- **Global success criterion (from report §5.3)**: RLM solves cases that direct fails; cost ≤2×; reasonable time with parallelism.
- **OUTSIDE <5s suite**: runs via `bun run bench`, `@bench` tag, nightly CI.
- **If it fails**: do NOT ship success narrative — publish numbers, diagnose, iterate M2/M4 before any claim.

### M6 / M10 / M11 — destination
- **M6 KILL**: remaining value (tracing) already covered by RF-26. Reopen ONLY if M12 proves the need for isolated windows with their own state (unlikely; paper uses depth=1).
- **M10 DEFER**: re-evaluate post-M12 with real bottleneck data on multi-path tasks.
- **M11 KILL default**: optional future WITHOUT new dep (e.g., consume embeddings already computed by external MCP). Never in default bundle (P-5).

---

## 6. Sequencing (critical path)

```
S0 ──GO──► M1 ──┬──► M2(+M5) ──┐
                ├──► M4b ───────┤
                ├──► M7 ────────┼──► M12 (gate) ──► (M10? re-evaluation)
                └──► M9-lite ───┘
        M4a ────────────────────┘ (PARALLEL from now — only depends on host ctx)
        M8 ─────────────────────┘ (parallel, no M1 dep for unit)
        M3 ─────────────────────┘ (parallel, no dep)
```

- Parallelizable from now: **M3, M8** (do not touch backend).
- Critical: **S0 → M1 → M2 → M12**. Any delay here delays the proof of value.
- Each front = 1+ jj changes with atomic `feat:`/`test:`; merge only with 100% green gate (P4) + lint/build 0/0 (Restriction 9).

---

## 7. Budget and Definition of Done

| Dimension | Target |
|---|---|
| Unit+integration+e2e suite | < 5 s (RNF-14; LLM always FakeBackend) |
| Benchmarks | outside suite; nightly |
| Coverage | `src/rlm/**` ≥90%; cap/error paths 100% (RNF-15) |
| Lint/build | 0 errors 0 warnings per front (Restriction 9) |
| Sensitivity | per front: ≥1 injected bug ⇒ ≥1 test fails (Restriction/skill §5) |
| Docs | README + `tests/REQUIREMENTS.md` updated WITH the front (not after) |
| Versioning | `jj describe` Conventional Commits per change; zero direct git |

**Global DoD**: all GO fronts completed + M12 published with numbers + T2–T4 memory/state recorded + envelope `[END]` of every turn auditable.

---

## 8. Transversal risks (top 8, with owner and escalation trigger)

| # | Risk | Prob. | Impact | Mitigation | Escalation trigger |
|---|---|---|---|---|---|
| 1 | S0 fails (API inaccessible) | Medium | High | Short spike; alternatives pre-mapped | immediate on NO-GO |
| 2 | API cost explodes in real use | High | High | caps RF-16 + RNF-17 visible in envelope | cost/turn >2× estimate 2 days straight |
| 3 | Sub-LLM leaks secret in log | Low | High | redactor RNF-12 default-on + test with seed | any match in audit |
| 4 | Suite exceeds 5s | Medium | Medium | mandatory fakes; bench separate; pool forks | any front with integration >150ms avg |
| 5 | User infinite recursion | Medium | High | depth cap + budget (hard, no opt-out above safe limits) | any hang >timeout |
| 6 | Compaction loses critical fact | Medium | Medium | notes.* protected; golden tests; transactional | loss in golden fixture |
| 7 | Scope creep (reopen M6/M10/M11) | Medium | Medium | this document IS the contract; change requires revision here | request outside DoD |
| 8 | jj × git index divergence (colocate) | Low | Medium | check `jj st` before each describe; Restriction 12 | any divergence ⇒ STOP and escalate |

---

## 9. Open questions — I will NOT assume alone (P3 escalation)

1. **Q1 — Cut verdicts**: ✅ **APPROVED by user (2026-08-26)** — cuts retained (KILL M6; MERGE M5→M2; DEFER M10; KILL-default M11). Original question text: "approve KILL of M6, MERGE of M5, DEFER of M10 and KILL-default of M11? (Alternative: literal full build of report — rejected by this analysis, but the decision is yours.)"
2. **Q2 — If S0 yields NO-GO** *(updated: primary = ModelRegistry)*: prefer (a) OpenAI-compatible fetch adapter via env `LUAREPL_LLM_*` (vLLM/Ollama/LM Studio), (b) await platform fix, or (c) freeze RLM and prioritize M3/M8?
3. **Q3 — MCP access by extension**: do you know IF extensions can call host MCP clients? If yes, M3 gains T3/T4 wrappers; otherwise, local store covers it.
4. **Q4 — Keyword index recall**: if <70% on fixture, do you accept introducing ONE local embedding dep (~30MB, supply-chain justified) or do we keep keyword and document the limit?
5. **Q5 — Default caps**: confirm `max_depth=1`, `max_concurrent=4`, `max_subcalls_per_turn=16` as production defaults?
6. **Q6 — Sub-LLM model**: default = same model as session, with `opts.model` for cheap override? Any preferred model for sub-calls?

---

## 10. Executive checklist per PR (Appendix E of AGENTS.md, specialized)

- [ ] Every `it` named with RF-NN/RNF-NN from this matrix (or matrix update IN THE SAME PR)
- [ ] RED demonstrated (log of first failing run attached to jj change)
- [ ] §3 patterns cited in commit body when applicable
- [ ] 100% green no skip; lint+build 0/0; sensitivity proven
- [ ] Zero action outside tool `luarepl` (post-M0); zero direct `git`; all via Bun
- [ ] Envelope `[ENV]…[END]` present in development turns
- [ ] T3 memory + T4 transition + events.log updated on front closeout

*End of plan. This document is the execution contract; deviations require explicit revision here before code.*

---

> **Window/compaction amendment (2026-08-26)**: RF-27 created (parallel M4a telemetry), RF-20 rewritten (adaptive INFO/SOFT/HARD policy, dual signals, explicit session boundary), RNF-18 created, M4 split into M4a/M4b with order defined in the graph.
> **Closing note (2026-08-26)**: Q1 answered and approved; Q2–Q6 remain open but do NOT block plan freeze. Execution of any front (including S0) requires explicit user order.
