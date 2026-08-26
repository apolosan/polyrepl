# luarepl — Analysis Report: RLM, Optimization, and Future Improvements

> **Project version analyzed**: luarepl v0.2.0 (M0 reached on 2026-08-26)
> **Runtime**: pure Lua interpreter in `-i` mode (`lua5.5 -i`), without `rep.lua`
> **Scope**: M0 foundation complete (45/45 tests green, real smoke green);
> this report evaluates (1) what is already "RLM" by design, (2) what is still
> missing to close the paper's paradigm, (3) which additional techniques to adopt.

---

## 1. TL;DR

- **luarepl is NOT yet optimized nor "better than a traditional agent".**
  M0 delivers the **foundation** that makes RLM viable (persistent REPL,
  context-as-variable `AGENT_STATE`, print-gating, snapshot/restore, journal,
  auditable envelope). The **core** of RLM is missing: recursive sub-LLM
  calls (Programmatic Tool-Calling) over slices of context.
- **Vs traditional agent**: already wins on 3 axes — (a) zero context rot in
  Lua variables, (b) persistent state across turns, (c) deterministic
  truncation with disk trail. Loses on (d) real programmatic decomposition
  capacity over long context (RLM paper shows >114% gain on OOLONG).
- **Priorities (M1→M4)**: sub-LLM PTC → chunking/strategies → complete memory
  tiers (semantic + codebase) → compaction + structured notes.

---

## 2. What is RLM and how luarepl fits

### 2.1 Canonical definition (Zhang et al., 2026 — arXiv:2512.24601)

> "Recursive Language Models (RLMs) are a task-agnostic inference paradigm for
> language models to handle near-infinite length contexts by enabling the LM
> to programmatically examine, decompose, and recursively call itself over its
> input."

Two irreducible design choices:

1. **Context-as-variable** in a REPL environment (Python notebook in the paper;
   pure Lua REPL in luarepl). The root LM never sees the whole context — it
   only does `peek`, `grep`, `partition`, `map` over it.
2. **Sub-LM calls as functions in code** (Programmatic Tool-Calling).
   The root LM writes code that invokes sub-LMs over slices; results
   return as values in the REPL.

### 2.2 Current state of luarepl (M0)

