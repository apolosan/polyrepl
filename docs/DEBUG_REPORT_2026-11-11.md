# Pi Extension Debug Report — narrative degradation on the v0.27.0 turn pipeline

> Date: 2026-11-11 · Type: runtime root-cause analysis (read-only; no project file changed)
> Inputs: `docs/CODE_REVIEW_2026-11-10.md` (static review, 16 findings) ·
> `docs/EXEMPLO_CHAMADAS.txt` (two recorded turns: one without error, one with error) ·
> `.agent/events.log` (runtime journal, 2026-11-11T02:03–02:06Z) ·
> installed SDK `@earendil-works/pi-ai` (ground truth for the provider contract)
> Subject: the two example turns are the SAME code path with a different script duration.
> The error in example 2 is **not** the cause of the degradation — it is only what made
> the script long enough to expose it.

---

## 1. Symptom

| | Example 2 ("with error") | Example 1 ("without error") |
|---|---|---|
| Script | `mcp.call("codebase-state-manager","new_state_transition_tool", …)` | `jj diff --from ec567c8af316 -- <5 test files>` |
| Script duration | **15 115 ms** (blocked on the MCP `initialize` timeout) | **338 ms** |
| `[SITUATION]` | model prose | model prose |
| `[CONTEXT]` | merged | **degraded** — `(context merge failed — showing current action only: narrative budget exceeded)` |
| `[REFLECTION]` | **deterministic fallback body** + `[reinforcement] … [score: -6]` | model prose (7 axes) + `[reinforcement] … [score: +7]` |
| Typed cause | `degradation_cause: reflection=budget` | *(none reported — the context degradation is not typed)* |
| `action:` line | `lua script → ok · 100B (15115ms)` | `lua script → ok · 9112B (338ms)` |
| Journal `turn` | `status:"ok" durationMs:15115` | `status:"ok" durationMs:338` |
| Journal `turn_end` | `wallMs: 40615` | **`wallMs: 60412` — the 60 000 ms ceiling was exceeded by 412 ms** |

Two things are wrong on the face of the envelope, and the journal shows both are
*downstream* of a single mechanism:

1. A section of the narrative degraded although the provider was answering normally.
2. The turn that visibly *failed* (the MCP call) is reported as `ok`, and the turn that
   visibly *succeeded* overran the ceiling that is supposed to bound it.

---

## 2. Ground truth — the runtime timeline

