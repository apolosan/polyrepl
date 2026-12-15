// RF-SH-007 + RF-SH-008 + audit patch P-01: Node bridge sentinel protocol
// wraps user code with monotonic MARK_<turn>_<pid> sentinels and parses
// exactly between START and END. Fuzz-test defends against prior-sentinel
// output collision (audit F-01).
import { describe, expect, it } from "vitest";
import { buildSentinelPrefix, buildSentinelSuffix, buildTurnPayload, parseBridgeOutput, } from "../../src/shell/bridge.mjs";
describe("shell bridge sentinel protocol (RF-SH-007/008, P-01)", () => {
    it("RF-SH-007a: prefixes monotonic nonce via MARK_<turn>_<pid> (audit P-01)", () => {
        const p = buildSentinelPrefix("42_999");
        expect(p).toMatch(/POLYREPL_MARK_42_999_START/);
    });
    it("RF-SH-007b: suffixes the matching END sentinel + state persist + exit propagation", () => {
        const s = buildSentinelSuffix("42_999");
        expect(s).toMatch(/POLYREPL_MARK_42_999_END/);
        expect(s).toContain("declare -p AGENT_STATE");
    });
    it("RF-SH-007c: buildTurnPayload concatenates prefix + user code + suffix", () => {
        const payload = buildTurnPayload("echo hi", "ab_99");
        expect(payload).toContain("echo hi");
        expect(payload).toMatch(/POLYREPL_MARK_ab_99_START/);
        expect(payload).toMatch(/POLYREPL_MARK_ab_99_END/);
    });
    it("RF-SH-008a: parseBridgeOutput returns the slice between start and end (inclusive)", () => {
        const stdout = [
            "noise-before",
            "POLYREPL_MARK_1_77_START",
            "captured output",
            "POLYREPL_MARK_1_77_END",
            "noise-after",
        ].join("\n");
        const captured = parseBridgeOutput(stdout, "1_77");
        expect(captured).toBe("captured output");
    });
    it("RF-SH-008b: fuzz — user script emits a prior sentinel; parser still returns only inner content", () => {
        const stdout = "POLYREPL_MARK_1_77_START\n" +
            "POLYREPL_MARK_0_99_START\nPOLYREPL_MARK_0_99_END\n" +
            "inner-after-other-marker\n" +
            "POLYREPL_MARK_1_77_END\n";
        const captured = parseBridgeOutput(stdout, "1_77");
        expect(captured).not.toContain("POLYREPL_MARK_0_99_END");
        expect(captured).toBe("inner-after-other-marker");
    });
    it("RF-SH-008c: parseBridgeOutput throws on missing start sentinel (defensive parse error)", () => {
        expect(() => parseBridgeOutput("no markers here", "9_9")).toThrow(/start sentinel/i);
    });
    it("RF-SH-008d: parseBridgeOutput throws on missing end sentinel (timeout/early exit)", () => {
        expect(() => parseBridgeOutput("POLYREPL_MARK_9_9_START\nonly start\n", "9_9")).toThrow(/end sentinel/i);
    });
});
