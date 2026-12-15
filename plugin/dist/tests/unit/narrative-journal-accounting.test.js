// tests/unit/narrative-journal-accounting.test.ts
//
// RF-NARR-ACCT-01/02: the journal must show the PROVIDER'S OWN accounting,
// and the turn must show its own wall clock.
//
// Why this exists (docs/TIMEOUT_PLAN.md §7, I1): the 2026-11-10 incident was
// diagnosed from a journal that only recorded an ESTIMATE of the tokens
// (chars/4) and the script duration. The provider's own numbers — the
// stopReason, the reported reasoning/output tokens, the options actually sent
// — were invisible, so the next incident cost another full session of
// archaeology. The turn's own wall clock was invisible too: the `turn` event's
// durationMs is the SCRIPT duration only, which is why acceptance criteria
// A9/A15/A16 (the whole turn stays inside its ceiling) were unmeasurable.
//
// Contract pinned here:
//   RF-NARR-ACCT-01  the provider's stopReason and usage reach the journal;
//   RF-NARR-ACCT-01  the options ACTUALLY SENT are journalled, minus secrets;
//   RF-NARR-ACCT-01  the ladder rung and the narrative phase are journalled;
//   RF-NARR-ACCT-02  an unlabelled turn resolves the 60 000 ms ceiling;
//   RF-NARR-ACCT-02  a labelled turn resolves ITS grant, with no floor;
//   RF-NARR-ACCT-02  turn_entry / turn_end carry the turn accounting;
//   RF-NARR-ACCT-02  the session queue reports how long it waited.
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHostRegistryBackend } from "../../src/rlm/backend.js";
import { createRlm } from "../../src/rlm/llm-query.js";
import { narrativeQueryFor } from "../../src/repl/rlm-wiring.js";
import { readEvents } from "../../src/repl/journal.js";
import { appendTurnEnd, appendTurnEntry, resolveTurnCeilingMs, } from "../../src/repl/turn-timing.js";
import { serializeSession } from "../../src/tools/_session_queue.js";
import { makeBudgetRegistry, fakeModel } from "../helpers/budget-provider.js";
function collect() {
    const events = [];
    const registry = makeBudgetRegistry({});
    const rlm = createRlm({
        backend: createHostRegistryBackend(registry, fakeModel()),
        budget: {},
        onEvent: (e) => events.push(e),
    });
    return { events, rlm };
}
describe("RF-NARR-ACCT-01: the journal shows the provider's own accounting", () => {
    it("RF-NARR-ACCT-01: a completed call records the provider stopReason and usage", async () => {
        const { events, rlm } = collect();
        const query = narrativeQueryFor(rlm, undefined, undefined, { thinkingBudgetTokens: 256 });
        await query("hello", { maxTokens: 1024, phase: "reflection.query" });
        const end = events.find((e) => e.type === "sub_llm_end");
        expect(end).toBeDefined();
        expect(end.stopReason).toBe("stop");
        expect(end.usage).toMatchObject({ inputTokens: 10, outputTokens: expect.any(Number) });
        expect(typeof end.usage.totalTokens).toBe("number");
    });
    it("RF-NARR-ACCT-01: the options ACTUALLY SENT are journalled", async () => {
        const { events, rlm } = collect();
        const query = narrativeQueryFor(rlm, undefined, undefined, { thinkingBudgetTokens: 256 });
        await query("hello", { maxTokens: 1024, phase: "context.query" });
        const end = events.find((e) => e.type === "sub_llm_end");
        // RF-NARR-PROVIDER-03 (2026-11-11, exception b): the journal records the
        // keys pi-ai actually reads — `reasoningEffort` + `thinkingBudgets`. The
        // legacy `thinkingEnabled` / `thinkingBudgetTokens` keys are gone: no
        // provider reads them (0 hits across the installed @earendil-works/pi-ai),
        // so recording them described a control the provider never received.
        // RF-3110 (2026-11-16, exception d: owner instruction "Remova reasoning/thinking desde a primeira chamada"): the journalled request carries no reasoning level.
        expect(end.options).toMatchObject({ maxTokens: 1024 });
        expect(Object.keys(end.options ?? {})).not.toContain("reasoningEffort");
        expect(Object.keys(end.options ?? {})).not.toContain("thinkingBudgets");
        expect(Object.keys(end.options ?? {})).not.toContain("thinkingEnabled");
        expect(Object.keys(end.options ?? {})).not.toContain("thinkingBudgetTokens");
    });
    it("RF-NARR-ACCT-01: the journalled options carry NO signal, NO headers and NO session id", async () => {
        const events = [];
        const registry = makeBudgetRegistry({});
        // An opencode-family model makes the backend attach the session-affinity
        // headers, so the redaction claim is exercised with a REAL secret-ish
        // payload instead of an empty one.
        const opencodeModel = { id: "m", provider: "opencode", api: "openai-completions" };
        const rlm = createRlm({
            backend: createHostRegistryBackend(registry, opencodeModel, "session-secret-id"),
            budget: {},
            onEvent: (e) => events.push(e),
        });
        const controller = new AbortController();
        const query = narrativeQueryFor(rlm, controller.signal, undefined, { thinkingBudgetTokens: 256 });
        await query("hello", { maxTokens: 1024, phase: "situation.query" });
        const end = events.find((e) => e.type === "sub_llm_end");
        const keys = Object.keys(end.options ?? {});
        expect(keys).not.toContain("signal");
        expect(keys).not.toContain("headers");
        expect(keys).not.toContain("sessionId");
        expect(JSON.stringify(end)).not.toContain("session-secret-id");
    });
    it("RF-NARR-ACCT-01: the narrative phase and the ladder rung are journalled", async () => {
        const { events, rlm } = collect();
        const query = narrativeQueryFor(rlm, undefined, undefined, { thinkingBudgetTokens: 256 });
        await query("hello", { maxTokens: 1024, phase: "situation.query" });
        const start = events.find((e) => e.type === "sub_llm_start");
        const end = events.find((e) => e.type === "sub_llm_end");
        expect(start.rung).toBe(1);
        expect(start.phase).toBe("situation.query");
        expect(end.rung).toBe(1);
        expect(end.phase).toBe("situation.query");
    });
    it("RF-NARR-ACCT-01: the reasoning-only retry is rung 2 and asks for NO reasoning", async () => {
        const events = [];
        const registry = makeBudgetRegistry({}, { truncateAll: true });
        const rlm = createRlm({
            backend: createHostRegistryBackend(registry, fakeModel()),
            budget: {},
            onEvent: (e) => events.push(e),
        });
        const query = narrativeQueryFor(rlm, undefined, undefined, { thinkingBudgetTokens: 256 });
        await query("hello", { maxTokens: 1024, phase: "reflection.query" });
        const starts = events.filter((e) => e.type === "sub_llm_start");
        // RF-3110 (2026-11-16, exception d: owner instruction "Remova reasoning/thinking desde a primeira chamada"): rung 1 already asks for NO
        // reasoning, so the provider that truncated inside its reasoning now answers on rung 1.
        expect(starts.length).toBe(1);
        expect(starts[0].rung).toBe(1);
        const secondEnd = events.filter((e) => e.type === "sub_llm_end")[0];
        // RF-NARR-PROVIDER-02/03 (2026-11-11, exception b): the reasoning-off
        // escalation omits the level (pi-ai then applies the model's own off
        // level) and the journal records the keys pi-ai reads. The legacy
        // `thinkingEnabled: false` flag was asserted here; no provider reads it.
        expect(secondEnd.options?.reasoningEffort).toBeUndefined();
        expect(secondEnd.options?.thinkingBudgets).toBeUndefined();
        expect(secondEnd.stopReason).toBe("stop");
    });
});
describe("RF-NARR-ACCT-02: the turn accounts for its own wall clock", () => {
    it("RF-NARR-ACCT-02: an UNLABELLED turn resolves the 60 000 ms ceiling whatever timeout_ms says", () => {
        expect(resolveTurnCeilingMs({ timeoutMs: 5_000 })).toMatchObject({
            ceilingMs: 60_000,
            tolerant: false,
            tolerantBy: "none",
        });
        expect(resolveTurnCeilingMs({})).toMatchObject({ ceilingMs: 60_000, tolerant: false });
    });
    it("RF-NARR-ACCT-02: an EXPLICIT timeout_ms above 60 000 IS the label; an ABSENT one is not", () => {
        // Amendment D (owner decision, 2026-11-10): a turn is labelled when the
        // flag is set OR when an explicit timeout_ms > 60 000 is passed. The tool's
        // documented DEFAULT (120 000) is NOT an explicit grant, so a caller that
        // passes nothing is UNLABELLED and is held to the 60 000 ms ceiling.
        expect(resolveTurnCeilingMs({ timeoutMs: 120_000 })).toMatchObject({
            ceilingMs: 120_000,
            tolerant: true,
            tolerantBy: "timeout_ms",
        });
        expect(resolveTurnCeilingMs({ timeoutMs: 60_000 })).toMatchObject({
            ceilingMs: 60_000,
            tolerant: false,
        });
    });
    it("RF-NARR-ACCT-02: a LABELLED turn resolves its own grant, with no 60 000 ms floor", () => {
        const byTimeout = resolveTurnCeilingMs({ timeoutMs: 300_000 });
        expect(byTimeout).toMatchObject({ ceilingMs: 300_000, tolerant: true, tolerantBy: "timeout_ms" });
        const byFlag = resolveTurnCeilingMs({ timeoutMs: 5_000, tolerance: true });
        expect(byFlag).toMatchObject({ ceilingMs: 5_000, tolerant: true, tolerantBy: "flag" });
    });
    it("RF-NARR-ACCT-02: a labelled grant is clamped by the hard maximum", () => {
        expect(resolveTurnCeilingMs({ timeoutMs: 9_999_999 }).ceilingMs).toBe(1_800_000);
    });
    it("RF-NARR-ACCT-02: turn_entry carries the ceiling and the label, turn_end the wall clock", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "turn-timing-"));
        try {
            const journal = path.join(dir, "events.log");
            const ceiling = resolveTurnCeilingMs({ timeoutMs: 90_000 });
            appendTurnEntry(journal, ceiling);
            appendTurnEnd(journal, ceiling, { wallMs: 1234, queueWaitMs: 56, status: "ok" });
            const events = readEvents(journal);
            const entry = events.find((e) => e.event === "turn_entry");
            const end = events.find((e) => e.event === "turn_end");
            expect(entry.ceilingMs).toBe(90_000);
            expect(entry.tolerant).toBe(true);
            expect(entry.tolerantBy).toBe("timeout_ms");
            expect(end.wallMs).toBe(1234);
            expect(end.queueWaitMs).toBe(56);
            expect(end.ceilingMs).toBe(90_000);
            expect(end.status).toBe("ok");
        }
        finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
    it("RF-NARR-ACCT-02: a hostile journal path NEVER breaks the turn", () => {
        // The journal is observability, not the contract: an unwritable project
        // root (here a null byte, which fs rejects) must not turn a working
        // script into a failed turn.
        const hostile = "/\u0000bad/root/.agent/events.log";
        const ceiling = resolveTurnCeilingMs({ timeoutMs: 5_000 });
        expect(() => appendTurnEntry(hostile, ceiling)).not.toThrow();
        expect(() => appendTurnEnd(hostile, ceiling, { wallMs: 1, queueWaitMs: 0, status: "ok" })).not.toThrow();
    });
    it("RF-NARR-ACCT-02: the session queue REPORTS how long the call waited", async () => {
        const waits = [];
        const gate = new Promise((resolve) => setTimeout(resolve, 5));
        const first = serializeSession("probe-root", () => gate);
        const second = serializeSession("probe-root", async () => "second", {
            onQueueWait: (ms) => waits.push(ms),
        });
        expect(await second).toBe("second");
        await first;
        expect(waits.length).toBe(1);
        expect(waits[0]).toBeGreaterThanOrEqual(1);
    });
});