Recovered from `.agent/events.log` (the journal the product itself writes; every
`sub_llm_*` record carries the provider's own `usage` and the `options` that were sent).

### Turn A — example 2 (the "error" turn)

```
02:03:47.856  turn_entry        ceilingMs=60000 tolerant=false
02:03:47.859  sub_llm_start  sub-1  rung=1 phase=situation.query
02:03:47.860  sub_llm_start  sub-2  rung=1 phase=reflection.query   ← stage A (pre-script)
02:04:02.981  mcp_call        codebase-state-manager ok=false error_class=timeout durationMs=15072
02:04:02.999  sub_llm_start  sub-3  rung=1 phase=context.query       ← context chain (post-script)
02:04:11.827  sub_llm_end    sub-2  durationMs=23967 stopReason=length
                                   usage{outputTokens:1536, reasoningTokens:1535}
                                   options{maxTokens:1536, timeoutMs:10000, thinkingEnabled:true,
                                           thinkingBudgetTokens:256, reasoningEffort:"minimal"}
02:04:11.827  sub_llm_start  sub-4  rung=2 phase=reflection.query    ← ladder escalation (ORPHAN)
02:04:12.860  ── stage A lease (STAGE_A_LEASE_MS=25000) fires → NARRATIVE_DEADLINE_EXCEEDED
02:04:19.286  context          merged=true llmUsed=true
02:04:21.156  sub_llm_end    sub-6  durationMs=1865 stopReason=stop   ← stage B (verdict) OK
02:04:23.388  turn             status=ok durationMs=15115 scriptBytes=1102 outputBytes=100
02:04:28.470  turn_end         wallMs=40615 queueWaitMs=0
02:04:36.876  sub_llm_end    sub-4  durationMs=25049 stopReason=length  ← still running 8 s AFTER turn_end
02:04:36.876  sub_llm_start  sub-7  rung=3 phase=reflection.query      ← still running
02:04:42.449  sub_llm_end    sub-7  durationMs=5573 stopReason=aborted ← killed by the 54 500 ms total deadline
```

### Turn B — example 1 (the "success" turn)

```
02:04:56.859  turn_entry        ceilingMs=60000
02:04:56.870  sub_llm_start  sub-1  rung=1 phase=situation.query
02:04:56.870  sub_llm_start  sub-2  rung=1 phase=reflection.query   ← stage A (pre-script)
02:04:57.245  sub_llm_start  sub-3  rung=1 phase=context.query       ← script already finished (338 ms)
02:05:13.484  sub_llm_end    sub-2  durationMs=16614 stopReason=stop
                                   usage{outputTokens:1357, reasoningTokens:1019}
                                   options{maxTokens:1536, timeoutMs:10000, thinkingEnabled:true,
                                           thinkingBudgetTokens:256, reasoningEffort:"minimal"}
02:05:19.043  sub_llm_end    sub-3  durationMs=21798 stopReason=length   ← context specific rung 1
02:05:30.855  sub_llm_end    sub-4  durationMs=11812 stopReason=length   ← context specific rung 2
02:05:36.736  context          merged=false notice="…narrative budget exceeded"
02:05:36.739  sub_llm_start  sub-6  rung=1 phase=reflection.query        ← stage B
02:05:41.713  sub_llm_end    sub-5  durationMs=10858 stopReason=stop    ← ORPHAN: the merge call was
                                                                        killed at 02:05:36.736 and
                                                                        kept running 4.98 s
02:05:48.792  sub_llm_end    sub-6  durationMs=12053 stopReason=stop    ← stage B
02:05:52.027  turn             status=ok durationMs=338 scriptBytes=1082 outputBytes=9112
02:05:57.271  turn_end         wallMs=60412          ← 60 000 ms ceiling EXCEEDED, nothing stopped it
```

Both turns share the same fingerprint: **every narrative call is answered late, with a
large fraction of the token ceiling spent on reasoning, and `stopReason:"length"`.**

---

## 3. Root cause chain

```
provider ignores polyrepl's reasoning control        (P1 + P2)
        └─> the answer room (1536 / 1024 tokens) is consumed by reasoning
              └─> stopReason:"length", 1–150 tokens of prose left
                    └─> the ladder escalates rung 1 → 2 → 3 (P3, each rung overruns its budget)
                          └─> the phase lease fires while the ladder is still climbing (P4)
                                └─> NARRATIVE_DEADLINE_EXCEEDED → cause "budget"
                                      └─> deterministic body published; the orphaned ladder
                                          keeps paying provider time after the turn ended (P4)
                                            └─> the context chain's budget is spent on retries,
                                                so the LAST call (merge) is the one starved (P5)
```

A slow script (15 s of MCP `initialize` timeout) is not the bug; it is the **clock** that
made the pre-script lease expire while the provider was still working (P6).

---

## 4. Findings — the precise points in the project

### P1 — `src/rlm/backend.ts:833-872` (`buildProviderOptions`): the reasoning-control option names do not exist in pi-ai

Polyrepl sends (verified in the journal `options` field):

```ts
options.thinkingEnabled = true;
options.thinkingBudgetTokens = 256;   // NOT a pi-ai option
options.reasoningEffort = "minimal";  // valid ONLY on openai-completions / azure-openai-responses
options.noThinking = true;            // NOT a pi-ai option
```

pi-ai's real knobs (`node_modules/@earendil-works/pi-ai/dist/api/simple-options.js:29-51`,
`dist/types.d.ts:106-228`) are:

- `reasoningEffort?: "minimal" | "low" | …` — a **ThinkingLevel**, per-API;
- `thinkingBudgets?: ThinkingBudgets` — an **object** `{minimal, low, medium, high}`;
- `DEFAULT_THINKING_BUDGETS = { minimal: 1024, low: 2048, medium: 8192, high: 16384 }`;
- `clampThinkingBudgetToAnswerRoom(budget, ceiling) = min(budget, max(0, ceiling − 1024))`.

