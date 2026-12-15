// RF-ACTION-TPUT-01..06: the [REFLECTION] `action:` line labels output size and reports REPL throughput
// (input bytes / execution time, adaptive B/s..GB/s, 1 KB = 1024 B).
import { describe, expect, it } from "vitest";
import { formatActionLine } from "../../../src/repl/action-line.js";
import { generateReflection } from "../../../src/repl/reflection.js";
import { mergeReflectionStages } from "../../../src/repl/reflection-stages.js";
const base = (o = {}) => ({
    input: "x", output: "", ok: true, stateKeys: [], durationMs: 1015, scriptBytes: 40, outputBytes: 643, dumpOk: true, ...o,
});
const line = (o = {}) => formatActionLine({ label: "lisp script", ok: true, inputBytes: 40, outputBytes: 643, durationMs: 1015, ...o });
describe("RF-ACTION-TPUT-01 format", () => {
    it("labels output size as `out` and appends adaptive throughput from INPUT bytes (not output bytes)", () => {
        expect(line()).toBe("action: lisp script → ok · out 643B (1015ms) · 39 B/s");
    });
    it("error status keeps the same shape", () => {
        expect(line({ ok: false })).toBe("action: lisp script → error · out 643B (1015ms) · 39 B/s");
    });
});
describe("RF-ACTION-TPUT-02 arithmetic + adaptive unit (1 KB = 1024 B, largest unit with value >= 1)", () => {
    it.each([
        [40, 1015, "39 B/s"], // 39.4 B/s: sub-KB shows whole bytes
        [10, 1000, "10 B/s"],
        [0, 10, "0 B/s"],
        [1, 3, "333 B/s"],
        [1023, 1000, "1023 B/s"],
        [1024, 1000, "1.00 KB/s"], // unit boundary
        [5000, 100, "48.83 KB/s"],
        [20000 * 1024, 1000, "19.53 MB/s"], // 20000 KB/s
        [1024 ** 2, 1000, "1.00 MB/s"],
        [1024 ** 3, 1000, "1.00 GB/s"],
        [5 * 1024 ** 3, 1000, "5.00 GB/s"],
        [2048 * 1024 ** 3, 1000, "2048.00 GB/s"], // GB/s is the cap
    ])("input=%iB over %ims → %s", (inputBytes, durationMs, expected) => {
        expect(line({ inputBytes, durationMs })).toContain(`· ${expected}`);
    });
    it("rounding never renders 1024 of a unit (promotes instead)", () => {
        expect(line({ inputBytes: 1023.9, durationMs: 1000 })).toContain("· 1.00 KB/s");
        expect(line({ inputBytes: 1024 ** 2 - 1, durationMs: 1000 })).toContain("· 1.00 MB/s");
    });
    it("throughput ignores output size", () => {
        expect(line({ outputBytes: 1 })).toContain("· 39 B/s");
        expect(line({ outputBytes: 9_999_999 })).toContain("· 39 B/s");
    });
});
describe("RF-ACTION-TPUT-03 degenerate durations never divide by zero", () => {
    it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])("duration %s → throughput omitted", (durationMs) => {
        const l = line({ durationMs });
        expect(l).not.toMatch(/B\/s/);
        expect(l).not.toMatch(/NaN|Infinity/);
        expect(l).toContain("out 643B");
    });
    it("fractional duration is truncated like before and still guarded", () => {
        expect(line({ durationMs: 0.4 })).not.toMatch(/B\/s/);
    });
});
describe("RF-ACTION-TPUT-04 both reflection paths render the same line", () => {
    it("generateReflection (legacy path) uses scriptBytes as input", async () => {
        const r = await generateReflection(base(), undefined, "lisp");
        expect(r.actionSummary).toBe("action: lisp script → ok · out 643B (1015ms) · 39 B/s");
    });
    it("mergeReflectionStages (split path) uses scriptBytes as input", () => {
        const r = mergeReflectionStages({ analysis: "1. [what] q?", llmUsed: true }, { llmUsed: false, cause: "no-model" }, base({ scriptBytes: 5000, durationMs: 100 }), undefined, "js");
        expect(r.actionSummary).toBe("action: js script → ok · out 643B (100ms) · 48.83 KB/s");
    });
});
describe("RF-ACTION-TPUT-05 fallback body embeds the new line verbatim", () => {
    it("degraded reflection carries the throughput line first", async () => {
        const r = await generateReflection(base());
        expect(r.analysis).toContain("action: lua script → ok · out 643B (1015ms) · 39 B/s");
    });
});
