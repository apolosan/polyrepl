// RF-QA-09: serializeSession gate timer measures ONLY fn() execution, NOT
// the time spent waiting for prior calls on the same projectRoot. The
// setTimeout that backs the gate MUST start after the await on previousTail,
// otherwise a queued call inherits the prior call's wall-clock budget and is
// killed even though its own fn() never got a chance to run.
//
// Bug reproduced: setTimeout was armed BEFORE the await previousTail, so
// the 30s default gate consumed by the previous call's 30-60s cold-start
// PLUS the queued call's fn() time. Queue waits killed subsequent calls.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetSessionQueueForTests, serializeSession } from "../../src/tools/_session_queue.js";
describe("RF-QA-09: serializeSession gate timer excludes queue wait", () => {
    beforeEach(() => resetSessionQueueForTests());
    afterEach(() => resetSessionQueueForTests());
    it("RF-QA-09a: queued call with tight gate completes when queue wait exceeds gate budget", async () => {
        // Head holds the queue for ~250 ms (proxy for backend cold-start).
        const head = serializeSession("rootA", async () => {
            await new Promise((r) => setTimeout(r, 250));
            return "head";
        });
        // Tail queues behind head, its fn() resolves in ~20 ms.
        // Total wall-clock for tail: ~270 ms (queue wait) + ~20 ms (fn) = ~290 ms.
        // The tail's gate is 80 ms — under the FIX, the timer starts after the
        // 250 ms queue wait, so it sees only the 20 ms fn() execution and
        // resolves cleanly. Under the OLD code, the 80 ms timer starts at
        // call entry, fires during the queue wait, and rejects with
        // "serializeSession timeout after 80ms".
        const tail = serializeSession("rootA", async () => {
            await new Promise((r) => setTimeout(r, 20));
            return "tail";
        }, { timeoutMs: 80 });
        const results = await Promise.all([head, tail]);
        expect(results[0]).toBe("head");
        expect(results[1]).toBe("tail");
    });
});
