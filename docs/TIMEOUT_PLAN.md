# Narrative timeout plan — making `[SITUATION]` and `[REFLECTION]` survive the window

> Status: proposal (2026-11-10), revised after the owner's decision of the same day (narrative ceiling
> 20 s → 60 s, plus a per-call backoff ladder). Owner: @einar.
> Scope: the polyrepl narrative pipeline (one turn → `[CONTEXT]`, `[SITUATION]`, `[REFLECTION]`).
> Note (corrected 2026-11-10, audit F-05): `.gitignore` matches `docs/*`, yet **seven** files under `docs/`
> are already tracked (`CONTINUATION.md`, `MCP.md`, `PENDENCIES.md`, `HELPERS_*`, …) while
> `docs/TIMEOUT_PLAN.md` itself is **not** (`jj file list docs/TIMEOUT_PLAN.md` → no match). Versioning this
> plan needs an explicit `jj file track`, not the blanket claim that `docs/` is unversioned. See P0 in §7.
> Revision 2026-11-10 (failsafe audit 2, `docs/TIMEOUT_PLAN_AUDIT.md`, plan sha `c612dabd5e67`): owner rulings
> applied — **rung 1 = 10 s everywhere** (the 12 s variant is withdrawn); **the 60 000 ms ceiling applies to
> unlabelled turns only** (no floor on a labelled grant). Audit patches AP-01..AP-17 folded in; the audit's
> own ids are written `AP-nn`/`AF-nn` here so they never collide with this plan's earlier `P-nn`/`F-nn`.

---

## 1. Problem

`[SITUATION]` and `[REFLECTION]` degrade on **100%** of turns with

```
NARRATIVE_DEADLINE_EXCEEDED: situation.query
NARRATIVE_DEADLINE_EXCEEDED: reflection.query
```

Baseline measured in this repository (first-party evidence):

| Observation | Value |
|---|---|
| `[SITUATION]` degraded | 6 / 6 observed turns |
| `[REFLECTION]` degraded | 6 / 6 observed turns |
| `[CONTEXT]` merged narrative present | 2 / 6 (other turns: “context merge failed — showing current action only”) |
| Journal `context_write_skipped: narrative budget exceeded` | 2 / 2 inspected turns |
| Learning lane | `clusters de ambiente: 0`, `k_max 0`, “situação degradada” |
| Narrative token ceiling honoured by the provider | **No** — 1709 estimated tokens returned under a 1024-token ceiling |

### 1.1 Root cause, three layers

**Layer 1 — the window is spent first-come-first-served.**
One wall-clock window (20 s, `NARRATIVE_TOTAL_MAX_MS`) is shared by every narrative phase. The context
chain (`specific` → `merge`) is *sequential* and the `[SITUATION]` phase runs *behind* it
(`src/repl/learner-pipeline.ts`). A chain that spends the window leaves the situation with nothing to run
on: the call is rejected **before it starts**.

**Layer 2 — the provider ignores the token and thinking budgets we send.**
`src/rlm/backend.ts` sends four vocabularies (`thinkingEnabled`, `thinkingBudgetTokens`,
`reasoningEffort`, `thinkingBudgets`). The provider honours none of them: measured deliberation is
~900–1700 tokens per narrative call, the returned answer exceeds the requested ceiling (1709 tokens under
a 1024-token ceiling), and the first answer is therefore usually *reasoning-only* (`content:null` plus
the deliberation). The escalation retry exists precisely because of this — and it was asking for **twice**
the phase ceiling (3072 tokens ≈ 20–30 s), starting at t≈18.9 s, i.e. it was scheduled where it could
never succeed.

**Layer 3 — the 20 s ceiling cannot hold the product’s own call graph.**
With a provider floor of ~1–5 s per call and ~100 tok/s effective prose rate, one narrative call costs
~7–12 s. The graph needs 3 calls on the critical path (`specific` → `merge` → `situation`) plus the
reflection in parallel. 3 × 9 s ≈ 27 s > 20 s. No scheduling trick fits 27 s of provider work into a
20 s ceiling; the work itself must shrink, be cached, or be paid for with a faster provider.

### 1.2 The incident, minute by minute

`.agent/events.log`, turn of 2026-11-10 14:41:36 (shared window = 20 s → expires 14:41:56.055):

```
14:41:36.055  sub-1  context specific   11 242 ms   1709 tok-est
14:41:36.090  sub-2  reflection         18 835 ms    292 tok-est   (reasoning-only)
14:41:47.298  sub-3  context merge       8 767 ms    948 tok-est
14:41:54.926  sub-4  escalation retry     1 140 ms     30 tok-est
14:41:56.055  <-- the shared window expires
14:41:56.058  context_write_skipped: "narrative budget exceeded"
14:41:56.058  situation  -> NARRATIVE_DEADLINE_EXCEEDED: situation.query
14:41:56.066  sub-5  aborted after 0 ms  -> NARRATIVE_DEADLINE_EXCEEDED: reflection.query
```

The previous turn (14:41:04) shows the same shape with a different ordering — the failure is structural,
not a one-off.

---

## 2. Constraints (what the solution may not break)

| Constraint | Source | Note |
|---|---|---|
| Narrative budget ceiling — **60 000 ms, whole turn** (owner decision, 2026-11-10) | `RNF-SF-01` (amended, §8) | the *narrative* window is derived: `min(configured, 60 000 − script − 500)`; the ladder runs **inside** it (§5.1) |
| Per-call limit + **two backoffs 10 s → 15 s → 25 s** for **every** narrative sub-LLM call (owner decision, 2026-11-10) | this plan §5.3 | rungs 2–3 disable reasoning; every rung is subordinate to its phase lease **and** to the turn’s effective ceiling |
| Turn ceiling 60 000 ms | `TURN_CEILING_MS` | the turn is the unit: script + narrative + 500 ms finalization reserve ≤ 60 s ⇒ the narrative window is what the script left (§5.1) |
| **Unlabelled turn ⇒ hard 60 s; labelled turn ⇒ the main agent’s timeout** (owner ruling, 2026-11-10) | this plan §5.6 | the agent inserts a **timeout-tolerance label** when it judges the script may time out; the label raises the ceiling to what the caller granted, and is visible in the envelope + journal |
| **The script timeout is NOT bounded by the turn ceiling** — measured defaults: 120 000 ms (`jsrepl.ts:165`, `luarepl.ts:155`, `pyrepl.ts:166`), 60 000 Julia, 30 000 SBCL, 10 000 shell (`polyrepl.ts:585` passes 1 200 000 ms to `serializeSession` — the **queue** wait, not a script timeout; AP-09) | `src/tools/*.ts` | a “60 s turn” is only a *narrative* ceiling today: the script runs first and may consume two minutes. Closing this gap is a **blocking precondition** of invariant 9 — see `PRE-1` (§7) |
| **No work crosses a turn boundary** (owner ruling, 2026-11-10) | this plan §5.2 | a phase that exhausted its ladder is answered with its fallback in that turn and the work is **dropped**, never queued |
| Turn ceiling 60 s; host-call path ≈ 59.5 s | `TURN_CEILING_MS`, `HOST_CALL_CEILING_MS` | script-level `llm_query`/`rlm_query` |
| `[SITUATION]` input = **`[CONTEXT]` of turn N−1 + the script of turn N, no output** (turn 0: the script only) | owner decision, 2026-11-10 (§8 Amendment C) | **amends** `RF-2003`/`RF-2004` and `tests/integration/jsrepl-context.test.ts`; the situation no longer depends on the chain **at all** |
| Bounded narrative call carries a thinking budget; reasoning-only answer is retried once with reasoning disabled | `RF-NARR-BUDGET-02`, `RF-NARR-BUDGET-05`, `RF-NARR-VAL-06` | rung 1 carries the budget; rungs 2–3 disable reasoning (Amendment A, §8) |
| **Every `[REFLECTION]` sub-section reads `[INPUT]` only, except `[reinforcement]` = `[INPUT]` + `[OUTPUT]`** (owner ruling, 2026-11-10) | this plan §5.5 | makes the prose stage pre-script and the verdict the only post-script part of the section |
| Reflection phase cap ∈ [15 s, 20 s] | `RNF-NARR-LAT-01` | asserted by `tests/unit/narrative-latency-budget.test.ts` |
| Token-capacity invariant `2*CONTEXT + SITUATION ≤ 3600` | `RNF-NARR-LAT-03` | a token *proxy* for a time budget — see §4.1 |
| Zero runtime dependencies; Bun/Vitest toolchain | `package.json` | the plan adds none |
| Authored artifacts in American English | `AGENTS.md` Restriction 13 | this document |

---

## 3. External evidence (the failure class is an industry-wide bug)

