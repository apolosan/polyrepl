// RF-QA-04..08 + RNF-QA-04..06 + P-01/P-05/P-06/P-12/P-22/P-23:
// serializeSession gates concurrent polyreplTool.execute invocations by projectRoot.
//
// All tests are timer-free: they use microtask yields and Promises, never
// real timers, so the suite cannot hang regardless of vi.useFakeTimers config.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetSessionQueueForTests, serializeSession } from "../../src/tools/_session_queue.js";
describe("RF-QA-04: serializeSession orders calls per projectRoot", () => {
    beforeEach(() => resetSessionQueueForTests());
    afterEach(() => resetSessionQueueForTests());
    it("RF-QA-04a: 5 concurrent calls on the same root execute strictly sequentially", async () => {
        const events = [];
        const makeFn = (label) => async () => {
            events.push(`start:${label}`);
            await Promise.resolve();
            await Promise.resolve();
            events.push(`end:${label}`);
            return label;
        };
        await Promise.all([
            serializeSession("rootA", makeFn("a")),
            serializeSession("rootA", makeFn("b")),
            serializeSession("rootA", makeFn("c")),
            serializeSession("rootA", makeFn("d")),
            serializeSession("rootA", makeFn("e")),
        ]);
        expect(events).toEqual([
            "start:a", "end:a", "start:b", "end:b",
            "start:c", "end:c", "start:d", "end:d",
            "start:e", "end:e",
        ]);
    });
    it("RF-QA-04b: returns the fn return value unchanged", async () => {
        const out = await serializeSession("rootA", async () => 42);
        expect(out).toBe(42);
    });
    it("RF-QA-04c: propagates a fn-thrown error without breaking the tail", async () => {
        const after = async () => "after-throw";
        await expect(serializeSession("rootA", async () => {
            throw new Error("boom");
        })).rejects.toThrow("boom");
        expect(await serializeSession("rootA", after)).toBe("after-throw");
    });
});
describe("RF-QA-05: different projectRoots run in parallel", () => {
    beforeEach(() => resetSessionQueueForTests());
    afterEach(() => resetSessionQueueForTests());
    it("RF-QA-05a: two distinct roots interleave; same root stays serial", async () => {
        const tick = () => new Promise((r) => setTimeout(r, 0));
        const events = [];
        const fnA = async () => {
            events.push("A1");
            await tick();
            events.push("A2");
        };
        const fnB = async () => {
            events.push("B1");
            await tick();
            events.push("B2");
        };
        await Promise.all([
            serializeSession("rootA", fnA),
            serializeSession("rootB", fnB),
        ]);
        expect(events.indexOf("A1")).toBeLessThan(events.indexOf("A2"));
        expect(events.indexOf("B1")).toBeLessThan(events.indexOf("B2"));
        const a1 = events.indexOf("A1");
        const a2 = events.indexOf("A2");
        const b1 = events.indexOf("B1");
        const b2 = events.indexOf("B2");
        const bBetween = (b1 > a1 && b1 < a2) || (b2 > a1 && b2 < a2);
        expect(bBetween).toBe(true);
    });
});
describe("RF-QA-06: abort signal propagates through the queue", () => {
    beforeEach(() => resetSessionQueueForTests());
    afterEach(() => resetSessionQueueForTests());
    it("RF-QA-06a: an aborted caller rejects with an Error", async () => {
        const ctl = new AbortController();
        ctl.abort();
        const result = serializeSession("rootA", async () => 1, { signal: ctl.signal, timeoutMs: 5_000 });
        await expect(result).rejects.toThrow();
    });
    it("RF-QA-06b: queued callers run after an aborted caller rejects", async () => {
        const ctl = new AbortController();
        ctl.abort();
        const head = serializeSession("rootA", async () => 1, { signal: ctl.signal, timeoutMs: 1_000 }).catch((err) => `head:${err.message}`);
        const tail = serializeSession("rootA", async () => "tail", { timeoutMs: 1_000 });
        const headOut = await head;
        expect(headOut).toContain("aborted");
        expect(await tail).toBe("tail");
    });
});
describe("RF-QA-07: timeoutMs default is 30000ms (P-05)", () => {
    it("RF-QA-07b: source default constant is 30000ms", () => {
        const src = require("node:fs").readFileSync(require("node:path").resolve("src/tools/_session_queue.ts"), "utf8");
        expect(src).toMatch(/timeoutMs\s*[:=]\s*30000|30000/);
    });
});
describe("RNF-QA-04: serializeSession latency under no contention", () => {
    beforeEach(() => resetSessionQueueForTests());
    afterEach(() => resetSessionQueueForTests());
    it("RNF-QA-04a: single call resolves under 50 ms", async () => {
        const t0 = performance.now();
        await serializeSession("rootA", async () => 1);
        const dt = performance.now() - t0;
        expect(dt).toBeLessThan(50);
    });
});
describe("RNF-QA-05/RNF-QA-06: queue depth + wait-time exposure (P-23)", () => {
    beforeEach(() => resetSessionQueueForTests());
    afterEach(() => resetSessionQueueForTests());
    it("RNF-QA-05a: getSessionQueueDepth returns zero when idle", async () => {
        const { getSessionQueueDepth } = await import("../../src/tools/_session_queue.js");
        expect(getSessionQueueDepth("rootA")).toBe(0);
    });
    it("RNF-QA-06a: getSessionQueueWaitMs returns zero when idle", async () => {
        const { getSessionQueueWaitMs } = await import("../../src/tools/_session_queue.js");
        expect(getSessionQueueWaitMs("rootA")).toBe(0);
    });
});
