// tests/unit/repl/narrative-pool-reservation.test.ts
//
// RF-NARR-POOL-01..03: the shared narrative window must be SPENT BY RESERVATION,
// not first-come-first-served.
//
// Incident (2026-11-10, `.agent/events.log`): one turn ran
//   14:41:36.055  context specific   (sub-1, 11 242 ms)
//   14:41:36.090  reflection         (sub-2, 18 835 ms)
//   14:41:47.298  context merge      (sub-3,  8 767 ms)
//   14:41:54.926  reflection retry   (sub-4,  1 140 ms)
//   14:41:56.055  <- the shared 20 s window expires
//   14:41:56.066  reflection retry #2 -> aborted after 0 ms
// The [SITUATION] call was scheduled BEHIND the context chain, so it only ran
// after the window had expired: "NARRATIVE_DEADLINE_EXCEEDED: situation.query".
// The [REFLECTION] died the same way, because its escalation retry asked for
// TWICE the phase ceiling (3 072 tokens) and started at 18.9 s.
//
// Contract pinned here:
//   RF-NARR-POOL-01  the context chain cannot consume the window reserved for
//                    the [SITUATION] phase (the chain is budgeted, not free);
//   RF-NARR-POOL-02  the escalation retry keeps the PHASE ceiling: with the
//                    reasoning disabled the whole ceiling is answer room, so a
//                    doubled ceiling asks for a body the section cannot publish
//                    and cannot fit the 20 s window;
//   RF-NARR-POOL-03  the chain budget is derived from the window that is
//                    actually available (never a constant that can exceed it).
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { runLearnerPipeline, contextChainBudgetMs, SITUATION_PHASE_CAP_MS } from "../../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { createHostRegistryBackend } from "../../../src/rlm/backend.js";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { makeBudgetRegistry, fakeModel } from "../../helpers/budget-provider.js";
import { baseInput, makeClock, makeFakeQuery, makeTimers, MERGE, REFLECTION_SCORED, SITUATION_TEXT, SPECIFIC, tmpRoot, } from "../narrative-harness.js";
const ENV = "runtime facts: node 22, linux";
const roots = [];
afterEach(() => {
    for (const root of roots.splice(0)) {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
describe("RF-NARR-POOL-01: the context chain cannot starve the [SITUATION]", () => {
    it("RF-NARR-POOL-01: a slow context chain still leaves the situation its window", async () => {
        const root = tmpRoot("polyrepl-pool-reservation-");
        roots.push(root);
        rememberLearningActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeFakeQuery(clock.clock);
        // The provider is slow: every context call burns the window.
        fake.canned.set("specific", () => {
            clock.advance(7_000);
            return SPECIFIC;
        });
        fake.canned.set("merge", () => {
            clock.advance(7_000);
            return MERGE;
        });
        fake.canned.set("situation", SITUATION_TEXT);
        fake.canned.set("reflection", REFLECTION_SCORED);
        const result = await runLearnerPipeline(baseInput(root, clock.clock, timers, {
            llmQuery: fake.query,
            envBody: ENV,
            // A previous general makes the chain TWO calls (specific + merge).
            readContext: async () => ({ general: "The previous turn prepared the workspace.", turn: 1 }),
        }));
        // The situation CALL happened (it is not structurally last any more)...
        expect(fake.starts.some((s) => s.startsWith("situation"))).toBe(true);
        // ... and it produced the model's own text, not the deadline notice.
        expect(result.situationSection ?? "").not.toContain("NARRATIVE_DEADLINE_EXCEEDED");
        expect(result.situationSection ?? "").toContain("working copy");
    });
});
describe("RF-NARR-POOL-02: the escalation retry fits the phase", () => {
    it("RF-NARR-POOL-02: the retry asks for the phase ceiling, not twice it", async () => {
        // A provider that ignores the thinking budget: the first answer is
        // truncated inside the reasoning phase, so the retry is the normal path.
        const registry = makeBudgetRegistry({ reflection: "1. [what] Done." }, { truncateAll: true });
        const backend = createHostRegistryBackend(registry, fakeModel());
        const rlm = {
            llmQuery: async (prompt, opts) => backend.complete(prompt, opts),
        };
        const query = narrativeQueryFor(rlm, undefined, undefined, {
            maxTokens: 1536,
            thinkingBudgetTokens: 256,
        });
        await query?.("a reflection prompt");
        // RF-3110 (2026-11-16, exception d: owner instruction "Remova reasoning/thinking desde a primeira chamada"): rung 1 is already reasoning-off,
        // so this provider answers on the first call and the ceiling is the phase ceiling.
        expect(registry.calls.length).toBe(1);
        expect(registry.calls[0]?.truncated).toBe(false);
        // The reasoning is off, so the whole ceiling is answer room: never twice the phase ceiling.
        expect(registry.calls[0]?.ceiling).toBe(1536);
    });
});
describe("RF-NARR-POOL-03: the chain budget comes from the window", () => {
    it("RF-NARR-POOL-03: the chain gets the window minus the situation reserve", () => {
        expect(contextChainBudgetMs(20_000)).toBe(20_000 - SITUATION_PHASE_CAP_MS);
    });
    it("RF-NARR-POOL-03: a window that cannot hold the situation still lets the chain start", () => {
        // The window is burned by the call that RUNS: a chain that never starts
        // would leave the pipeline waiting on a phase the window never reached.
        expect(contextChainBudgetMs(1_000)).toBeGreaterThan(0);
        expect(contextChainBudgetMs(0)).toBe(0);
    });
    it("RF-NARR-POOL-03: the situation reserve never exceeds the window it protects", () => {
        expect(contextChainBudgetMs(20_000)).toBeLessThan(20_000);
        expect(SITUATION_PHASE_CAP_MS).toBeGreaterThan(0);
    });
});
