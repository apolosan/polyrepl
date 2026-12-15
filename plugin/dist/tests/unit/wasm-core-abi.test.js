// RF-WASM-01 — the WASM core ABI battery.
//
// The core is a `wasm32-unknown-unknown` module: it imports NOTHING from the
// host. These tests pin that contract and the host-side rules that follow
// from it:
//
//   * zero host imports — no WASI shim, no runtime dependency;
//   * instantiation is cheap (the extension pays it once, lazily);
//   * malformed input yields a structured error, never a trap;
//   * the arena is reset between calls (no unbounded growth);
//   * the memory view is re-created after `memory.grow` (a detached buffer
//     would silently corrupt every result);
//   * UTF-8 survives the round-trip, including multi-byte characters;
//   * a MISSING binary degrades to `null` instead of breaking the session.
//
// Restriction 15: this battery adds coverage. It never weakens an existing
// test.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_OP } from "../../src/wasm/abi.js";
import { isCoreAvailable, loadCore, resetCoreForTests, resolveCorePath, setCorePathOverride, } from "../../src/wasm/core.js";
describe("WASM core ABI (RF-WASM-01)", () => {
    beforeEach(() => {
        resetCoreForTests();
    });
    afterEach(() => {
        resetCoreForTests();
    });
    it("RF-WASM-01: the core binary is present in the package — the compiled artifact ships with the extension", () => {
        expect(isCoreAvailable()).toBe(true);
        expect(resolveCorePath()).not.toBeNull();
    });
    it("RF-WASM-01: the core imports NOTHING from the host — no WASI shim, no runtime dependency", async () => {
        const path = resolveCorePath();
        const module = await WebAssembly.compile(readFileSync(path));
        expect(WebAssembly.Module.imports(module)).toEqual([]);
    });
    it("RF-WASM-01: the core instantiates in under 5 ms — the extension pays this once, lazily", async () => {
        const core = await loadCore();
        expect(core).not.toBeNull();
        const path = resolveCorePath();
        const module = await WebAssembly.compile(readFileSync(path));
        const started = performance.now();
        new WebAssembly.Instance(module, {});
        expect(performance.now() - started).toBeLessThan(5);
    });
    it("RF-WASM-01: loadCore() returns the SAME instance on repeated calls — the core is loaded once", async () => {
        const first = await loadCore();
        const second = await loadCore();
        expect(first).not.toBeNull();
        expect(second).toBe(first);
    });
    it("RF-WASM-01: the echo op returns the payload bytes unchanged", async () => {
        const core = (await loadCore());
        const payload = new TextEncoder().encode("hello wasm");
        expect(core.call(CORE_OP.ECHO, payload)).toEqual(payload);
    });
    it("RF-WASM-01: the JSON op counts members and sums integers", async () => {
        const core = (await loadCore());
        const result = core.callJson(CORE_OP.JSON_SUM, {
            a: 1,
            b: 2,
            c: 40,
            d: "text",
        });
        expect(result.keys).toBe(4);
        expect(result.sum).toBe(43);
    });
    it("RF-WASM-01: malformed input yields a structured error — the host never traps", async () => {
        const core = (await loadCore());
        const raw = core.call(CORE_OP.JSON_SUM, new TextEncoder().encode("{not json"));
        const parsed = JSON.parse(new TextDecoder().decode(raw));
        expect(parsed.error).toMatch(/invalid json/);
    });
    it("RF-WASM-01: an unknown op yields a structured error — the host never traps", async () => {
        const core = (await loadCore());
        const raw = core.call(9999, new Uint8Array());
        const parsed = JSON.parse(new TextDecoder().decode(raw));
        expect(parsed.error).toBe("unknown op 9999");
    });
    it("RF-WASM-01: the arena is reset between calls — repeated calls do not grow the arena", async () => {
        const core = (await loadCore());
        const payload = new TextEncoder().encode("x".repeat(4096));
        // The first call may grow the arena to fit the payload; after that the
        // arena must be REUSED, not re-allocated per call.
        core.call(CORE_OP.ECHO, payload);
        const before = core.memory.buffer.byteLength;
        for (let i = 0; i < 200; i++)
            core.call(CORE_OP.ECHO, payload);
        expect(core.memory.buffer.byteLength).toBe(before);
    });
    it("RF-WASM-01: the memory view survives a memory.grow — a detached buffer would corrupt every result", async () => {
        const core = (await loadCore());
        // Force the memory to grow beyond the initial pages.
        core.memory.grow(4);
        const payload = new TextEncoder().encode("after grow");
        expect(core.call(CORE_OP.ECHO, payload)).toEqual(payload);
    });
    it("RF-WASM-01: multi-byte UTF-8 survives the round-trip", async () => {
        const core = (await loadCore());
        const payload = new TextEncoder().encode("acentuação — ação ✅ 😀");
        expect(core.call(CORE_OP.ECHO, payload)).toEqual(payload);
    });
    it("RF-WASM-01: an empty payload is handled without a trap", async () => {
        const core = (await loadCore());
        expect(core.call(CORE_OP.ECHO, new Uint8Array())).toEqual(new Uint8Array());
    });
    it("RF-WASM-01: every abi.ts op doc comment sits on the symbol it describes", () => {
        const src = readFileSync(join(import.meta.dirname, "..", "..", "src", "wasm", "abi.ts"), "utf8");
        const docImmediatelyAbove = (symbol) => {
            const idx = src.indexOf(symbol);
            expect(idx, `${symbol} must exist in abi.ts`).toBeGreaterThan(0);
            const match = /\/\*\*([\s\S]*?)\*\/\s*$/.exec(src.slice(0, idx));
            return match?.[1] ?? null;
        };
        expect(docImmediatelyAbove("CONTEXT_PARSE_READ_OUTPUT: 52")).toContain("parseContextReadOutput");
        expect(docImmediatelyAbove("NARRATIVE_FALLBACK: 60")).toContain("narrative-fallback");
        expect(docImmediatelyAbove("PARSE_SENTINEL: 10")).toContain("parseSentinelLine");
        expect(docImmediatelyAbove("CONTEXT_FIND_BY_TOPIC: 51")).toContain("findContextByTopic");
    });
    it("RF-WASM-01: every ops.ts function doc comment sits on the function it describes", () => {
        const src = readFileSync(join(import.meta.dirname, "..", "..", "src", "wasm", "ops.ts"), "utf8");
        const docImmediatelyAbove = (symbol) => {
            const idx = src.indexOf(symbol);
            expect(idx, `${symbol} must exist in ops.ts`).toBeGreaterThan(0);
            const match = /\/\*\*([\s\S]*?)\*\/\s*$/.exec(src.slice(0, idx));
            return match?.[1] ?? null;
        };
        expect(docImmediatelyAbove("export async function narrativeFallbackViaCore")).toContain("RF-NARR-RES-06");
        expect(docImmediatelyAbove("export async function parseSentinelViaCore")).toContain("sentinel");
        // The stray sentinel doc must not sit above narrativeFallbackViaCore.
        expect(/Parse one REPL sentinel frame[\s\S]{0,200}export async function narrativeFallbackViaCore/.test(src)).toBe(false);
    });
    it("RF-WASM-06: a MISSING binary degrades to null — the extension keeps working", async () => {
        setCorePathOverride(null);
        expect(resolveCorePath()).toBeNull();
        expect(isCoreAvailable()).toBe(false);
        await expect(loadCore()).resolves.toBeNull();
    });
    it("RF-WASM-06: a CORRUPT binary degrades to null instead of crashing the session", async () => {
        const dir = mkdtempSync(join(tmpdir(), "polyrepl-core-bad-"));
        const bad = join(dir, "polyrepl_core.wasm");
        // Not a WebAssembly module at all — the magic number is wrong.
        writeFileSync(bad, Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x02, 0x00, 0x00, 0x00]));
        setCorePathOverride(bad);
        await expect(loadCore()).resolves.toBeNull();
        rmSync(dir, { recursive: true, force: true });
    });
});
