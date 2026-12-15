// RF-ACTION-TPUT-04 / RF-WASM-03/04/06 — the SHIPPED core renders the [REFLECTION] action line exactly
// like the TypeScript spec, and formatActionLine degrades to the spec when the core is unavailable.
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CORE_OP } from "../../src/wasm/abi.js";
import { loadCore, resetCoreForTests } from "../../src/wasm/core.js";
import { formatActionLineViaCoreSync, resetSyncCoreForTests, setSyncCoreEnabled } from "../../src/wasm/sync-ops.js";
import { formatActionLine } from "../../src/repl/action-line.js";
const CASES = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", "fixtures", "wasm-core", "action-line-corpus.json"), "utf8")).cases;
const base = { label: "js script", ok: true, inputBytes: 40, outputBytes: 643, durationMs: 1015 };
describe("ACTION_LINE core op", () => {
    beforeEach(() => { resetCoreForTests(); resetSyncCoreForTests(); });
    it("RF-WASM-03: the shipped binary reproduces every golden case or defers it with a structured error", async () => {
        const core = await loadCore();
        expect(core).not.toBeNull();
        let exact = 0;
        for (const c of CASES) {
            const r = core.callJson(CORE_OP.ACTION_LINE, c.input);
            if (r.text !== undefined) {
                expect(r.text, c.id).toBe(c.expected);
                exact++;
            }
            else
                expect(r.error, c.id).toEqual(expect.any(String));
        }
        expect(exact).toBeGreaterThan(1000);
    });
    it("RF-WASM-04: formatActionLine returns the core's answer once warm and the spec's when cold, identically", async () => {
        const cold = CASES.map((c) => formatActionLine(c.input));
        await loadCore();
        expect(formatActionLineViaCoreSync(base)).toBe("action: js script → ok · out 643B (1015ms) · 39 B/s");
        expect(CASES.map((c) => formatActionLine(c.input))).toEqual(cold);
        expect(cold).toEqual(CASES.map((c) => c.expected));
    });
    it("RF-WASM-06: non-finite numbers and a disabled core yield null so the TypeScript spec renders", async () => {
        await loadCore();
        expect(formatActionLineViaCoreSync({ ...base, durationMs: Number.NaN })).toBeNull();
        expect(formatActionLineViaCoreSync({ ...base, inputBytes: Number.POSITIVE_INFINITY })).toBeNull();
        expect(formatActionLineViaCoreSync({ ...base, outputBytes: Number.NaN })).toBeNull();
        expect(formatActionLineViaCoreSync({ ...base, durationMs: 1e-7 })).toBeNull(); // exponent form: spec only
        setSyncCoreEnabled(false);
        expect(formatActionLineViaCoreSync(base)).toBeNull();
        expect(formatActionLine({ ...base, durationMs: Number.NaN })).toBe("action: js script → ok · out 643B (0ms)");
    });
    it("RF-WASM-02: a lone surrogate in the label does not trap the core; the line stays well-formed", async () => {
        await loadCore();
        const label = "a\ud800b";
        expect(formatActionLine({ ...base, label })).toContain(`action: ${label} → ok`);
    });
});
