// RF-WASM-01 — the delegation battery: the ported functions must ACTUALLY run
// on the WASM core when it is available, and must keep working when it is not.
//
// The conformance suite proves the core is CORRECT. This suite proves the
// extension USES it — a core that is correct but never called is dead weight.
//
// Contract:
//   * with the core warm, the hot functions dispatch into the core;
//   * with the core cold (or the delegation disabled), the TypeScript
//     implementation runs and produces the SAME observable result;
//   * the observable result never depends on which path ran.
//
// Restriction 15: this battery adds coverage; it never weakens an existing
// test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_OP } from "../../src/wasm/abi.js";
import { loadCore, resetCoreForTests } from "../../src/wasm/core.js";
import { resetSyncCoreForTests, setSyncCoreEnabled } from "../../src/wasm/sync-ops.js";
import { parseSentinelLine, stripReplNoise } from "../../src/repl/protocol.js";
import { buildEnvelope } from "../../src/repl/envelope.js";
import { byTokens } from "../../src/rlm/chunking.js";
import { buildReflectionFallback, buildSituationFallback, } from "../../src/repl/narrative-fallback.js";
const ENV_LUA = { lua: "5.5.1", rep: "/tmp/lua", polyrepl: "0.26.0" };
describe("WASM core delegation (RF-WASM-01)", () => {
    beforeEach(() => {
        resetCoreForTests();
        resetSyncCoreForTests();
    });
    afterEach(() => {
        resetCoreForTests();
        resetSyncCoreForTests();
    });
    it("RF-WASM-01: with the core warm, parseSentinelLine dispatches into the core", async () => {
        const core = await loadCore();
        expect(core).not.toBeNull();
        const spy = vi.spyOn(core, "call");
        parseSentinelLine("<<LUAREPL:deadbeef:OK>>", "LUAREPL");
        expect(spy).toHaveBeenCalled();
        expect(spy.mock.calls[0]?.[0]).toBe(CORE_OP.PARSE_SENTINEL);
    });
    it("RF-WASM-01: with the core warm, stripReplNoise dispatches into the core", async () => {
        const core = await loadCore();
        const spy = vi.spyOn(core, "call");
        stripReplNoise("> print(1)\n1\n> ", { firstRead: false, sentLine: "print(1)" });
        expect(spy.mock.calls[0]?.[0]).toBe(CORE_OP.STRIP_NOISE);
    });
    it("RF-WASM-01: with the core warm, buildEnvelope dispatches into the core", async () => {
        const core = await loadCore();
        const spy = vi.spyOn(core, "call");
        buildEnvelope({
            env: ENV_LUA,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print(1)",
            output: "1",
        });
        expect(spy.mock.calls[0]?.[0]).toBe(CORE_OP.BUILD_ENVELOPE);
    });
    it("RF-WASM-01: with the core warm, byTokens dispatches into the core", async () => {
        const core = await loadCore();
        const spy = vi.spyOn(core, "call");
        byTokens(2)("the quick brown fox");
        expect(spy.mock.calls[0]?.[0]).toBe(CORE_OP.CHUNK_BY_TOKENS);
    });
    it("RF-WASM-01: with the core COLD, the TypeScript implementation runs and the result is unchanged", () => {
        // No loadCore() call — the core was never instantiated.
        expect(parseSentinelLine("<<LUAREPL:deadbeef:OK>>", "LUAREPL")).toEqual({
            kind: "ok",
            nonce: "deadbeef",
        });
        expect(byTokens(1)("abcdefgh")).toHaveLength(2);
    });
    it("RF-NARR-RES-06: with the core warm, buildReflectionFallback dispatches into the core", async () => {
        const core = await loadCore();
        expect(core).not.toBeNull();
        const spy = vi.spyOn(core, "call");
        buildReflectionFallback({
            reason: "PROVIDER_ERROR: 429",
            status: "error",
            durationMs: 5,
            bytes: 10,
            outputBytes: 3,
            stateDiff: "none",
            actionLine: "action: js script → error · 3B (5ms)",
            language: "js",
        });
        expect(spy).toHaveBeenCalled();
        expect(spy.mock.calls[0]?.[0]).toBe(CORE_OP.NARRATIVE_FALLBACK);
    });
    it("RF-NARR-RES-06: with the core warm, buildSituationFallback dispatches into the core", async () => {
        const core = await loadCore();
        expect(core).not.toBeNull();
        const spy = vi.spyOn(core, "call");
        buildSituationFallback({
            reason: "situation unavailable - no sub-LLM",
            envBody: "runtime facts: node 22, linux",
            language: "lua",
            turn: 3,
        });
        expect(spy).toHaveBeenCalled();
        expect(spy.mock.calls[0]?.[0]).toBe(CORE_OP.NARRATIVE_FALLBACK);
    });
    it("RF-NARR-RES-06: the fallback text is IDENTICAL on both paths — the delegation is transparent", async () => {
        const reflection = {
            reason: "PROVIDER_ERROR: 429",
            status: "error",
            durationMs: 1234.9,
            bytes: 42.5,
            outputBytes: 7,
            stateDiff: "added=[alpha] removed=[]",
            actionLine: "action: js script → error · 7B (1234ms)",
            language: "js",
        };
        const situation = {
            reason: "situation unavailable - quota",
            envBody: "runtime facts: node 22, linux",
            contextGeneral: "the agent fixed the budget",
            language: "python",
            turn: 3.9,
        };
        setSyncCoreEnabled(false);
        const reflectionTs = buildReflectionFallback(reflection);
        const situationTs = buildSituationFallback(situation);
        setSyncCoreEnabled(true);
        const core = await loadCore();
        expect(core).not.toBeNull();
        expect(buildReflectionFallback(reflection)).toBe(reflectionTs);
        expect(buildSituationFallback(situation)).toBe(situationTs);
        // The fractional values were truncated on BOTH paths (RF-NARR-RES-06).
        expect(reflectionTs).toContain("- duration_ms: 1234");
        expect(situationTs).toContain("- turn: 3");
    });
    it("RF-WASM-06: with the core COLD, the TypeScript implementation runs and the result is unchanged", () => {
        // No loadCore() call — the core was never instantiated.
        const text = buildReflectionFallback({
            reason: "sub-LLM not active",
            status: "ok",
            durationMs: 5,
            bytes: 10,
            outputBytes: 3,
            stateDiff: "none",
            actionLine: "action: lua script → ok · 3B (5ms)",
            language: "lua",
        });
        expect(text).toContain("- analysis: deterministic (no sub-LLM output)");
        expect(text).toContain("- duration_ms: 5");
        expect(text).toContain("sub-LLM not active");
    });
    it("RF-WASM-01: the observable result is IDENTICAL on both paths — the delegation is transparent", async () => {
        const args = { line: "<<LUAREPL:deadbeef:OK:6869>>", prefix: "LUAREPL" };
        setSyncCoreEnabled(false);
        const viaTypeScript = parseSentinelLine(args.line, args.prefix);
        setSyncCoreEnabled(true);
        const core = await loadCore();
        expect(core).not.toBeNull();
        const viaCore = parseSentinelLine(args.line, args.prefix);
        expect(viaCore).toEqual(viaTypeScript);
    });
    it("RF-WASM-01: a non-sentinel line yields null on BOTH paths — the shape is preserved", async () => {
        setSyncCoreEnabled(false);
        const viaTypeScript = parseSentinelLine("not a sentinel", "LUAREPL");
        setSyncCoreEnabled(true);
        await loadCore();
        const viaCore = parseSentinelLine("not a sentinel", "LUAREPL");
        expect(viaTypeScript).toBeNull();
        expect(viaCore).toBeNull();
    });
    it("RF-WASM-01: the envelope text is IDENTICAL on both paths", async () => {
        const input = {
            env: ENV_LUA,
            stateKeys: ["alpha", "beta"],
            agentVersion: 3,
            input: "print(1)",
            output: "1",
        };
        setSyncCoreEnabled(false);
        const viaTypeScript = buildEnvelope(input);
        setSyncCoreEnabled(true);
        await loadCore();
        const viaCore = buildEnvelope(input);
        expect(viaCore).toBe(viaTypeScript);
    });
});