`grep -rn "thinkingEnabled|thinkingBudgetTokens" node_modules/@earendil-works/pi-ai/dist/`
returns **zero hits**. Those two keys are silently dropped by the host registry.

**Consequence A — the 256-token thinking budget is not applied.** The request asks for 256;
the effective budget is either pi-ai's default `minimal = 1024` or nothing at all
(`resolveClampedThinkingBudget` returns `undefined` when `model.reasoning` is unset).
Measured: `reasoningTokens: 1535` with a 1536 ceiling (turn A) and `1019` (turn B) — the
reasoning took 66–100 % of the response.

**Consequence B — the "no thinking" rungs reason MORE, not less.**
`src/repl/rlm-wiring.ts:215-227` sets `noThinking: true`, and `buildProviderOptions`
deletes `thinkingBudgetTokens` / `reasoningEffort` / `thinkingBudgets` and sets
`thinkingEnabled: false`. The provider therefore receives **no** `reasoningEffort` and
falls back to the model's default effort. Measured on a "no thinking" rung:
`options{maxTokens:1024, timeoutMs:15000, thinkingEnabled:false}` with
`usage.reasoningTokens: 874`.

> **This is the single largest root cause and it is not present in the code review.**
> The 2026-11-10 static review could not see it (no runtime evidence) and the reasoning
> budget was assumed to work.

### P2 — `src/repl/narrative-budget.ts:33-53`: the answer room has no enforced floor

```ts
export const NARRATIVE_THINKING_TOKENS = 256;                        // nominal only (see P1)
export const NARRATIVE_ANSWER_TOKENS = { context: 768, situation: 768, reflection: 1280 };
export const REFLECTION_MAX_TOKENS = narrativeCeiling(1280) = 1536;   // reasoning + answer TOGETHER
```

The file's own header states the contract: *"Reasoning and the answer share the provider
ceiling … an uncapped reasoning phase can consume the whole response and leave no answer."*
The mitigation it names (a bounded thinking budget) is exactly what P1 breaks. With
`maxTokens = 1536` and pi-ai's `MIN_ANSWER_TOKENS = 1024`, the answer room after the
reasoning clamp is **512 tokens** — and with the clamp not applied at all, it is **0**.

Measured consequence: `stopReason:"length"` with `outputTokens == maxTokens` and
`reasoningTokens == maxTokens − 1`.

### P3 — `src/repl/rlm-wiring.ts:200-262` (the ladder): the rung timeout is not a wall-clock bound

`timeoutMs: narrativeRungMs(rung)` (10 000 / 15 000 / 25 000) is forwarded as pi-ai's
`timeoutMs`, which `dist/types.d.ts:86-91` documents as *"HTTP request timeout in
milliseconds for providers/SDKs that support it"* — a **request** timeout, not a bound on
the streamed body.

Measured: rung 1 with `timeoutMs: 10000` ran **16 614 ms** and **23 967 ms**; rung 2 with
`timeoutMs: 15000` ran **25 049 ms**.

Consequence: the ladder does not escalate *because a rung timed out* — it escalates
*because the answer was truncated/empty*, and each rung can overrun its budget by 1.7–2.4×.
One narrative question can therefore occupy 25–50 s of the 60 s pool by itself.

> Side note: the code review's finding that `POLYREPL_RLM_TIMEOUT_MS` (RF-NMCP-025) was
> orphaned by the ladder is **confirmed** — `narrativeTimeoutMs()` is dead in the live path.
> The deeper issue is that the value that replaced it is not enforced either.

### P4 — `src/repl/narrative-deadline.ts:150-190` (`run`): a lease expiry rejects the promise but does **not** abort the provider request

```ts
timerHandle = setTimeoutFn(() => { finishReject(new NarrativeDeadlineExceededError(phase)); }, cap);
```

`finishReject` settles the promise; `controller.abort()` happens **only** in the TOTAL
timer (`totalHandle`). So when a phase lease expires, the phase is declared dead while the
provider request keeps running and keeps costing tokens.

