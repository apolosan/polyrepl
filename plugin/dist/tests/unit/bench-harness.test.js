// RF-WASM-01 / RNF-WASM-01 — Phase 0 baseline harness contract.
//
// The harness is the measurement instrument for the WASM reset. A silently
// broken benchmark is worse than none: it would certify a regression as an
// improvement. These tests pin the SHAPE of the emitted record and the
// arithmetic of the delta, not the absolute numbers (those vary per host).
//
// The pure functions live in bench/pi-startup.bench.ts; the spawning part is
// intentionally NOT exercised here (it costs seconds and needs a real pi
// binary), so only the contract is asserted.
import { describe, expect, it } from "vitest";
import { computeStartupDelta, parseExtensionImportMs, } from "../../bench/pi-startup.bench.js";
const RECORD = {
    label: "baseline",
    wallClockMs: 5490,
    extensionImportMs: null,
};
describe("pi-startup bench harness (RF-WASM-01, RNF-WASM-01)", () => {
    it("RF-WASM-01: parseExtensionImportMs reads the PI_TIMING extension import line — extension import time in ms", () => {
        const stderr = [
            "--- Startup Timings: extensions ---",
            "  /home/u/polyrepl/dist/index.js module import: 1265ms",
            "  /home/u/polyrepl/dist/index.js factory: 1ms",
            "  /home/u/other/index.ts module import: 248ms",
        ].join("\n");
        expect(parseExtensionImportMs(stderr, "/home/u/polyrepl/dist/index.js")).toBe(1265);
    });
    it("RF-WASM-01: parseExtensionImportMs returns null when the extension is absent from the timings — absent extension is not zero", () => {
        const stderr = [
            "--- Startup Timings: extensions ---",
            "  /home/u/other/index.ts module import: 248ms",
        ].join("\n");
        expect(parseExtensionImportMs(stderr, "/home/u/polyrepl/dist/index.js")).toBeNull();
    });
    it("RF-WASM-01: parseExtensionImportMs tolerates a path prefix match — pi may report a resolved path", () => {
        const stderr = "  /home/u/polyrepl/dist/index.js module import: 900ms";
        expect(parseExtensionImportMs(stderr, "/home/u/polyrepl/dist/index.js")).toBe(900);
    });
    it("RNF-WASM-01: computeStartupDelta reports the extension startup cost as a non-negative delta", () => {
        const delta = computeStartupDelta({ label: "baseline", wallClockMs: 5490, extensionImportMs: null }, { label: "with-extension", wallClockMs: 6980, extensionImportMs: 1265 });
        expect(delta.deltaMs).toBe(1490);
        expect(delta.extensionImportMs).toBe(1265);
        expect(delta.baselineMs).toBe(5490);
        expect(delta.withExtensionMs).toBe(6980);
        expect(delta.deltaMs).toBeGreaterThanOrEqual(0);
    });
    it("RNF-WASM-01: computeStartupDelta is deterministic for identical inputs — the same measurement must not drift", () => {
        const a = computeStartupDelta(RECORD, { ...RECORD, label: "with-extension", wallClockMs: 6980, extensionImportMs: 1265 });
        const b = computeStartupDelta(RECORD, { ...RECORD, label: "with-extension", wallClockMs: 6980, extensionImportMs: 1265 });
        expect(a).toEqual(b);
    });
    it("RNF-WASM-01: computeStartupDelta keeps a negative delta visible — a faster baseline must not be silently clamped", () => {
        const delta = computeStartupDelta({ label: "baseline", wallClockMs: 9000, extensionImportMs: null }, { label: "with-extension", wallClockMs: 3000, extensionImportMs: 100 });
        expect(delta.deltaMs).toBe(-6000);
    });
});