| Source | What it shows |
|---|---|
| [hermes-agent #20576](https://github.com/NousResearch/hermes-agent/issues/20576) | a thinking-budget control that is never sent on the wire → runaway reasoning consumes `max_tokens` → **empty content**, silently |
| [goose #11142](https://github.com/aaif-goose/goose/issues/11142) | reasoning tokens and content tokens share `max_tokens` → **0 content tokens**, no error, no warning |
| [omlx #4574](https://github.cnmirror.space/jundot/omlx/issues/4574) | `thinking_budget` silently dropped → reasoning runs until `max_tokens` |
| [OmniRoute #17971](https://github.com/cheaper-inference/OmniRoute/pull/18212) | an injected `max_tokens` ceiling is treated as a hard ceiling upstream and truncates output at exactly that number |
| [NVIDIA NIM — Thinking Budget Control](https://docs.nvidia.com/nim/large-language-models/latest/thinking-budget-control.html) | the reliable remedy is **server-side** (a logits processor that forces an early exit) — not available in polyrepl’s provider path |
| [EgoistAI — LLM Timeout Budget Propagation](https://egoistai.com/articles/llm-timeout-budget-propagation/) | one shared absolute deadline; each component **reserves** time and **refuses to start work it cannot plausibly finish** |
| [keel — Budgets and cancellation](https://www.keelcore.dev/docs/harness/budgets-and-cancellation) | delegation creates a child **grant**, never a fresh allowance |
| [AEL — Budgets, retries and validation](https://docs.ael.openeng.ai/agents/budgets-retries-validation) | one budget per operation; retries draw on it, so nested retries cannot multiply cost |
| [Continuous Agentic — cascading deadline propagation](https://continuousagentic.com/posts/task-timeout-budgets-and-cascading-deadline-propagation-in-agent-pipelines) | one monotonic deadline, leased per stage, not four pools that happen to overlap |
| [Providia — concurrency and hedging](https://providia.app/learn/llm-cost-and-performance-optimization/concurrency-hedging-and-tail-latency) | independent calls run together (sum vs max); bound parallelism with a semaphore and a deadline |

**Transfer to polyrepl:** the provider-side reasoning control is unreliable *by industry experience*; the
client-side remedy that always works is to **disable reasoning on the wire** or to **bound the work in
time**. polyrepl currently relies on the unreliable control (Layer 2) and on an unbounded shared window
(Layer 1) — both are exactly the anti-patterns the literature names.

---

## 4. Options

### 4.1 Option table

| # | Option | Impact | Cost | Contract impact | Risk |
|---|---|---|---|---|---|
| **A** | Narrative calls run with reasoning **disabled on the wire** (`noThinking`) | very high — removes the deliberation (5–19 s → 5–9 s) and usually the escalation | 1 line + 2 test amendments | **amends** `RF-NARR-BUDGET-02`, `RF-NARR-BUDGET-05`, `RF-NARR-VAL-06` | prose quality may drop (D5) |
| **B** | Raise the narrative ceiling to 60 s | high | 1 constant | **amends** `RNF-SF-01` (and `RNF-NARR-LAT-03`) | ✅ **ratified by the owner (2026-11-10)** — the budget covers the whole ladder inside one turn (§5.3) |
| **C** | Drop the context merge (2 calls → 1) | high | medium | changes context semantics; risks `RF-2001-AT` | the stored “specific” body changes meaning |
| **D** | Situation moves off the turn (background, like the recommended-actions lane) | high | medium | pairs the *fresh* env vector with the *previous* situation prose | mispairs the learning index; visible staleness |
| **E** | Situation reads the **previous** turn’s `[CONTEXT]` + the current script (no output) — owner decision, superseding the “overlap and refresh” draft | very high — removes the situation from the chain **and** from the post-script path altogether | medium | **amends** `RF-2003`, `RF-2004`, `jsrepl-context.test.ts` (§8 Amendment C) | the environment reading carries a one-turn-old narrative; declared as the section’s source |
| **F** | Situation **cache** keyed by environment fingerprint | high in the steady state | low–medium | none | a stale environment reading if the fingerprint is incomplete |
| **G** | Use a **cheaper model** for the narrative phases (the reflection keeps the main model) | very high if the host exposes one | probe + plumbing | none | the registry may expose only the active model |
| **H** | Per-phase **caps** (leases) inside the one window | high (removes the structural starvation) | low | none (`RNF-SF-01` stays literal: the window remains 20 s) | a phase may degrade alone |
| **I** | Typed **degradation causes** + a quality ladder (model / stale-model / deterministic / omitted) | medium (honesty + diagnosability) | low | reinforces `RF-NARR-TRUNC-01..04` | none |
| **J** | Journal enrichment (`stopReason`, provider usage, options sent) | medium (makes the next incident one query) | low | none | none |
| **K** | Re-derive the token invariant from measured latency | medium (contract coherence) | low | **amends** `RNF-NARR-LAT-03` | the invariant currently *proves* a fit that the journal disproves |
| **L** | Server-side thinking limiter | very high | provider change | none | not available in this provider path |
| **M** | **Per-call ladder with two backoffs** (owner decision): 10 s → 15 s → 25 s for every narrative sub-LLM call, phases invoked in parallel | high — every phase gets a bounded, escalating retry instead of one all-or-nothing attempt | low–medium | **amends** `RF-NARR-BUDGET-02/05` + `RF-NARR-VAL-06` (rungs 2+ disable reasoning) | feasible only because the ceiling rose to 60 s (§4.3); rung 1 at 10 s sits under the measured p50, so the ladder is expected to escalate often — calibration risk registered in §11 |
| **N** | **Mandatory first-pass “compressor” sub-LLM** (owner proposal): an exclusive sub-LLM that runs before all the others and whose only job is to synthesize/compress the prompts and contexts they receive | the *function* is right (today every phase re-reads the same raw evidence: `tokensInEst` ≈ 1 300–1 800 per call, read 2–3× per turn) | tier 0 (deterministic digest): free, no model, no latency | none | none for tier 0/1; **net-negative** as specified —: a mandatory serial model call adds its own floor + deliberation to EVERY turn (+1–5 s, up to 50 s with the ladder) to save a fraction of the duplicated prefill, and it can fail (reasoning-only) before helping — it also re-creates the serialization pathology the incident exposed (§5.5) |

### 4.2 The decisive arithmetic (why H+E+F alone are not enough)

With the measured provider (floor 1–5 s, ~100 tok/s effective):

```
one prose call ≈ floor + 768/100 ≈ 7–12 s
critical path today = specific + merge + situation ≈ 21–36 s  >  20 s ceiling
```

⇒ With *this* provider, a 3-call sequential narrative **cannot** fit in 20 s. The viable combinations are:

* **overlap** (E) → critical path = 2 sequential calls + 1 parallel ≈ 14–24 s (fits in the warm case),
* **cache** (F) → the situation call disappears in the steady state → 2 sequential calls ≈ 14–24 s,
* **cheaper reasoning** (A/G) → 1.5–6 s per call → 3 calls fit,
* **a bigger ceiling** (B) → always fits, costs the user latency.

⇒ The plan therefore has two layers: **make the schedule correct and honest** (H, E, F, I, J, M — no
contract change beyond the ladder's wording), and **buy back the missing latency** with the cheapest
instrument the measurement reveals (A or G; or ratify a new ceiling, B/K).

### 4.3 The backoff ladder, arithmetic

The owner's ladder is `10 s → 15 s → 25 s` per call. Three measured facts decide its final shape:

| Fact | Consequence |
|---|---|
| The rungs sum to **50 s** | they fit a 60 s turn only because the phases overlap ⇒ the turn pays the **max over phases**, never the sum; a phase that cannot pay a rung degrades instead of starting it |
| The p50 of a legitimate prose call is **9–12 s** (journal: 8 018 / 8 767 / 11 994 ms) | a 10 s rung 1 sits **at the median**, so roughly half of the legitimate calls escalate to rung 2 — accepted by the owner (ruling 2026-11-10: **rung 1 = 10 s**; the 12 s variant earlier revisions carried is withdrawn, AP-01). Escalation stays cheap because rungs 2–3 disable reasoning and because the situation and the reflection prose no longer sit on the post-script path (§5.5) |
| A cut reasoning call yields **no** reasoning-only signal (it is an abort, not an answer) and its generated reasoning is billed and discarded | a timeout is the most expensive way to fail ⇒ rungs 2+ must **disable reasoning**, which fixes the *reasoning-only* failure (today’s killer of `[REFLECTION]`) in the same request |

⇒ The ladder is adopted as **rung 1 = 10 s with reasoning on; rung 2 = 15 s with reasoning off; rung 3 = 25 s
with reasoning off** — for every narrative sub-LLM call (situation, reflection A, reflection B, context
specific, context merge, and the conditional digest condensation — **six** call kinds, so the worst case is
18 calls per turn, `A11`), each rung drawn from its **phase ladder budget** (§5.3), subordinate to its phase
lease **and** to the turn’s effective ceiling; anything that does not fit is answered with the deterministic
fallback in that same turn.

---

## 5. Target architecture

### 5.1 One turn, one budget — nothing crosses the turn boundary (owner ruling, 2026-11-10)

> “A timeout in turn N that already exceeded the backoff ladder cannot be carried into turn N+1:
> that creates a cascading delay.”

```
 TURN N — one envelope, self-contained — CEILING = 60 000 ms, or the caller’s timeout when LABELLED
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ t = 0  ┬─ script execution            (variable: 10 ms … tens of seconds)     │
 │        ├─ [SITUATION]  ← [CONTEXT] of N−1 + script  (no output)              │
 │        └─ [REFLECTION] stage A  ← script only                                │
 │ ───────────── narrative window = ceiling − script − 500 ms reserve ──────────│
 │ tier-0 digest (output part, 0 ms)                                            │
 │        ┬─ context chain  specific → merge  ← script + output                 │
 │        └─ [REFLECTION] stage B  [reinforcement] [score:±N]  ← script+output  │
 │      └──── every call runs the ladder 10 → 15 → 25 s, bounded by its lease ──┘
 │ hard stop at the ceiling ⇒ deterministic section + ONE typed cause           │
 │ finalization reserve 500 ms                                                  │
 └──────────────────────────────────────────────────────────────────────────────┘
        dropped, NOT queued. Turn N+1 recomputes from scratch.
```

**Two ceilings, one rule** (owner ruling, 2026-11-10):

| Turn | Ceiling | Meaning |
|---|---|---|
| **unlabelled** (the default) | **60 000 ms** hard, no exception | the turn must return inside one minute, whatever the script did |
| **labelled** (`timeout_tolerance: true` in the tool payload) | the timeout the **main agent** granted the call | the agent declared that this script may time out; the turn may use the whole grant |

Both are resolved by the same derivation, only the ceiling changes:
`narrativeEffectiveBudgetMs(configured, elapsed) = min(configured, ceiling − elapsed −
NARRATIVE_FINALIZATION_RESERVE_MS)`.

**The 60 s is the ceiling of the WHOLE turn, not a narrative budget.** Consequences:

- a turn whose script ran 50 s has a ~9.5 s narrative window ⇒ the phases refuse rungs they cannot pay and
  degrade deterministically, and the turn still returns inside its ceiling;
- a turn whose script ran 55 s has a ~4.5 s window ⇒ below the provider floor ⇒ every phase degrades
  immediately with cause `budget`, no call is made, no time is wasted;
- therefore **the narrative never extends the turn**: it can only use what the script left.

**Enforcement gap (F-02, measured 2026-11-10).** The deadline only *sizes* the narrative — it never aborts
the script. Every backend's script default is 120 000 ms (`jsrepl.ts:165`, `luarepl.ts:155`,
`pyrepl.ts:166`), so an **unlabelled** turn can spend two minutes before the narrative is computed at all
(`polyrepl.ts:585` passes 1 200 000 ms to `serializeSession` — the **queue** wait, not the script; that wait
precedes `turnEntryMs`, so the ceiling clock never sees it and the caller can observe a turn far longer than
the ceiling with every invariant green — AP-09; `I1` records `queueWaitMs`). Invariant 9 and `A15` therefore
require a **script-level deadline** — the turn's remaining budget must be passed into `session.execute`,
not merely subtracted afterwards. `PRE-1` (§7) specifies it; it is a **public-contract change** (AGENTS.md
§8 level 0): the documented 120 000 ms default no longer applies to an unlabelled turn.

**Reserve mismatch (F-03, measured 2026-11-10).** `NARRATIVE_FINALIZATION_RESERVE_MS = 500`, but the
post-script work it must cover includes `persistSnapshotSafe`, bounded at `min(timeoutMs, 5 000)`
(`src/tools/jsrepl.ts:97`). The reserve is 10× smaller than the work behind it, so the turn can overrun its
ceiling from below even when the narrative fits. `PRE-2` (§7) budgets it: the reserve becomes
`500 + min(5 000, remaining)` and the same bound is passed to `persistSnapshot` and `writeContext`; `A9` is
asserted with a 5 s fake snapshot (AP-13).

There is **no background lane and no cross-turn queue**. A phase that exhausted its ladder in turn N is
answered with its deterministic fallback **in turn N**, and the work is **discarded**. Turn N+1 starts
with a full budget and recomputes — recomputation is not carrying: it needs no state from turn N, so it
cannot accumulate debt.

### 5.2 Why the carried-over design was rejected

The earlier draft moved the rungs beyond the first into a background lane that published in the next turn.
That is rejected for three reasons, in ascending order of severity:

1. **Staleness** — a payload produced after the turn ended describes a narrative the agent has already
   left behind; publishing it as the current section is a lie the envelope cannot afford.
2. **Pair-index corruption** — the learning lane pairs `(env, action, score)` **per turn** (`RF-2004`); a
   payload from turn N published in turn N+1 pairs the wrong action with the wrong environment.
3. **Cascade** — this is the decisive one: carried work *shrinks the next turn’s budget*. A turn that
   starts with pending jobs spends its budget on them, times out again, and queues more. The steady state
   is **every turn starving**, i.e. exactly the failure this plan exists to remove — rebuilt as a feature.

⇒ Invariant: **a turn never inherits work from another turn.** The only things that persist across turns
are *cache entries* (pure functions of the current inputs, invalidated by fingerprint) and *durable
history* (`[CONTEXT]` general, the situation file, the learning payloads) — data, never pending work.

### 5.3 The ladder (owner decision, 2026-11-10 — entirely inline)

| Rung | Per-call limit | Reasoning | Advance trigger |
|---|---|---|---|
| 1 | 10 s | on (today’s request) | timeout **or** a reasoning-only answer |
| 2 | 15 s | **off** (`noThinking`) — the whole ceiling becomes answer room, so the body fits without a second escalation | timeout **or** a reasoning-only answer |
| 3 | 25 s | off | timeout ⇒ typed degradation in this turn, no further rung |

The ladder applies to **every narrative sub-LLM call** (owner ruling): situation, reflection stage A,
reflection stage B, context specific, context merge, and the conditional digest condensation. The host-call
path (`llm_query`/`rlm_query` from inside a script) keeps its own aggregate budget and is **out of scope**.

**Rung 1 is 10 s — one normative value (AP-01, owner ruling 2026-11-10).** The 12 s variant that earlier
revisions carried in §4.3/§5.3/§6/§8 is withdrawn. Normative constants:

| Constant | Value | Note |
|---|---|---|
| `NARRATIVE_RUNG_MS` | `[10_000, 15_000, 25_000]` | per call, in order |
| `NARRATIVE_RUNG_THINKING` | `[on, off, off]` | rung 1 carries `thinkingBudgetTokens`; rungs 2–3 send `noThinking` |
| rung-1 calibration | p50 9–12 s ⇒ ≈ half of the legitimate calls escalate | accepted; `P7` re-measures, and only an owner re-ruling changes the constant |

**Lease reconciliation — blocking (F-01).** The ladder cannot coexist with the landed leases as they
stand: `REFLECTION_PHASE_CAP_MS = 16 000` and `SITUATION_PHASE_CAP_MS = 8 000`
(`src/repl/learner-pipeline.ts:184,192`) already sum to 24 000 ms inside a **20 000 ms** window, and
`contextChainBudgetMs(20 000) = 12 000` for TWO sequential calls whose measured p50 is 11 242 + 8 767 ms.
Under today's budget the chain pays rung 1 and is then refused rung 2 — the ladder collapses to one rung.
Resolve in this order and record which branch was taken:

1. **`I6` before `I7`.** `narrativeTotalMs()` clamps to `[1 000, 20 000]` (`narrative-deadline.ts:31-37`),
   so without the 60 s ceiling the ladder is dead on arrival. §7's table currently orders I7 first.
2. **Re-derive the leases from the ladder**, not the reverse: reflection lease ≥ 25 s (rungs 1+2), chain
   lease ≥ 40 s (`specific` ≤ 25 s + `merge` ≥ 15 s — the per-phase ladder budget below), situation lease
   ≥ 25 s (pre-script, overlaps the script).
3. **Record the outcome** in the increment's `[REFLECTION]`/journal so the next calibration has a baseline.

The rungs run **inside the turn**, so the whole ladder is bounded twice:

- **by the phase lease** — a rung starts only if the phase still has budget to pay for it (remaining ≥
  provider floor + rung limit); otherwise the phase degrades with a typed cause;
- **by the derived narrative window** — `min(configured, ceiling − script elapsed − 500)`, where `ceiling`
  is 60 000 ms when the turn is **unlabelled** and the caller’s grant when it is **labelled** (§5.6); the
  sum of a phase’s rungs can never exceed what the script left of the turn’s ceiling.

- **by the phase ladder budget (AP-03, `RF-NARR-LADDER-04`)** — a phase with two sequential calls (the
  chain: `specific` → `merge`) draws its rungs from ONE budget in call order: `specific` may spend at most
  `lease − 15 000` (so `merge` always keeps rung-2 room) and `merge` gets `max(15 000, lease −
  spent_by_specific)`. Without this rule `specific` alone could pay 10 + 15 + 25 = 50 s of a 51 s lease and
  `merge` would be refused — today's `[CONTEXT]` degradation (4/6 turns) rebuilt inside the ladder, and
  invisible until `A19` measures the merge rate.

A phase that pays rung 3 owes ≤ 50 s for that phase alone, so **the phases still overlap**: the turn’s
wall clock is the **max over phases**, not the sum. Worked examples (reserve 500 ms):

| Script elapsed | Narrative window | Reflection lease | Chain lease | Situation lease | Turn ends at |
|---|---|---|---|---|---|
| 0.2 s | 59.3 s | 25 s (stage B) | 51.3 s (`specific` ≤ 36.3 s, `merge` ≥ 15 s) | pre-script ⇒ 0 s of window | ≈ max(25, chain) + script ≤ 59.5 s ✅ |
| 30 s | 29.5 s | pre-script ⇒ 0 s of window | 29.5 s | pre-script ⇒ 0 s of window | ≈ 30 + max(chain, stageB) ≤ 59.5 s ✅ |
| 55 s | 4.5 s | pre-script ⇒ 0 s of window | 4.5 s < floor + rung 1 (10 s) ⇒ refused, cause `budget` | pre-script ⇒ 0 s of window | ≈ 55 s ✅ (no narrative call is made) |

- **The ladder never doubles the ceiling** (landed as `RF-NARR-POOL-02`): with reasoning off the whole
  ceiling is answer room, so doubling it only asks for a body the section truncates.
- **Concurrency is bounded** by increment `I12` (`RF-NARR-CONC-01`, AP-08): at most 3 narrative calls in
  flight per turn, the pre-script phases included. No semaphore exists today (`rg -i semaphore src/repl` → 0).

### 5.4 Invariants (each one is a testable rule)

1. **No phase may exceed its lease**, and no phase may consume another phase’s lease (fixes Layer 1).
2. **A phase refuses to start** a rung it cannot pay for; it degrades with a typed cause instead of being
   cut mid-flight.
3. **The situation never depends on the chain**: it reads `[CONTEXT]` of turn **N−1** plus the current
   script (no output), so it starts at turn entry and finishes before the script does. On turn 0 it reads
   the script only. The section declares which source it used.
4. **The situation is cached** by environment fingerprint (cwd + VCS head + project root + env body) with
   a 10-turn TTL (AP-12 — a key that includes the N−1 general or the script hash changes every turn and
   hits ≈ 0 %): a **cache hit is a pure function of the current inputs**, never a pending job. The cache is
   an optimisation, not the mechanism; a hit publishes the cached reading with its source declared (`cache`).
5. **The reflection is two stages**: prose axes from `[INPUT]` alone, `[reinforcement] [score:±N]` from
   `[INPUT]` + `[OUTPUT]`; the published body is the normalized merge (`RF-205`/`RF-206` hold).
6. **Every narrative sub-LLM call runs the 10 → 15 → 25 s ladder**, rungs 2–3 with reasoning disabled,
   each rung drawn from its phase ladder budget (`RF-NARR-LADDER-04`).
7. **Every degraded section names exactly one typed cause** (`budget` | `reasoning-only` | `provider` |
   `no-model` | `cache-miss`), and the reflection renders its `action:` line **once**.
8. **No work crosses a turn boundary**: no queue, no pending job, no retry scheduled past the turn, no
   carried payload. Each envelope is produced entirely by its own turn.
9. **The turn never exceeds its ceiling**: script + narrative + finalization ≤ the turn ceiling — 60 000 ms
   when unlabelled, the caller’s grant when labelled — enforced by the derived narrative window.
10. **The label is explicit and visible**: `timeout_tolerance` is a tool parameter, never an inference; the
    envelope states the effective ceiling and the journal records `{tolerant, ceilingMs}`.
11. **The journal records why**: `stopReason`, provider usage (reasoning/output tokens), the options
    actually sent, and the rung — per sub-call, so the next incident is one query.
12. **A cancelled turn stops paying** (AP-07, `RF-NARR-OVERLAP-03`): the pre-script phases take the turn
    `signal` and the script-timeout abort; no `sub_llm_start` and no `situation.json` write after the abort.

### 5.5 What can overlap the script (owner insight, 2026-11-10)

Today nothing overlaps the script: `await session.execute(...)` completes, *then* `runLearnerPipeline(...)`
starts (`src/tools/jsrepl.ts:161-240`, and identically in the other five backends). The turn therefore pays
**script + narrative**, when it could pay **max(script, overlappable narrative) + the remainder**.

**Not every phase needs the script OUTPUT — and only one part of the reflection needs it at all.**

| Phase / part | Reads exactly | Can start at turn entry (t=0)? |
|---|---|---|
| `[SITUATION]` environment reading | **`[CONTEXT]` of turn N−1 + the script of turn N** (no output); turn 0 ⇒ script only | ✅ |
| `[REFLECTION]` prose axes (what/who/when/where/why/how/how_much/simplify/prohibition) | the **`[INPUT]` script only** | ✅ |
| `[REFLECTION]` `[reinforcement] [score:±N]` | **`[INPUT]` + `[OUTPUT]`** — the verdict is about the outcome | ❌ must wait |
| `[CONTEXT]` specific → merge | script + output (it narrates what happened) | ❌ |
| tier-0 digest (output part) | output bytes (dedup, caps, fact table) | ❌ (the **script** part of the digest can be built at t=0) |

⇒ **`[SITUATION]` is a special case with its own contract** (owner ruling): it never reads the current
turn’s output and never reads the current turn’s merged general either — it reads the *previous* turn’s
`[CONTEXT]` plus the current script. The world reading therefore does not change because the script failed,
and it does not wait for the chain. Implementation shape:

```ts
// situation: previous narrative + current script, never the output
buildSituationPrompt({ previousContext: ctxNminus1, script, envBody, language })
// turn 0: previousContext is null ⇒ the prompt carries the script + env body only
```

**And the reflection splits** (owner ruling):

```ts
buildReflectionActionPrompt(input)                   // stage A: script only — the 9 prose axes
buildReinforcementPrompt(input, output, duration)     // stage B: the verdict — needs the outcome
```

merged with the existing `normalizeReflectionAnalysis` so the published body still obeys `RF-205` (every
non-reinforcement axis interrogative) and `RF-206` (reinforcement declarative, last).

**Gap: the pre-script split is a REFACTOR, and the plan does not schedule it (F-09).** Three concrete
prerequisites are named nowhere:

1. **`runLearnerPipeline` is one post-script function.** Starting the situation at `t=0` requires it to be
   split into a pre-script half (situation + reflection stage A) and a post-script half (chain + stage B +
   recommendation), or made startable in two calls. `I3` lists “tool layer” as a file without sub-steps; no
   increment owns the split.
2. **`prevCtx` is read *inside* the chain, through the REPL** (`src/tools/jsrepl.ts:247`,
   `session.execute(buildJsContextReadSnippet(), { timeoutMs: 5 000 })`). Reading it *before* the script
   inserts a serialized REPL round-trip ahead of the user's code, changes execution order in the session,
   and has nothing to read on turn 0. Decision (AP-14): `A18` (≤ 50 ms, no serialized round-trip) already
   excludes the pre-script snippet (the REPL read is 5 s-bounded, `jsrepl.ts:247`), so `prevCtx` at `t=0` is
   read from **disk** — `.agent/learning/situation.json` plus the latest `agent_state.*` general
   (`src/repl/learning-v3.ts:26`); turn 0 ⇒ `null`.
3. **`SituationEvidence.ok` must leave the signature.** `generateSituation` receives `ok: input.ok` today;
   at `t=0` the outcome is unknown. `I3` says “the `ok` line leaves the prompt”, which is not the same as
   removing the field.

⇒ Until these three are written down, an implementer can satisfy `I3`'s prose **without any real overlap**
(the promise can still be created inside the post-script pipeline). `A14` catches that case; it does not
prevent it, because a single journal-timestamp assertion is the only thing standing between the plan and a
no-op implementation. `A18` below adds the missing gate.

```
 t=0  ┬─ script ───────────────────────────────────────┐
      ├─ [SITUATION] (ctx N−1 + script) ──────────────┤   both finished before the script
      └─ [REFLECTION] stage A (script) ───────────────┘
                                                      ├─ context chain (2 calls) ──┐
                                                      └─ [REFLECTION] stage B ──────┴─ merge ⇒ envelope
```

Effect with a 30 s script (measured latencies): the post-script path is `max(chain, stage B)` instead of
`chain ‖ reflection` **plus** the situation after the chain. The turn drops from ≈55 s to ≈46 s, and
long-script turns stop collapsing into `budget` degradation. With a short script the turn is dominated by
the chain, exactly as today.

**Costs and contract notes:**

- **+1 provider call** per turn (stage A + stage B instead of one reflection; and the situation no longer
  waits for anything). The worst case per turn is 6 call kinds × 3 rungs = 18 calls (15 without the tier-2
  digest) — bounded by the leases, by `NARRATIVE_TURN_TOKEN_CAP` (AP-11: 12 000 output tokens per turn; a
  rung is refused once exceeded, cause `budget`) and recorded by `A11`.
- **Weaker evidence for stage A**: no `output_bytes`, no `state_diff`, no `dump` status. Acceptable: the
  axes still cite the script (identifiers, paths, line ranges, APIs, comments, string literals) and are
  framed forward-looking. Stage A must be told the outcome is unknown, or it will guess.
- **No contradiction risk in the envelope**: stage B owns the verdict; stage A never states success or
  failure.
- **Degradation stays honest**: if stage B fails, the section publishes the prose with **no score**
  (`RF-NARR-SCORE-03` — never a synthesized zero); if stage A fails, stage B alone is not published as an
  analysis.
- **Source freshness is declared**: the situation names the source it used (`ctx N−1 + script`) in
  `[LEARNING]`, so a one-turn-old narrative can never masquerade as the current one.

### 5.6 The timeout-tolerance label (owner ruling, 2026-11-10)

> “If the agent detects that the script’s processing may time out, a tolerance label must be inserted in
> that polyrepl call/turn. Turns **without** the label must finish in at most 60 s; the labelled ones must
> comply with the **main agent’s** timeout.”

**Mechanism — explicit, never inferred:**

| Piece | Design |
|---|---|
| Parameter | `timeout_tolerance?: boolean` on the `polyrepl` tool payload (typebox), forwarded through `delegateParams` (`polyrepl.ts:560-563` forwards only `code` + `timeout_ms` today) to all **six** backends; Julia/SBCL use the positional `execute(code, timeoutMs, signal)` signature (`julia-session.ts:120`, `sbcl-session.ts:118`), the other four the `{ timeoutMs, signal }` object (AP-15) |
| What counts as the label | `timeout_tolerance: true`, **or an explicit `timeout_ms` > 60 000** (AP-02): both are explicit tool parameters, never inferences, so invariant 10 holds; the journal records which one (`tolerant: "flag" \| "timeout_ms"`). Without this reading every existing long-run call (test suites, installs — the tool description itself tells the agent to raise `timeout_ms`) is killed at 59.5 s until callers learn a second flag. Wording goes to the owner in Amendment D |
| Resolution order for the ceiling | (1) an explicit turn-ceiling field in the payload, if present → (2) the call’s own `timeout_ms` — whose defaults **diverge today**: 120 000 (js/lua/python), 60 000 (Julia), 30 000 (SBCL), 10 000 (shell); unify them in `PRE-3` (§7) → (3) 120 000 ms, always clamped by a hard maximum. **No floor above the caller’s grant**: a labelled turn complies with what it was granted even when that is below 60 000 ms (the earlier “never below 60 000 ms” contradicted this very row and is withdrawn). Only the **unlabelled** path carries the 60 000 ms ceiling |
| Effect | the narrative window becomes `min(configured, ceiling − script − 500)` with the **labelled** ceiling; the leases scale with it, so the ladder can finally pay more than one rung |
| Visibility | the envelope header states the effective `ceiling=<ms>` and a `tolerance` flag; the journal records `{tolerant, ceilingMs}` per turn |
| Never | the label does not permit carrying work to the next turn (§5.2) and does not bypass any lease |

**Why a parameter and not a heuristic:** “the agent notices the script may time out” is the agent predicting
its own timeout. A boolean makes that prediction auditable, testable (RED battery for both branches) and
reversible, instead of hiding a policy inside a heuristic.

**Honest limitation:** the “main agent’s timeout” is whatever the caller grants the tool call. If the host
imposes no timeout and the caller passes none, the labelled ceiling falls back to the documented default —
the grant is the caller’s responsibility, not something polyrepl can invent.

### 5.7 The turn digest — the mandatory first pass (owner proposal, adapted)

**Intent (owner, 2026-11-10):** one exclusive pass that synthesizes/compresses the prompts and contexts the
remaining sub-LLMs receive, so every later prompt is shorter (and therefore cheaper and faster to reason
about). The agent’s `[INPUT]` is source code and is **not** compressed — only noise characters that do
not affect linting may be suppressed.

**Verdict:** the function is adopted; the *model-based, inline, mandatory* mechanism is not (option N, §4.1):
it would add a mandatory serial call (floor + its own deliberation) to every turn — including the healthy
ones — to save part of the duplicated prefill, and it could itself fail with a reasoning-only answer
before helping. It would also re-introduce the exact pathology this plan removes: **every mandatory serial
stage is a starvation candidate** (the `[SITUATION]` died because it was scheduled last).

**Adopted shape — three tiers, only the first two are mandatory and inline:**

| Tier | What | Where | Cost | Mandatory |
|---|---|---|---|---|
| **0 — deterministic digest** | ONE module builds the canonical turn digest used by every phase: strip ANSI escapes, CR, BOM and trailing whitespace, collapse blank-line runs, cap the output excerpt, dedupe repeated blocks, cap the script excerpt. **Comments are preserved** (the reflection must cite them — RF-205) | inline, before the phases | ~0 ms, 0 tokens, no model, no failure mode | ✅ |
| **1 — consumption rule (no model, no call)** | the phases stop re-reading the raw evidence: only the context phase reads the full evidence; the situation consumes the general context (it already does) and the reflection consumes the general + a short grounded excerpt | inline | 0 extra calls; fewer prefill tokens per call | ✅ |
| **2 — optional model condensation (a real sub-LLM call)** | a sub-LLM produces a semantic digest of the evidence | **inline, inside the turn**, cached by turn signature, on a cheaper model if one exists (option G); the ladder (10/15/25) applies to it exactly as to any other phase, bounded by its own lease | 1 call per turn (+ rungs), counted in the turn budget | ➖ conditional on the probe (P7/P8): only if prompt length is shown to correlate with latency |

**Timeline — everything the envelope shows is produced by that same call:**

```
turn N   agent → polyrepl → [script runs] → tier-0 digest (0 ms)
                      → tier-1 consumption rule
                      → the three phases with their leases (reflection ‖ chain ‖ situation)
                      → ladder inline, bounded by the phase lease and by the turn budget
                      → envelope [CONTEXT][SITUATION][REFLECTION][LEARNING] returned  ← SAME CALL
                      → whatever did not fit: deterministic section + ONE typed cause, work DROPPED

turn N+1 fresh budget; recomputes from scratch. Nothing is inherited.
```

**Rules:**

- The digest is built **once** and consumed by all phases (no phase re-derives it).
- Tier 2 runs **inside the turn** like every other phase; if it cannot finish inside its lease it degrades
  with a typed cause — it is never queued for the next turn (§5.4 rule 6).
- Tier 2 must never compress away the artifacts the reflection cites (file:line, error text, counts) —
  the digest carries pointers, not replacements.
- The suppression allowed on the agent’s `[INPUT]` is limited to whitespace/encoding/ANSI noise; **no
  comment, identifier or string-literal removal** (it would change what the reflection can cite, and
  `lint` parity is the only reason the request exists).

### 5.8 The synthesis contract — maximal, lossless (owner directive)

> “The synthesis must be **maximal** — practically ridiculous — without losing context.”

**Reading of the directive:** the digest is not a summary in prose; it is the *smallest* artifact that
still carries every fact the downstream phases may need. Compression ratio is a first-class requirement
(target: ≤ 400 tokens for the whole turn digest, against `tokensInEst` ≈ 1 300–1 800 per call today).

**Losslessness is structural, never a model promise.** The digest has three parts, and only the middle
one is model-written:

| Part | Content | Produced by | Guarantee |
|---|---|---|---|
| **A — fact table** | every path, line range, identifier, error string, count, byte size, state key and diff entry found in the evidence | **deterministic** (regex/parse over the raw excerpt) | complete by construction; the raw evidence is the input, so nothing present in it can be dropped |
| **B — ultra-condensed narrative** | the *meaning* of the turn in a few dense lines (no articles, no filler, no repetition, abbreviations, `key:value` form) | the model (tier 2) | best effort, and **irrelevant for correctness**: part A carries the facts |
| **C — pointers** | where each fact came from (file + lines / excerpt offsets) | deterministic | any phase can re-read the raw bytes if it needs more |

Consequences:

- **The model may be maximally lossy about prose and still lose nothing**: the reflection cites part A +
  part C, never part B alone.
- **The digest is the only thing the phases read** ⇒ the evidence is parsed once per turn instead of 2–3
  times ⇒ the prefill per call falls by ~70 %, and a shorter prompt means less to reason about — the
  measured driver of the 900–1700 deliberation tokens.
- **If the fact table cannot be built** (unparsable evidence), the digest falls back to the raw excerpt:
  a lossy digest is never published.
- **Not compressible** (by directive): the agent’s `[INPUT]` code beyond whitespace/ANSI/encoding noise;
  error strings; paths and line numbers; counts; the state diff. Comments survive (they are citation
  material).
- **Testable losslessness:** a battery asserts that the fact table contains every path/error/number that a
  regex finds in the raw excerpt (`RF-NARR-DIGEST-02`), and that the digest size stays under the target
  (`RF-NARR-DIGEST-01`).

### 5.9 Character caps vs token ceilings — they are decoupled (why I0b is not the latency lever)

The character caps (`CONTEXT_CAP`, `SITUATION_CAP`, the prompt caps) and the **token** ceilings
(`CONTEXT_MAX_TOKENS`, `SITUATION_MAX_TOKENS`, `REFLECTION_MAX_TOKENS`, derived in
`src/repl/narrative-budget.ts`) look like two knobs on the same dial. They are not:

- The token ceiling must clear pi-ai’s `MIN_ANSWER_TOKENS = 1024`, otherwise pi-ai itself clamps the
  answer room and zeroes the thinking budget — the exact defect of the 2026-11-10 incident.
  ⇒ the context/situation ceilings **cannot** go below 1 024 tokens, whatever the character cap says.
- Therefore the provider may still generate up to ~768 answer tokens (≈3 000 chars) even with a
  1 500-char published cap: the extra text is produced and then truncated **client-side**.
- The model already ignores the character instruction (the journal shows 1 709 tokens ≈ 6 800 chars under
  a “max 2 000 chars” instruction), so lowering the cap does not reliably shorten the generation either.

Consequences:

1. **I0b (2 000 → 1 500 chars) is safe, cheap and mildly positive** — it shrinks the prompt
   (~250 tokens/call) and the published body. It is **not** the latency lever.
2. **The latency levers are, in order:** rung 2 (reasoning off — kills the 900–1 700 deliberation tokens),
   the digest (shorter input ⇒ less to reason about), the phase leases (no phase starves another) and the
   cache (removes the call entirely).
3. **Side effect to watch:** with the generation room at ~3 000 chars and the published cap at 1 500, more
   answers get truncated client-side ⇒ *more* information loss at the tail, not less. If the goal is
   “less truncation”, the cap must go up or the digest must keep the tail (head+tail) — the digest does
   both at once.

---

## 6. Measure first (the probe that selects the numbers)

A shell probe cannot reach the provider (it lives behind the host model registry), so the probe must run
**inside** the extension, through the production code path:

`/polyrepl probe narrative` → runs the matrix below once and writes `.agent/probe/<ts>.json`.

| Cell | Request | Measures |
|---|---|---|
| P1 | `maxTokens=1024`, `thinkingBudgetTokens=256`, `reasoningEffort=minimal` (today’s request) | is the ceiling honoured? reported reasoning tokens? `stopReason`? prose or reasoning-only? |
| P2 | `maxTokens=1024`, `noThinking=true` | latency and prose quality without reasoning |
| P3 | `maxTokens=1024`, no thinking keys (legacy shape) | the control baseline |
| P4 | 2-token prompt, P2 shape | the provider floor (warm vs cold) |
| P5 | 768-token prompt, P2 shape | the effective prose rate |
| P6 | registry enumeration + P5 against the cheapest registered model | does a cheaper model exist (option G)? |
| P7 | five distinct real journal prompts, rotated, × 20 consecutive turns (one repeated prompt would measure the provider's prefix cache — AP-16) | the **p95 per phase** — the calibration evidence for rung 1 |
| P8 | the rung-2 shape (noThinking) × 20 | the latency and prose quality with reasoning off, and the share of reasoning-only answers that rung 2 eliminates |

**Decision rule (fixed before running):**

* P2 ≪ P1 in latency **and** P2 returns prose ⇒ **option A** is justified; the amendment text in §8 is
  proposed for the user’s ratification.
* P1 and P2 are equally slow ⇒ the cost is not the reasoning (the answer is too long, or the provider
  queues) ⇒ pivot to the answer-length bound + overlap + cache; option A is dropped.
* P6 shows a cheaper model ⇒ **option G** is preferred over A (no amendment needed).
* P7’s p95 per phase ⇒ calibration evidence for rung 1 (10 s by owner ruling; the constant changes only by
  an owner re-ruling, never silently).
* P8 ⇒ whether rung 2 (reasoning off) is the right second rung, and how many answers it rescues.

The probe must write outside the learning lane (`.agent/probe/`) and must not pollute the pair index.

---

## 7. Increments (each one ships, validates and reverts independently)

| # | Increment | Why (one reason) | RF ids (new) | Files | Acceptance |
|---|---|---|---|---|---|
| **I0** | ✅ landed: per-phase caps (chain budget + situation lease) + escalation keeps the phase ceiling | remove the structural starvation and the unaffordable escalation | `RF-NARR-POOL-01..03` | `src/repl/learner-pipeline.ts`, `src/repl/rlm-wiring.ts` | RED→GREEN battery; 137 related tests green; `tsc` 0 |
| **I0b** | **first change to land: every 2 000-char CAP → 1 500 chars** — `CONTEXT_CAP` (`src/repl/context.ts`), `SITUATION_CAP` (`src/repl/situation.ts`), `PROMPT_SCRIPT_CAP` and `PROMPT_OUTPUT_CAP` (`src/repl/reflection.ts`) | smaller prompts and smaller published bodies, at zero risk | amendments: `RNF-22`, `RNF-2003`, `RF-2002`, `RNF-22-JS` (§8) | `src/repl/context.ts`, `src/repl/situation.ts`, `src/repl/reflection.ts`, `src/repl/learning-v3.ts` (`SITUATION_BODY_MAX`, line 28 — so the situation cap and the body cap do not drift) | the existing suites stay green with **zero test edits** (AP-06, verified 2026-11-10: `context.test.ts:60,108` and `learning-situation.test.ts:39-42` assert the *symbols*; `tests/unit/learning/learning-repl-strip.test.ts:44` and `integration/jsrepl-context.test.ts:168` assert `toBeLessThanOrEqual(2000)`, which 1 500 satisfies; `learning-v3-sections.test.ts:43-48` asserts the symbol `SITUATION_BODY_MAX`). **No Restriction-15 entry is filed for I0b** — filing one for a test that still passes is itself a non-conformity. **Effect, measured honestly:** the reflection prompt shrinks by ~1 000 chars (~250 tokens ⇒ `tokensInEst` 1 500→1 250); the *generation* length does **not** shrink — see §5.7 |
| **P0** | version the requirement catalogue (drop `tests/REQUIREMENTS.md` from `.gitignore`) | the CI traceability gate currently validates an untracked file ⇒ every new id is a phantom in CI | — | `.gitignore` | `audit:requirements --check` green on a clean checkout |
| **I1** | `/polyrepl probe narrative` + journal enrichment: `stopReason`, usage, options and `rung` per sub-call; `turn_entry` and `turn_end` events carrying `wallMs`, `queueWaitMs`, `ceilingMs`, `tolerant` (today the `turn` event's `durationMs` is the **script** duration only, `jsrepl.ts:342-347`, so A4/A9/A14/A15/A18 are unmeasurable without them — AP-05) | make the cost visible before re-deriving any number | `RF-NARR-PROBE-01` | `src/repl/*`, `src/tools/builtin-toggle.ts`, `src/rlm/backend.ts` | probe produces the matrix; journal shows the provider’s own accounting |
| **I2** | typed degradation causes + the reflection renders `action:` once + the quality ladder | an honest envelope is diagnosable in one read | `RF-NARR-CAUSE-01`, `RF-NARR-LADDER-01` | `src/repl/reflection.ts`, `src/repl/narrative-fallback.ts`, `src/repl/situation.ts` | each degraded turn names exactly one cause; no duplicated action line |
| **I3** | **situation before the script**: it reads `[CONTEXT]` of turn N−1 + the current script (never the output) and starts at turn entry; turn 0 reads the script only; the `ok` line leaves the prompt; the section declares its source | the situation stops depending on the chain **and** on the post-script path | `RF-NARR-OVERLAP-01`, `RF-NARR-OVERLAP-02`; amends `RF-2003`, `RF-2004` | `src/repl/learner-pipeline.ts`, `src/repl/situation.ts`, tool layer | the situation call starts **before** `session.execute` resolves; its prompt contains the N−1 general and **not** the N output; turn 0 contains neither; `jsrepl-context.test.ts` updated under Amendment C; an abort at t = 1 s produces no `sub_llm_start` and no `situation.json` write afterwards (AP-07, `RF-NARR-OVERLAP-03`) |
| **I3b** | **split the reflection**: stage A = the 9 prose axes from `[INPUT]` alone; stage B = `[reinforcement] [score:±N]` from `[INPUT]` + `[OUTPUT]`; merge through `normalizeReflectionAnalysis` | only the verdict needs the outcome, so only the verdict waits | `RF-NARR-SPLIT-01`, `RF-NARR-SPLIT-02` | `src/repl/reflection.ts` | RF-205/206 hold on the merged body; stage B failure ⇒ prose with **no** score; stage A failure ⇒ stage B is not published alone |
| **I11** | **timeout-tolerance label**: explicit `timeout_tolerance` tool parameter; ceiling resolution (payload → `timeout_ms` → 120 000, clamped by the hard maximum, **no floor** — the 60 000 ms ceiling binds **unlabelled** turns only); an explicit `timeout_ms` > 60 000 counts as the label (AP-02); envelope header `ceiling=…` plus a `tolerance` flag; journal `{tolerant, ceilingMs}` | a long script must not force the narrative into a 60 s corner it cannot pay | `RF-NARR-TOLERANCE-01..02` | `src/tools/polyrepl.ts` (`delegateParams` forwarding) + all six backends, `src/repl/narrative-deadline.ts`, `src/repl/envelope.ts` | unlabelled turn ends ≤ 60 000 ms; labelled turn ends ≤ the granted ceiling and carries the label; the label never survives into the next turn |
| **I4** | situation cache keyed by **environment fingerprint only** (cwd + VCS head + project root + env body), 10-turn TTL (AP-12) | the steady state costs no provider call | `RF-NARR-CACHE-01` | `src/repl/learner-pipeline.ts` | same fingerprint within the TTL ⇒ zero calls; changed fingerprint or expired TTL ⇒ a fresh call; the pair index is unaffected; hit rate ≥ 50 % over the 10-turn acceptance run, otherwise I4 is dropped |
| **I5** | *conditional*: option G (cheaper model) | buy back the latency the schedule cannot create | none (no amendment) | `src/rlm/backend.ts` | requires the probe to show a cheaper model (P6) |
| **I6** | **raise the narrative ceiling to 60 s** (owner decision, 2026-11-10) + re-derive the token invariant from the probe’s p95 | the 20 s ceiling and the 3600-token invariant were calibrated on a provider behaviour the journal disproves | `RNF-SF-01` amended (60 000 ms), `RNF-NARR-LAT-01..03` amended | `src/repl/narrative-deadline.ts`, `src/repl/learner-pipeline.ts` | `POLYREPL_NARRATIVE_TOTAL_MS` accepts 60 000 and never exceeds it |
| **I7** | **unified ladder** (rungs **10 s / 15 s / 25 s** for every narrative sub-LLM call; rung 2+ with reasoning off; every rung subordinate to its phase lease and the turn ceiling) | the per-call backoff, unified with the reasoning-only escalation | `RF-NARR-LADDER-01..04` (04 = per-phase ladder budget, §5.3); amends `RF-NARR-BUDGET-02/05`, `RF-NARR-VAL-06` | `src/repl/narrative-deadline.ts`, `src/repl/rlm-wiring.ts` | a timed-out rung advances the ladder; a reasoning-only answer consumes the next rung with reasoning off; an unpaid rung is refused; `merge` always keeps rung-2 room when the chain lease ≥ 30 s |
| **I8** | **no-carry guard**: the turn is self-contained — a phase that exhausted its ladder is answered with its fallback and the work is dropped; no queue, no pending job, no payload inherited | a carried timeout is a cascade, not a rescue (§5.2) | `RF-NARR-NOCARRY-01` | `src/repl/learner-pipeline.ts` | the pipeline creates no cross-turn job; a degraded phase never appears as a pending entry in the next turn; a regression test asserts that the next turn starts with a full budget |
| **I9** | **turn digest** — tier 0 (deterministic: ANSI/CR/BOM/trailing-whitespace/blank-line noise, output + script excerpt caps, dedup) + the **fact table + pointers** of §5.8 (deterministic, lossless) + tier 1 (the phases consume the digest/general instead of re-reading the raw evidence) | one digest, consumed by every phase: less prefill, less to reason about, zero latency, zero new calls | `RF-NARR-DIGEST-01`, `RF-NARR-DIGEST-02` | `src/repl/turn-digest.ts` (new), `src/repl/context.ts`, `src/repl/reflection.ts`, `src/repl/situation.ts` | the digest is built once per turn and reused; it is ≤ 400 tokens; the script excerpt is byte-identical except for whitespace/encoding noise; comments are preserved; the fact table covers every path/error/number of the raw excerpt |
| **I10** | *conditional*: tier-2 **maximal semantic condensation** (part B of §5.8), **inline**, cached by turn signature, ladder-aware | shorten the narrative part of the digest when the probe shows prompt length drives latency | `RF-NARR-DIGEST-03` | `src/repl/learner-pipeline.ts`, `src/repl/turn-digest.ts` | it runs inside its lease; if it does not fit, the digest degrades to parts A + C (still lossless) and the turn is unaffected |
| **I12** | **concurrency bound** (AP-08): at most 3 narrative calls in flight per turn, pre-script phases included | the pre-script overlap adds in-flight calls next to script-level `llm_query`; no semaphore exists today | `RF-NARR-CONC-01` | `src/repl/narrative-deadline.ts` | a 4th concurrent call waits, never starts; the wait is charged to its phase lease |

**Blocking preconditions** (earlier revisions cited `P-02`/`P-03`/`P-04` without defining them — AP-09):

| # | Precondition | Files | Acceptance |
|---|---|---|---|
| **PRE-1** | script-level deadline: an **unlabelled** turn passes `min(timeout_ms, ceiling − reserve)` into `session.execute`; a labelled turn passes its grant. **Public-contract change** (AGENTS.md §8 level 0, owner sign-off): the documented 120 000 ms default no longer applies unlabelled; the six tool descriptions change. Tests pinning the default join the debt list: `tests/unit/polyrepl-tool-queue-default.test.ts:3,65`, `tests/unit/polyrepl-tool-queue-integration.test.ts:12-13` | six `src/tools/*.ts`, `src/tools/polyrepl.ts` | unlabelled script killed at the ceiling with status `timeout`; labelled script runs to its grant |
| **PRE-2** | finalization reserve = `500 + min(5 000, remaining)`; the same bound is passed to `persistSnapshot` and `writeContext` (`jsrepl.ts:97-99`, `:254`) | `src/repl/narrative-deadline.ts`, six `src/tools/*.ts` | `A9` holds with a 5 s fake snapshot |
| **PRE-3** | unify the per-backend `timeout_ms` defaults and clamps (js clamps `[100, 1 800 000]`; lua/py do not clamp) | six `src/tools/*.ts` | one default, one clamp, asserted once |

**TDD discipline (AGENTS.md Restrictions 2/4/15):** **step 0 of every increment** (AP-04) adds its ids to
`tests/REQUIREMENTS.md` (after `P0`, so the file is versioned) and runs `bun run audit:requirements --check`
green **before** the RED battery exists — verified 2026-11-10: none of the new ids (`RF-NARR-PROBE-01`,
`RF-NARR-CAUSE-01`, `RF-NARR-LADDER-01..04`, `RF-NARR-OVERLAP-01..03`, `RF-NARR-SPLIT-01..02`,
`RF-NARR-TOLERANCE-01..02`, `RF-NARR-CACHE-01`, `RF-NARR-NOCARRY-01`, `RF-NARR-DIGEST-01..03`,
`RF-NARR-CONC-01`) exists in the catalogue, and §5.7 forbids growing the allowlists. Every increment then
starts with a RED battery whose test names cite those ids; no existing test is modified without an
explicit user authorization; each increment closes with the focused suites green, `tsc --noEmit` 0 and
`bun run build` 0 warnings.

**Known test debt this plan creates (AP-06, corrected).** Tests that genuinely break:
`tests/unit/narrative-regression-fix.test.ts:143` (asserts `45 000 → 20 000`, invalidated by `I6`),
`tests/unit/narrative-latency-budget.test.ts:177-178,188` (lease ∈ [15 s, 20 s] and the 3 600-token
invariant, invalidated by `I6`/`I7`), `tests/unit/narrative-budget.test.ts:104-105` (Amendment A),
`tests/integration/jsrepl-context.test.ts` situation input (Amendment C), and the 120 000 ms default tests
listed under `PRE-1`. The earlier claim that `learning-repl-strip.test.ts:44`,
`learning-v3-sections.test.ts:43` and `jsrepl-context.test.ts:168` break under I0b was wrong (see I0b).
Each real edit needs a Restriction-15 exception (`exception_id: "a"`, the amendment as evidence, the owner's
authorization) recorded before the increment lands; an increment that silently rewrites them violates the
project's own gate.

**Implementation order is not the table order (F-01).** The dependency chain is
`P0 → I0b → I1 → I2 → PRE-1/PRE-2/PRE-3 → Amendment C → I3 → I3b → I6 → I7 → I12 → I8 → I9 → I4 → I5/I10`; `I7` after `I6` is
mandatory, and the 60 s arithmetic of §5.3 only holds **after** `I3`/`I3b` (the pre-script phases must
truly start at t=0, otherwise a 30 s script pays 30 + 50 s).

**`I3` is a pipeline split, not a prompt change (F-09).** Its sub-steps, which must be written before the
RED battery exists: (a) extract `preScriptNarrative()` and `postScriptNarrative()` from
`runLearnerPipeline` without changing behaviour first (pure refactor, suites green, no semantic change);
(b) call `preScriptNarrative()` in the tool layer **before** `await session.execute(...)` — six backends,
not one (`AGENTS.md` records the turn pipeline copy-pasted across the six); (c) decide and record how
`prevCtx` is obtained at `t=0` (persisted snapshot vs. pre-script snippet) and what turn 0 does; (d) drop
`SituationEvidence.ok`. Landing (a)–(d) as one change makes the overlap unverifiable; landing them as
separate `jj` changes makes each revertible — which is the whole point of the increment table.

**Working-copy hygiene:** the current working copy carries ~34 undescribed files. Describe it (`jj describe`)
*before* landing I1..I12, otherwise the increments cannot be bisected or reverted one by one. Owner: @einar;
gate: `jj st` reports zero undescribed files before `I1` starts (AP-17).

---

## 8. Decision gate — what only the user can authorize

Two amendments, in the exact wording proposed for `tests/REQUIREMENTS.md`.

**Amendment B — ADOPTED (owner decision, 2026-11-10): the narrative ceiling becomes 60 s.**

> **RNF-SF-01 (AMENDED 2026-11-10 by explicit user instruction)** — The narrative ceiling is **60 000 ms**.
> `POLYREPL_NARRATIVE_TOTAL_MS` may lower it but never exceed it. The **whole ladder runs inside the turn**
> (rung 1 = 10 000 ms with reasoning on; rungs 2 = 15 000 ms and 3 = 25 000 ms without reasoning), bounded by the phase lease and
> by the turn budget. **No narrative work crosses a turn boundary**: a phase that exhausted its ladder is
> answered with its deterministic fallback in that turn, its cause is named in `[LEARNING]`, and the work
> is dropped — never queued, never published late.

**Amendment A — NARROWED by the ladder: the reasoning is disabled from rung 2, not from rung 1.**

> **RF-NARR-BUDGET-02 (AMENDED 2026-11-10 by explicit user instruction)** — A narrative call asks the
> provider for **prose**. Rung 1 carries the bounded thinking budget as today; **rungs 2 and 3 disable the
> reasoning on the wire** (`noThinking`), because the provider silently ignores the thinking budget and
> spends the whole ceiling inside the reasoning phase (journal: 900–1700 deliberation tokens per call;
> 1709 tokens returned under a 1024-token ceiling). The escalation no longer doubles the ceiling: with
> the reasoning disabled the whole ceiling is answer room.

This amends `RF-NARR-BUDGET-02`, `RF-NARR-BUDGET-05` and `RF-NARR-VAL-06`, and requires updating
`tests/unit/narrative-budget.test.ts` (which pins `calls[0].options.thinkingEnabled === true` **and**
`calls[1].options.thinkingEnabled === false` — the latter still holds) and
`tests/unit/narrative-synthesis-validation.test.ts`. Because rung 1 keeps the thinking budget, the change
is a *narrowing* of the escalation, not a reversal of the contract.

**Amendment C — ADOPTED (owner decision, 2026-11-10): the situation reads the previous context + the script.**

> **RF-2003 / RF-2004 (AMENDED 2026-11-10 by explicit user instruction)** — The `[SITUATION]` of turn N is
> produced from the `[CONTEXT]` of turn **N−1** plus the **script** of turn N, and **never** from the turn’s
> output. On the first turn of a session (turn 0) it is produced from the script alone. The env/action pair
> is still written per turn; the section declares which sources it used.

This amends `RF-2003`, `RF-2004` and requires updating `tests/integration/jsrepl-context.test.ts` (which
currently pins the **merged** general as the situation input; under Amendment C the pinned input becomes the
**previous** turn’s general) and the `ok` line in `src/repl/situation.ts:74`.

**Amendment D — ADOPTED (owner decision, 2026-11-10): the timeout-tolerance label.**

> **RF-NARR-TOLERANCE-01 (NEW)** — The `polyrepl` tool accepts `timeout_tolerance`. A turn is **labelled**
> when the flag is set **or** when an explicit `timeout_ms` > 60 000 ms is passed (both explicit parameters,
> never inferred — the owner confirms the second reading, AP-02). A labelled turn’s ceiling is the timeout
> the caller granted (resolved: payload field → `timeout_ms` → 120 000 ms, always clamped by the hard
> maximum, **no floor**). The **60 000 ms ceiling binds unlabelled turns only** (owner ruling 2026-11-10).
> **RF-NARR-TOLERANCE-02 (NEW)** — The effective ceiling and the label are stated in the envelope and
> recorded in the journal; an unlabelled turn always finishes within 60 000 ms, and the label never
> authorises work to cross into the next turn.

**Recommendation:** the ladder (I7), the no-carry guard (I8) and the label (I11) are the substance;
Amendment A is folded into the ladder and needs the owner’s ratification only for the wording above.
Option G (a cheaper model) stays available and needs no amendment.

---

## 9. Acceptance criteria (measured over 10 consecutive turns)

| # | Criterion | Source |
|---|---|---|
| A1 | `[SITUATION]` contains the model’s synthesis in ≥ 9/10 turns (no deadline notice) | envelope |
| A2 | `[REFLECTION]` contains the model’s body **and** a `[reinforcement] [score:±N]` in ≥ 9/10 turns | envelope + `RF-NARR-SCORE-03` |
| A3 | Zero narrative calls **rejected before start** by the total window; rung timeouts (aborts by design) ≤ 1 per phase in ≥ 8/10 turns | journal `rung` + `stopReason` |
| A4 | Narrative wall clock ≤ the derived window; **unlabelled** turn ≤ 60 s (labelled: ≤ its grant, A16) | journal `turn_end.wallMs` |
| A5 | Each degraded turn names exactly one typed cause; the `[LEARNING]` section lists it | envelope |
| A6 | Learning lane recovers: non-zero environment clusters, non-degraded status | `.agent/learning/*` |
| A7 | 100% of the narrative/learner/context suites green, no `.skip`; `tsc --noEmit` 0; `bun run build` 0 | CI |
| A8 | The 10 bodies are READ by the owner (@einar) against a 5-line rubric: every RF-205 axis present and interrogative; ≥ 2 concrete citations (path/line/identifier) per body; no invented outcome in stage A; `[reinforcement]` once and last; no filler sentences (a liveness-only check would miss a quality collapse) | human review |
| A9 | The **whole turn** (script + narrative + finalization) stays ≤ 60 000 ms when unlabelled; the common case stays ≈ max(phase leases) + script | journal `turn_entry`/`turn_end` (`wallMs`, I1) |
| A10 | Sections complete in ≥ 9/10 turns; a degraded section names its cause **in that same turn** | envelope + `[LEARNING]` |
| A11 | Provider calls per turn ≤ 15 (≤ 18 when the tier-2 digest I10 is active) and output tokens ≤ `NARRATIVE_TURN_TOKEN_CAP`; the retry rate is visible | journal `rung` |
| A12 | The prompt actually sent to each narrative phase is shorter (tokens in per call) with the turn latency **not** regressed (A9 holds) | journal `tokensInEst` + `turn` events |
| A13 | **No work is inherited**: turn N+1 starts with a full budget; no pending job, no late payload, no carried section | journal + envelope |
| A14 | The situation and the reflection prose **start before the script finishes** (journal timestamps), so a 30 s script turn ends ≤ 50 s | journal `sub_llm_start` vs `turn_entry`/`turn_end` |
| A15 | An **unlabelled** turn always ends ≤ 60 000 ms, whatever the script did | journal `turn_end.wallMs` (I1) |
| A16 | A **labelled** turn ends ≤ the granted ceiling, carries `tolerance=on` in the envelope, and the journal records `{tolerant, ceilingMs}` | envelope + journal |
| A17 | The situation prompt contains the **N−1** general and **no** output of turn N; on turn 0 it contains neither general | envelope/prompt capture in tests |
| A18 | The pre-script phases add **no serialized REPL round-trip**: the `[SITUATION]` window opens at turn entry and any pre-script session access is charged to the script budget, so `sub_llm_start − turn_entry` stays ≤ 50 ms | journal `sub_llm_start` vs `turn_entry` |
| A19 | `[CONTEXT]` carries the **merged** general (no "merge failed" notice) in ≥ 8/10 turns — baseline 2/6 (AP-03) | envelope + journal `context.merged` |

**Run mix (AP-05):** the 10 consecutive turns must include ≥ 3 turns with a script ≥ 20 s, ≥ 1 labelled turn,
≥ 1 turn 0 (fresh session) and ≥ 2 turns with a failing script; ten trivial turns do not count.

---

## 10. Rollback

Every increment is its own `jj` change, reverted with `jj revert -r <change>` (`jj backout` does **not**
exist in jj 0.43.0 — `error: unrecognized subcommand 'backout'`; corrected 2026-11-10) — but the increments
are **not** all independent (AP-10). Dependency DAG, revert in reverse order: `I7 → I6` (a ladder above the
20 s clamp is dead without I6), `I12 → I7`, `I8 → I7`, `I3b → I3`, `I3 → Amendment C` (the
`jsrepl-context.test.ts` edit reverts with I3), `I10 → I9`, `I4 → I3`, `I11 → PRE-1`. Leaves (`I0b`, `I1`,
`I2`, `I9`, `PRE-2`, `PRE-3`) revert alone. I0 (already landed) is a two-file change plus one test file; reverting it restores
the previous (starving) behaviour but nothing else. The probe and the journal enrichment are read-only
and are safe to keep.

---

## 11. Limitations

* Every number in §1 and §4.2 is measured on **this** host and **this** provider; the ceiling table must
  be re-derived per provider (that is what the probe is for).
* The probe requires a live pi session (the provider is reached through the host registry).
* Option D (background situation) mispairs the learning index and is documented, not recommended.
* Option C (dropping the merge) changes the context semantics and risks `RF-2001-AT`; it is rejected here.
* The narrative’s prose quality may drop with reasoning disabled — acceptance criterion A8 exists for
  exactly that reason.
* `docs/*` is gitignored and this plan is untracked (other `docs/` files are tracked explicitly); it stays
  unversioned until `jj file track` or the `.gitignore` amendment (P0).
* The ladder multiplies the worst-case provider cost (up to 18 calls per turn — 6 call kinds × 3 rungs when
  the tier-2 digest is active, 15 without it): the per-turn output-token ceiling is
  `NARRATIVE_TURN_TOKEN_CAP` = 12 000 (AP-11), and the rungs beyond the second can be disabled.
* **Queue wait is outside the ceiling:** `serializeSession` can hold a turn up to 1 200 000 ms before
  `turnEntryMs`; the caller may observe a turn far longer than 60 s with every invariant green. `I1` records
  `queueWaitMs`; whether the ceiling clock starts at request arrival is an open owner decision (AP-09).
* The 60 s ceiling equals the turn ceiling: a turn that spends it all is a 60 s tool call. The phases
  overlap and each has a lease, so the common case is much shorter — but the worst case is real and the
  owner accepted it when raising the ceiling.
* Dropping work instead of carrying it means a phase that times out gets **nothing** that turn: the
  section is the deterministic fallback. The trade is deliberate — no cascade (§5.2).
* Splitting the reflection costs one extra provider call per turn, and stage A judges the action without its
  outcome: the prose is forward-looking, and the verdict is stage B’s alone.
* The journal (and therefore the learning telemetry) grows ~3x: the attempt events must carry the rung,
  or the learning lane learns from noise.
* A rung that cuts a reasoning model mid-flight burns the tokens it produced without yielding any
  signal — the ladder is therefore a *recovery* mechanism, not a *budget*.
* **Calibration risk (rung 1 = 10 s):** the measured p50 of a legitimate prose call is 9–12 s, so rung 1 sits
  at or under the median and the ladder is expected to escalate on roughly half the calls. Accepted as the
  owner’s ruling (2026-11-10); the probe (`P7`) re-measures, and only an owner re-ruling changes the constant.
* **`timeout_ms` as a label (AP-02) is a reading, not yet a ruling:** until the owner confirms Amendment D,
  an explicit `timeout_ms` > 60 000 without the flag is the open question; without that reading every
  existing long-run call breaks under `PRE-1`.
* **The situation carries a one-turn-old narrative:** it reads `[CONTEXT]` of N−1 by design. The env body is
  still current, so the reading is honest, but the rolling narrative inside it lags one turn — declared as the
  section’s source.
* **The “main agent’s timeout” is whatever the caller grants.** If the host imposes none and the payload
  carries none, the labelled ceiling falls back to the documented 120 s default; polyrepl cannot invent a
  grant it was not given.
* **The label can be over-used:** an agent that labels every turn restores the 60 s-and-more worst case. There
  is no policy enforcement — only visibility (envelope + journal) and the acceptance criterion `A15`.