Measured: turn A paid 23 967 ms (rung 1) + 25 049 ms (rung 2) + 5 573 ms (rung 3) for a
phase that was declared dead at 25 000 ms — **14 s of provider work after `turn_end`**.
Turn B paid 4 980 ms for the merge call after the chain cap had already killed it.

This is also why the only `stopReason:"aborted"` in the whole window appears at the very
end of the turn (02:04:42.449 = turn entry + 54 593 ms ≈ the 54 500 ms total deadline).

### P5 — `src/repl/learner-pipeline.ts:377-378, 396-410, 560-600`: the context chain's budget is spent on retries, so the **last** call is starved

```ts
export function postChainBudgetMs(windowMs) { return Math.max(0, windowMs - Math.min(STAGE_B_LEASE_MS, windowMs)); }
// effective = 54 500 (60 000 − 500 − min(5 000, 60 000))  →  chain budget = 39 500 ms
```

Measured turn B: context-specific consumed 21 798 + 11 812 = **33 610 ms** (two rungs);
the merge then started with `39 500 − 33 610 = 5 845 ms` and was killed by the cap at
02:05:36.736 → `merged=false`, notice `narrative budget exceeded`. The provider was
answering fine: the killed merge call finished 4.98 s later with `stopReason:"stop"`.

So the `[CONTEXT]` degradation in example 1 is **neither a provider fault nor a model
fault** — it is the chain budget consumed by the ladder's own retries, and the merge being
scheduled last. This is the measured consequence of the code review's missing
**AP-03 / plan §5.3** ("`specific` may spend at most `lease − 15 000`").

### P6 — `src/tools/polyrepl.ts:603` + `src/repl/learner-pipeline.ts:196-292`: the pre-script leases start at TURN ENTRY, before the queue and before the script

`startPreScriptNarrative` is called at `polyrepl.ts:603`, i.e. **before**
`serializeSession` (`polyrepl.ts:629`) and therefore before the script even starts.
`STAGE_A_LEASE_MS = 25 000` and `SITUATION_LADDER_LEASE_MS = 25 000`
(`learner-pipeline.ts:368-370`) are wall-clock from that moment.

Turn A: the script blocked **15 072 ms** inside the MCP `initialize` timeout, so stage A's
provider call had already been running 15 s of its 25 s lease when it answered (23 967 ms).
The lease fired at 25 000 ms → `NARRATIVE_DEADLINE_EXCEEDED: reflection.query` → cause
`budget` → deterministic body. **The MCP error is not the cause; it is the clock.**

The design intent in the code comment is *"their lease is script time"* — i.e. the lease
is supposed to COVER the script. The implementation is a hard timeout on a call that starts
at t=0, so a slow script starves the phase that was supposed to run during it. The same
applies to the MCP session queue (code review invariant 9): the queue wait is measured and
journalled (`queueWaitMs`) but never bounded, and it is charged to the narrative budget.

### P7 — `src/tools/polyrepl.ts:546-660`: the 60 s turn ceiling is never enforced on the turn

`resolveTurnCeilingMs` (turn-timing.ts:75-98) yields `{ceilingMs: 60000}`; `scriptDeadlineMs`
(turn-timing.ts:110-125) hands the **script** `min(120000, 60000 − 500) = 59 500 ms`. The
narrative tail is outside that budget.

Measured turn B: `turn_end wallMs = 60 412` — the ceiling was exceeded by 412 ms and
nothing stopped it. The tool already *measures* the overrun (`appendTurnEntry` /
`appendTurnEnd`), it just never acts on it.

Related: the 15 s MCP block is **not** derived from the turn ceiling. The MCP `initialize`
request has its own fixed timeout — `DEFAULT_CONNECT_TIMEOUT_MS = 15_000`
(`src/mcp/manager.ts:110`), applied at `src/mcp/transport.ts:119`. A turn with
`timeout_ms = 10_000` can still block 15 s inside the script.

### P8 — `src/repl/reflection-stages.ts:261, 291, 311-313`: the merged `[REFLECTION]` always says "lua script"