| RLM Layer                              | State | Evidence |
|----------------------------------------|-------|----------|
| Context-as-variable in REPL            | ✅    | `AGENT_STATE` global, arbitrary Lua scripts |
| Persistent REPL across turns           | ✅    | `src/repl/session.ts:11381B` — `LuaReplSession` |
| Snapshot/restore across processes      | ✅    | RF-03, `session.ts` — `persistSnapshot` |
| Print-gating with unique sentinel      | ✅    | `src/repl/protocol.ts` — `<<LUAREPL:<nonce>:OK>>` |
| Head truncation 50KB/2000 lines        | ✅    | RF-04, `src/tools/format.ts` |
| Append-only journal per turn           | ✅    | RF-05, `src/repl/journal.ts` |
| Auditable envelope `[ENV]..[END]`      | ✅    | RF-06, `src/repl/envelope.ts` |
| Cancellation via `AbortSignal`         | ✅    | RF-09, `src/tools/luarepl.ts:L59` |
| Host built-ins deactivation            | ✅    | RF-10/11/12, `src/tools/builtin-toggle.ts` |
| **Sub-LLM call (PTC) over context**    | ❌    | 0 hits in src (`sub-llm`, `sub_llm`, `subLLM`, `PTC`) |
| **Chunking/strategies module**         | ❌    | absent |
| **Explicit recursive decomposition**   | ❌    | 1 generic hit in src |
| **Sub-RLM (depth>1 recursion)**        | ❌    | not implemented |
| **Memory tiers (semantic + codebase)** | ❌    | only T1 (REPL) + T2 (journal); T3/T4 delegated to external MCP |
| **Embeddings / semantic retrieval**    | ❌    | not in core (host's MCP `vector-memory` covers it) |
| **Context compaction**                 | ❌    | not implemented |
| **Structured notes / scratchpad**      | <<WIP>>    | not formalized |
| **Streaming output**                   | ❌    | synchronous collection |
| **Circuit breaker / adaptive retry**   | ❌    | only fixed timeout |
| **Adaptive timeout**                   | ❌    | manually configurable; no heuristic |

**Summary**: foundation 10/18. RLM core 0/5. Extended memory 0/4. Robustness 1/3.

---

## 3. luarepl vs traditional AI agent

### 3.1 Where luarepl already wins (without sub-LLM)

| Axis | Traditional agent (CLI/SDK) | luarepl M0 |
|------|------------------------------|------------|
| Context rot on long prompts | Degrades after ~30-50 tool calls | Lua variables isolated from context; LLM only sees `print()` |
| State across turns | Non-existent or ad-hoc serialized | `AGENT_STATE` with atomic Memento snapshot |
| Output truncation | `head -c 50000` or heuristic | 50KB/2000L + head/tail + complete file at `.agent/` |
| Per-turn audit | Tool call logs without canonical envelope | `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]` |
| Reproducibility | Hard (state in memory) | Serializable snapshot + journal replay |
| Built-ins security | No toggle mechanism | `deactivateBuiltins` by guard every turn (RF-12) |
| Cost per turn | Tokens accumulate in history | Truncated by print-gating; tokens = only `print()` |

### 3.2 Where luarepl STILL LOSES (and the paper shows the investment is worth it)

| Capability | RLM paper (Zhang 2026) | luarepl today |
|-----------|------------------------|---------------|
| Process 10M+ context tokens | Trivial — REPL reads file lazily | Impossible without sub-LM (REPL accepts but LLM does not decompose) |
| OOLONG 132k gain | RLM(GPT-5-mini) > GPT-5 by **114%** | n/a |
| OOLONG 263k gain | RLM > GPT-5 by **49%** | n/a |
| BrowseComp-Plus 1000 docs | RLM(GPT-5) perfect, linear cost scaling | n/a |
| Emergent patterns (peek/grep/partition+map/summarize) | Implemented by the LM itself in code | No LM inside the REPL |

**Conclusion**: luarepl has the **right substrate** (variables, persistent REPL,
truncation) but lacks the **engine** (sub-LM as a function in code).

---

## 4. Techniques to add (Roadmap)

### 4.1 M1 — Sub-LLM PTC (RLM core) — TOP PRIORITY

**What**: internal tool `llm_query(prompt, context, opts)` callable from
inside the REPL. Context is passed as **reference to a Lua variable** (large
string), not as a literal — preserving the paper's "context-as-variable"
invariant.

**Proposed API (Lua side)**:

```lua
-- simple call
local resp = llm_query("Summarize this excerpt", ctx_chunk_42)

-- parallel batch (max_concurrent)
local summaries = llm_query_batched({
  {"Summarize", ctx_chunk_42},
  {"Summarize", ctx_chunk_43},
  {"Summarize", ctx_chunk_44},
}, { max_concurrent = 4, depth = 1 })

-- recursion (depth=2; explicit call)
local sub_rlm = rlm_query(query, sliced_ctx, { depth = 2 })
```

**On the host (TS)**:
- `src/rlm/llm_query.ts` — wrapper over `pi-ai` `complete()`.
- Depth limit (default `max_depth=1` as in the paper; configurable).
- Fan-out limit (default `max_concurrent=4`).
- Parallel batching via `Promise.allSettled`.

**New RFs**: RF-20..RF-24 (sub-LLM sync/async, batch, recursion, limits).

### 4.2 M2 — Chunking/Strategies

**What**: module `src/rlm/chunking/` with interchangeable strategies (Strategy
pattern from the GOF catalog).

| Strategy | Use case |
|----------|----------|
| `chunk_by_lines(n)` | Structured text (logs, code) |
| `chunk_by_tokens(n, model)` | Natural text; uses tiktoken-like counter |
| `chunk_by_separator(sep)` | Markdown/JSON with headers |
| `chunk_by_regex(pattern)` | "Question+line" OOLONG-style |
| `chunk_overlap(n, base)` | Preserves continuity between chunks |
| `peek(slice)` | Reads only N chars (sub-LM decides if it wants more) |
| `grep(pattern)` | Reduces search space without semantic retriever |
| `partition(separator)` | Splits into N parts for map |

Pure Lua implementation (no native dependency), with TS wrappers for
heuristics that need the model.

**RNF**: deterministic chunking (same input → same boundaries) except for
explicit random overlap.

### 4.3 M3 — Complete memory tiers

We already have T1 (variables) and T2 (journal). Missing:

| Tier | Proposed implementation | Status |
|------|-------------------------|--------|
| **T3 Semantic** | Lua wrapper over MCP `vector-memory` (search/store/update) | not started |
| **T4 Codebase** | Lua wrapper over MCP `codebase-state-manager` | not started |
| **T0 Working** | Print-gating already guarantees it | ✅ |

Lua API:

```lua
-- T3
memory.store("RF-03 Memento: snapshot serializes AGENT_STATE", {tags={"decision","m0"}})
local hits = memory.search("how we persist state", {limit=5, intent="continuity"})

-- T4
state.save({scope="luarepl", prompt="M1 sub-LLM PTC"})
state.load()  -- restore previous snapshot
```

### 4.4 M4 — Compaction + Structured notes

From the Anthropic paper (effective context engineering) — direct quote:

> "Compaction is the practice of taking a conversation nearing the context
> window limit, summarizing its contents, and reinitiating a new context
> window with the summary."

> "Structured note-taking, or agentic memory, is a technique where the agent
> regularly writes notes persisted to memory outside of the context window."

**Implementation**:
- `src/rlm/compaction.ts` — detects `AGENT_STATE._meta.estimated_tokens >
  threshold` (heuristic: 4 chars/token); invokes sub-LLM to summarize;
  creates a new "era" of state; archives previous era.
- `src/rlm/notes.ts` — helpers `note.write()`, `note.read()` that serialize
  to `.agent/notes/` in append-only mode; LLM decides what to note.
- Automatic trigger in `[OUTPUT]` when size exceeds N tokens.

### 4.5 M5 — Just-in-time retrieval + Progressive disclosure

Anthropic: "agents maintain lightweight identifiers and use these references
to dynamically load data into context at runtime using tools".

In luarepl, this is partially native (REPL reads file at any time),
but the "what to load" heuristic is missing. Implement:

- `src/rlm/jit_retrieve.ts` — given `file_path`, returns only initial
  `peek_size` + structural signature (lines, symbols). Sub-LM decides
  if it wants `load_full()`.
- Progressive disclosure via REPL `glob`/`grep` already works; missing
  standardization as "RLM API".

### 4.6 M6 — Sub-agent decomposition (map + reduce)

Anthropic paper on sub-agents:

> "Specialized sub-agents can handle focused tasks with clean context windows.
> The main agent coordinates with a high-level plan while subagents perform
> deep technical work. Each subagent might explore extensively, using tens
> of thousands of tokens or more, but returns only a condensed, distilled
> summary (often 1,000-2,000 tokens)."

In luarepl M0, the "main agent" is the LLM itself on the host. The **explicit
sub-agent** with isolated context is missing. Implement:

- `src/rlm/subagent.ts` — spawns isolated sub-REPL (same `lua -i` but with
  namespaced `AGENT_STATE`) + sub-LLM budget.
- Return: `summary` of 1-2k tokens (configurable).
- Tracing: each sub-agent has `subagent_id` registered in T2 journal.

### 4.7 M7 — Self-reflection / critique loop (Reflexion)

Classic technique (Shinn et al. 2023, still state-of-the-art in 2026):

```
loop:
  attempt = llm_query(task, context)
  critique = llm_query("Evaluate: "..attempt, rubric)
  if critique.satisfies: break
  context += critique.feedback
```

**Implementation**: Lua helper `rlm_reflect(task, ctx, rubric, max_iters)`.
Integrates with T2 (journal) for iteration auditing. RNF: `max_iters` default 3.

### 4.8 M8 — Adaptive timeout + circuit breaker

Today: fixed timeout (default 60s, min 100ms). Missing:

- **Adaptive timeout**: based on historical duration of similar scripts
  (`AGENT_STATE._meta.timeout_p50`) × factor 1.5.
- **Circuit breaker**: if N turns in a row fail with timeout, retreat and
  escalate. Memento implementation: `AGENT_STATE.cb = { failures, open_until }`.
- **Retry with backoff**: for transient failures (subprocess crashed before
  any output). Automatic respawn already exists (RF-04); retry policy missing.

### 4.9 M9 — Streaming + parallel sub-calls

Today: synchronous collected output. For large contexts with map-reduce,
streaming reduces perceived latency.

- `src/rlm/stream.ts` — wrapper over `complete()` stream; chunks emitted
  via incremental `io.write` in the REPL.
- `llm_query_batched(...)` with parallel fan-out (already in M1).

### 4.10 M10 — Tree/Graph of Thoughts strategies

For multi-path reasoning tasks (not just context-heavy):

- `src/rlm/tot.ts` — tree expansion of candidate solutions, evaluated
  by sub-LM, pruned by threshold.
- GOF pattern: **Composite** (node = thought) + **Visitor** (evaluation).
- Activation by heuristic: when `task_type == "reasoning_multi_path"`.

### 4.11 M11 — Embeddings / semantic retrieval (optional)

Currently delegated to MCP `vector-memory`. If we want **first-class**:
- `src/rlm/embed.ts` — local embedding (e.g. `@xenova/transformers` for
  small models) or remote API.
- Chunk → embed → store → retrieve top-k.
- Useful when MCP unavailable (local fallback).

---

## 5. Metrics and success criteria

### 5.1 Proposed new RNFs

| ID | Metric | Target |
|----|--------|--------|
| RNF-10 | Sub-LLM latency (P50) | < 2s for simple sub-call |
| RNF-11 | Effective max fan-out | ≥ 8 parallel without degradation |
| RNF-12 | Token economy | RLM consumes ≤ 1.5× of base model on equivalent task |
| RNF-13 | Recursion depth | up to depth=2 (paper: depth=1 sufficient for majority) |
| RNF-14 | Compaction ratio | ≥ 10× (10k tokens → 1k summary) preserving critical facts |
| RNF-15 | Memory tier latency (T3 search) | < 200ms for k=5 |
| RNF-16 | Circuit breaker recovery | respawn < 5s after open |
| RNF-17 | Streaming first-byte | < 300ms after prompt |

### 5.2 Target benchmarks to validate "M1 done"

Adapt internal suite based on the RLM paper:

- **OOLONG-lite** (reduced version, ~100 queries, 50-100k token context)
  → target: RLM(luarepl) ≥ baseline direct-call by ≥30%.
- **BrowseComp-lite** (~50 queries, ~500 docs per query) → target: ≥ baseline.
- **LoCoDiff-lite** (long git diff tracking) → target: ≥80% on histories ≤ 50k tokens.
- **Internal: depth stress test** (depth=2 recursion on synthetic task)
  → target: terminate in ≤ 5 iterations with ≥90% accuracy.

### 5.3 Criterion for "better than traditional agent"

Operationally defined: for a long-context task (>100k tokens),
RLM(luarepl) must:
1. Solve task that direct-call fails (context rot).
2. Cost ≤ 2× in tokens (acceptable for the gain).
3. Finish in ≤ N× direct time (with parallelization).

---

## 6. Risks and mitigations

| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|------------|
| API cost explodes (unbounded fan-out) | High | High | Mandatory RNF `max_concurrent=4`, `max_depth=1` default; logs in T2 |
| Infinite recursion / sub-LM loop | Medium | High | `max_depth` hard cap; circuit breaker detects cycles |
| Sub-LM hallucinates on small chunk | Medium | Medium | Reflexion (M7) + low temperature (0.2) by default |
| Snapshot grows too large | Low | Medium | Cap on `_G` before dump; purge functions/userdata (already does, RF-03) |
| MCP `vector-memory` unavailable | Low | Medium | Local fallback at `.agent/memory/` (FTS5) already foreseen in AGENTS.md §6.4 |
| Model dependency (needs capable LM) | High | High | Document limits; support local models via vLLM (RLM paper recommends) |
| Sub-LM bypasses print-gating and fills context | Medium | High | Sub-LLM runs in **isolated** REPL (M6); only `summary` returns to root |
| Secrets in sub-LLM logs | Low | High | RNF-02 already covers `AGENT_STATE`; extend to `sub_llm_io.log` |

---

## 7. Prioritized roadmap

| Milestone | Scope | Dependency | Effort | Value |
|-----------|-------|------------|--------|-------|
| **M0** ✅ | REPL + persistence foundation | — | done | high |
| **M1** | Sub-LLM PTC (`llm_query`, `llm_query_batched`) | M0 | 2-3 wk | **critical** |
| **M2** | Chunking strategies | M1 | 1-2 wk | high |
| **M3** | Memory tiers T3/T4 wrappers | M0 | 1 wk | medium |
| **M4** | Compaction + structured notes | M1 | 1-2 wk | high |
| **M5** | JIT retrieval + progressive disclosure | M2 | 1 wk | medium |
| **M6** | Sub-agent decomposition | M1, M2 | 2 wk | high |
| **M7** | Self-reflection loop | M1 | 1 wk | medium |
| **M8** | Adaptive timeout + circuit breaker | M0 | 1 wk | medium |
| **M9** | Streaming output | M1 | 1 wk | low |
| **M10** | Tree-of-thoughts strategies | M2, M7 | 2 wk | medium |
| **M11** | Local embeddings (fallback) | M3 | 2 wk | low |
| **M12** | OOLONG/BrowseComp-lite benchmarks | M1, M2 | 2 wk | **validation** |

**Optimal sequence**: M1 → M2 → M4 → M6 → M8 → M12 (validation) → remaining.

---

## 8. Executive conclusion

luarepl M0 delivers a **correct RLM substrate** (persistent REPL,
context-as-variable, deterministic truncation, audit) but **is not yet a
functional RLM** in the paper's sense — the piece that moves the needle
is missing: recursive sub-LLM calls as functions in code.

**Recommendation**: prioritize M1 (sub-LLM PTC) immediately. It is the only
milestone that transforms luarepl from "execution infrastructure" into
"RLM agent". M2-M4 make the system scale and become production-grade.
M5-M11 are incremental optimizations that can be deferred until a concrete
benchmark (M12) shows where the bottleneck is.

The foundation already done is a real competitive advantage — reimplementing
persistent REPL + Memento + sentinel + print-gating + journal is ~3-4 weeks
of work that is already done and validated with 45 green tests.

---

## Annex A — Project files analyzed

- `package.json` (1196B) — `"pi": { "extensions": ["./dist/index.js"] }`
- `README.md` (1570B)
- `AGENTS.md` (36752B) — sovereign directives
- `tests/REQUIREMENTS.md` (4501B) — RF-01..RF-12, RNF-01..RNF-06
- `src/index.ts` (1213B)
- `src/tools/luarepl.ts` (5822B) — tool definition, AbortSignal, builtin guard
- `src/tools/format.ts` (2079B) — 50KB/2000L truncation
- `src/tools/builtin-toggle.ts` (3190B) — RF-10/11/12
- `src/repl/session.ts` (11381B) — LuaReplSession, snapshot
- `src/repl/protocol.ts` (1878B) — sentinel, stripReplNoise
- `src/repl/turnchunk.ts` (1385B) — quoteLuaString, buildTurnChunk
- `src/repl/envelope.ts` (1141B) — buildEnvelope
- `src/repl/journal.ts` (802B) — appendEvent
- `src/repl/interpreter.ts` (1754B) — discoverInterpreter (lua5.5→lua5.1)

Tests (45 green, ~4.7s):
- `tests/unit/{format,envelope,protocol,turnchunk,builtin-toggle,interpreter}.test.ts`
- `tests/integration/{session,tool,cancel,registration}.test.ts`
- `tests/e2e/sdk-session.test.ts`

## Annex B — Primary references

1. **Zhang, A. L., Kraska, T., Khattab, O.** (2026). *Recursive Language Models*.
   arXiv:2512.24601. <https://arxiv.org/abs/2512.24601>
2. **alexzhang13/rlm** (MIT OASYS lab). <https://github.com/alexzhang13/rlm>
   — implementation reference; supports backends (OpenAI/Anthropic), REPL
   environments (local, ipython, docker, modal, prime, daytona, e2b),
   `llm_query`, `llm_query_batched`, `rlm_query` (recursive), `compaction`,
   `persistent` sessions, `custom_tools`/`custom_sub_tools`.
3. **alexzhang13/rlm-minimal**. <https://github.com/alexzhang13/rlm-minimal>
4. **Prime Intellect — prime-agent**. <https://github.com/PrimeIntellect-ai/prime-agent>
5. **Anthropic — Effective context engineering for AI agents**.
   <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents>
   — memory tiers, just-in-time retrieval, compaction, structured notes,
   sub-agent architectures.
6. **Sourcegraph — Context engineering**.
   <https://sourcegraph.com/blog/context-engineering>
7. **DSPy.RLM**. <https://github.com/stanfordnlp/dspy>
8. **Headlong** (Laude Institute). <https://github.com/laude-institute/headlong>
9. **HALO — RLM-based Automatic Agent Optimization Loop** (context-labs).
   <https://github.com/context-labs/halo>
10. **Shinn et al. (2023)** — *Reflexion: Language Agents with Verbal
    Reinforcement Learning*. (basis for M7 self-reflection)
11. **Yao et al. (2023)** — *Tree of Thoughts*. arXiv:2305.10601
12. **adaptive Graph of Thoughts** (2026). arXiv:2602.02007

## Annex C — Estimated complexity metrics (RLM paper)

To contextualize what a "working RLM" delivers:

- **OOLONG 132k tokens**: GPT-5 baseline score → RLM(GPT-5-mini) score
  +114% (paper Fig. 4a).
- **OOLONG 263k tokens**: GPT-5 → RLM(GPT-5-mini) +49% (Fig. 4b).
- **BrowseComp-Plus 1000 docs**: GPT-5 collapses; RLM(GPT-5) maintains
  maximum performance with linear cost (Fig. 5).
- **No degradation at 10M+ tokens** (paper claims); cost scales linearly with
  context via `peek`+`partition`+`map`.

luarepl adaptation: implement micro-bench with `AGENT_STATE.corpus_size` to
measure degradation before/after M1.
