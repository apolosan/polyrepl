// tests/unit/clm/hooks.test.ts
// RF-CLM-029: register and dispatch CLM hooks. 12 events supported.
import { beforeEach, describe, expect, it } from "vitest";
import { registerHook, unregisterHook, dispatchHook, clearHooks, getHookCount, } from "../../../src/clm/hooks.js";
describe("hooks (RF-CLM-029)", () => {
    beforeEach(() => clearHooks());
    it("RF-CLM-029: registerHook adds a handler and getHookCount reports it", () => {
        registerHook("session_start", () => { });
        expect(getHookCount("session_start")).toBe(1);
    });
    it("RF-CLM-029: dispatchHook invokes all registered handlers for an event", async () => {
        let a = 0;
        let b = 0;
        registerHook("turn_end", () => { a++; });
        registerHook("turn_end", () => { b++; });
        await dispatchHook("turn_end", { turnIndex: 1 });
        expect(a).toBe(1);
        expect(b).toBe(1);
    });
    it("RF-CLM-029: handlers are isolated per event", async () => {
        let calls = 0;
        registerHook("session_start", () => { calls++; });
        registerHook("agent_end", () => { calls++; });
        await dispatchHook("session_start", {});
        expect(calls).toBe(1);
    });
    it("RF-CLM-029: unregisterHook removes a specific handler", async () => {
        const handler = () => { throw new Error("should not be called"); };
        registerHook("turn_end", handler);
        expect(getHookCount("turn_end")).toBe(1);
        const ok = unregisterHook("turn_end", handler);
        expect(ok).toBe(true);
        expect(getHookCount("turn_end")).toBe(0);
        await dispatchHook("turn_end", {});
    });
    it("RF-CLM-029: dispatchHook returns the cancel flag set by any handler", async () => {
        registerHook("session_before_compact", () => ({ cancel: true }));
        const r = await dispatchHook("session_before_compact", {});
        expect(r.cancel).toBe(true);
    });
    it("RF-CLM-029: dispatchHook returns cancel:false when no handler cancels", async () => {
        registerHook("session_before_compact", () => undefined);
        const r = await dispatchHook("session_before_compact", {});
        expect(r.cancel).toBe(false);
    });
    it("RF-CLM-029: hooks are called in registration order", async () => {
        const order = [];
        registerHook("turn_end", () => { order.push(1); });
        registerHook("turn_end", () => { order.push(2); });
        registerHook("turn_end", () => { order.push(3); });
        await dispatchHook("turn_end", {});
        expect(order).toEqual([1, 2, 3]);
    });
});
