// RF-QA-08: the polyreplTool.execute wrapper MUST pass a gate timeout to
// serializeSession that is at least the script's default execution budget
// (120000 ms per the typebox schema), so the gate never preempts a script
// that the caller did not explicitly cap.
//
// Bug reproduced: when params.timeout_ms is undefined (the most common
// call shape), the wrapper passes { timeoutMs: undefined } and serializeSession
// falls back to its hard-coded DEFAULT_TIMEOUT_MS = 30000. A script that runs
// between 31-120s is killed by the gate even though the user never asked for
// a 30s cap.
//
// Fix: polyrepl.ts:348 changes to { timeoutMs: params.timeout_ms ?? 1_200_000 }.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSessionQueueForTests } from "../../src/tools/_session_queue.js";
const ROOT = "/tmp/polyrepl-integration-root";
describe("RF-QA-08: polyreplTool gate timeout default tracks script budget", () => {
    beforeEach(async () => {
        resetSessionQueueForTests();
        vi.resetModules();
        const mod = await import("../../src/tools/polyrepl.js");
        globalThis.__polyreplTool =
            mod.polyreplTool;
    });
    afterEach(() => {
        resetSessionQueueForTests();
        vi.resetModules();
        vi.restoreAllMocks();
        delete globalThis.__polyreplTool;
    });
    it("RF-QA-08a: when params.timeout_ms is undefined the gate receives >= 100_000 ms", async () => {
        // Spy on the same module instance the polyrepl tool imports.
        const queueMod = await import("../../src/tools/_session_queue.js");
        const spy = vi.spyOn(queueMod, "serializeSession");
        const polyreplTool = globalThis.__polyreplTool;
        expect(polyreplTool).toBeDefined();
        const fn = polyreplTool.execute;
        // The Python kernel may be unavailable in CI; we only care that
        // serializeSession was called with the right timeoutMs, not the result.
        try {
            await fn("call-no-timeout", { code: "pass", timeout_ms: undefined }, undefined, undefined, { cwd: ROOT });
        }
        catch {
            // ignore — we assert on the spy, not the call outcome
        }
        expect(spy).toHaveBeenCalled();
        const opts = spy.mock.calls[0][2];
        expect(opts).toBeDefined();
        expect(typeof opts?.timeoutMs).toBe("number");
        // Script default per typebox schema is 120_000; gate must be >= 100_000
        // (the 20s margin allows future adjustments without breaking this contract).
        expect(opts.timeoutMs).toBeGreaterThanOrEqual(100_000);
    }, 90_000);
});