```ts
function languageOf(inp: ReflectionInput) { return "lua"; }   // the argument is ignored
```

Confirmed at runtime: both examples render `action: lua script → ok`. In these two turns
the script **was** Lua, so the label is accidentally correct; on the python / js / julia /
lisp / shell backends it misreports the backend. This is code-review finding #7, verified.
The language is already available at the call sites (`buildStageAPrompt` /
`buildStageBPrompt` take it as a parameter) — only `mergeReflectionStages` drops it,
because `ReflectionInput` does not carry it.

### P9 — `action: … → ok` reports the **script's** status, not the turn's outcome

`inp.ok` comes from the tool's `execute` result. In turn A the Lua script *succeeded* — it
printed the MCP error string and exited normally — so `ok` is literally correct and
semantically misleading. The MCP failure is journalled
(`mcp_call ok=false error_class=timeout`) but never reaches the envelope.

And because stage A degraded (P4), the prose that *would* have named the failure was
replaced by the deterministic body. **The envelope of turn A contains no trace of the MCP
failure at all** — a reader sees "ok" plus a generic budget notice.

### P10 — the diagnosis lives in `[APRENDIZADO]`, not in `[REFLECTION]`

`degradation_cause: reflection=budget` is rendered by the `[LEARNING]` section
(`renderDegradationCauses`, `src/repl/degradation-cause.ts:118-124`); the `[REFLECTION]`
body carries only `(analysis unavailable — sub-LLM generation failed: budget)`. The
section a reader actually reads carries the *cause* but not the *diagnosis* (which lease
fired, at what time, against which phase, and what the provider actually returned).

---

## 5. Relation to `docs/CODE_REVIEW_2026-11-10.md`

| Code review finding | Status after this analysis |
|---|---|
| Standards #2 — dead `narrativeTimeoutMs()` | **Confirmed and deepened** (P3): the replacement (the ladder rung timeout) is not enforced either. |
| Standards #3 / Spec #7 — `languageOf` hardcodes "lua" | **Confirmed at runtime** (P8). Accidentally invisible in both examples because both scripts were Lua. |
| Spec #3 — AP-03 per-phase ladder budget missing | **Confirmed with the measured cost** (P5): the merge is starved by 33 610 ms of specific-rung retries. |
| Spec #4 — the MCP session queue is unbounded | **Confirmed and extended** (P6/P7): the queue wait is also charged to the narrative leases, and the ceiling overrun was measured at 60 412 ms. |
| Residual risk — "the deadline/lease arithmetic and the ladder escalation are unverified at runtime" | **Now verified** — §2/§3. The ladder, not the provider, is the dominant consumer of the pool. |
| **Not in the review** | **P1/P2** — the reasoning-control option names do not exist in pi-ai; this is the largest single root cause and is invisible to static review. |
| **Not in the review** | **P4** — a lease expiry does not abort the in-flight provider request; ~14 s of provider work was paid after the turn ended. |
| **Not in the review** | **P9/P10** — the envelope reports `ok` for a failed turn and hides the diagnosis. |

---

## 6. Ruled out (false leads)

- **"The MCP server was down"** — ruled out. The 15 s is the *connect/initialize* timeout
  of `src/mcp/transport.ts:119`, not a server-side failure; the same script pattern later
  succeeded against `vector-memory` (`mcp_call … ok:true durationMs:26787`).
- **"The sub-LLM was unavailable"** — ruled out. Every phase in both turns received a
  model answer; the situation and the stage-B verdict were model-authored prose.
- **"The 60 s ceiling is a script-only bound by design"** — ruled out. `appendTurnEnd`
  records `wallMs` against `ceilingMs` and the value exceeded it; the ceiling is documented
  (turn-timing.ts:104-109) as covering "the whole turn (script + narrative)".
- **"Provider retries inflate the duration"** — ruled out. pi-ai's openai-completions path
  passes `maxRetries: 0` to the SDK and `retryProviderRequest` defaults to 0
  (`dist/utils/provider-retry.js:76`).

---

## 7. Repair order (smallest change that removes the measured failure)

1. **P1 — send pi-ai's real option names.** `buildProviderOptions` must emit
   `reasoningEffort` (a ThinkingLevel) and `thinkingBudgets` (`{minimal: N}`), and the
   "no thinking" rung must send `reasoningEffort: "minimal"` *with* an explicit small
   `thinkingBudgets`, not delete the control. Remove `thinkingEnabled` /
   `thinkingBudgetTokens` / `noThinking` (they are no-ops). → removes the
   `stopReason:"length"` + empty-answer class entirely.
2. **P2 — derive the ceiling from the answer room, not from a nominal thinking number.**
   `narrativeCeiling` must reserve the answer room **after** the effective thinking budget
   is known, and refuse a ceiling that cannot hold `MIN_ANSWER_TOKENS`.
3. **P4 — abort the provider request when a lease expires.** `finishReject` must also
   `controller.abort()` (a per-phase child controller, so one phase's expiry does not kill
   the sibling phases). → removes the ~14 s of post-turn provider work.
4. **P6 — anchor the pre-script leases to the SCRIPT START, not to turn entry**, and bound
   the queue wait by the turn ceiling (or start the pre-script narrative *inside* the
   serialized section). → a slow script no longer starves stage A.
5. **P5 — implement AP-03**: reserve the merge's room inside the chain budget
   (`specific ≤ chain − STAGE_B_LEASE_MS`), so the merge is never the call that dies.
6. **P7 — enforce the ceiling on the whole turn**: bound `queueWait + script + narrative`
   by `ceilingMs`, and derive the MCP connect timeout from the remaining script budget.
7. **P8/P9/P10** — carry the language into `ReflectionInput`; surface the script's
   *semantic* outcome (e.g. an MCP failure inside the script) in the `action:` line and in
   the `[REFLECTION]` body; move the typed cause next to the section it degrades.

Items 1–3 are the minimum to stop the measured degradation; 4–6 make the ceiling real.

---

## 8. Limitations of this report

- **Read-only.** No file was changed, no test was executed, no `tsc`/build was run. Every
  statement above is either a source citation or a journal record.
- The journal is the product's own accounting; it was not cross-checked against provider
  billing. The token figures are the provider's `usage` as reported by pi-ai.
- The pi-ai clamp arithmetic (`resolveClampedThinkingBudget`) is source-verified but
  **not** proven to be the exact path of the host in use: the measured `reasoningTokens`
  are consistent with *either* "the clamp was not applied" *or* "the model advertises no
  `reasoning` capability so no budget is derived". Both point at the same defect (P1), but
  the discriminator was not identified.
- Only two turns were analysed in depth. The same fingerprint (`stopReason:"length"`,
  `reasoningTokens ≈ maxTokens`) appears in 16 `sub_llm_error` and many `sub_llm_end`
  records in the same window, which suggests a systemic rate rather than a rare event —
  but that rate was not quantified.
- Tooling deviation: the project mandates the `polyrepl` tool as the exclusive action
  surface (`AGENTS.md` Restriction 1); the `polyrepl` tool is **not registered in this
  harness**, so the analysis used read-only shell/file inspection. This is the degraded
  mode of `AGENTS.md` §6.4 and is recorded here rather than silently applied.

---

## 9. Reproduction commands

```bash
# the two turns, from the journal
grep -a '"ts":"2026-11-11T02:0[3-6]:' .agent/events.log | \
  python3 -c 'import sys,json
for l in sys.stdin:
    d=json.loads(l); print(d["ts"][11:23], d["event"], {k:v for k,v in d.items() if k not in ("event","ts","caps")})'

# the reasoning-control option names that pi-ai does not know
grep -rn "thinkingEnabled\|thinkingBudgetTokens" node_modules/@earendil-works/pi-ai/dist/ | wc -l   # → 0
grep -n "thinkingBudgets\|reasoningEffort" node_modules/@earendil-works/pi-ai/dist/api/simple-options.d.ts

# the lease that does not abort
sed -n '150,190p' src/repl/narrative-deadline.ts

# the pre-script lease that starts before the script
sed -n '598,635p' src/tools/polyrepl.ts
```
