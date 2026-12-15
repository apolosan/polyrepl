// tests/unit/wasm-core-sentinel-totality.test.ts
//
// RF-WASM-11 (fix plan 2026-11-11-A, Passo 11; user report "WASM core call failed; using
// the TypeScript implementation - WASM core op 10 failed: TypeError: st.slice is not a
// function" on the first LUAREPL use). Root cause (reproduced): the core decodes a
// LEGITIMATE `ERR` frame to {"kind":"err","nonce":..,"error":"<script message>"} and the
// host mistook that `error` FIELD for the core failure envelope, which by the ABI contract
// is exactly {"error": "..."} (one key, `error_document` in crates/polyrepl-core/src/lib.rs).
// Every first script error of a session therefore printed the warning with the USER's
// message and dropped to the TypeScript path.
// Also: parseSentinelLine is total — a non-string line is "not a sentinel", never a throw.
//
// Real committed WASM core (no mock); console.warn observed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_OP } from "../../src/wasm/abi.js";
import { coreIfLoaded, loadCore, resetCoreForTests } from "../../src/wasm/core.js";
import { parseSentinelViaCoreSync, resetSyncCoreForTests } from "../../src/wasm/sync-ops.js";
import { hexEncode, parseSentinelLine } from "../../src/repl/protocol.js";
const PREFIXES = ["LUAREPL", "PYREPL", "JSREPL", "JULIAREPL", "LISPREPL", "SHREPL"];
const MESSAGES = [
    "TypeError: st.slice is not a function",
    "error",
    '{"error":"nested"}',
    "line one\nline two",
    "attempt to index a nil value (global 'x') — ação inválida",
];
let warn;
function coreWarnings() {
    return warn.mock.calls.filter((c) => String(c[0]).includes("WASM core call failed"));
}
beforeEach(async () => {
    resetCoreForTests();
    resetSyncCoreForTests();
    expect(await loadCore()).not.toBeNull();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
    warn.mockRestore();
    resetSyncCoreForTests();
    resetCoreForTests();
});
describe("RF-WASM-11: a legitimate ERR frame is decoded by the core, never reported as a core failure", () => {
    for (const prefix of PREFIXES) {
        it(`RF-WASM-11: ${prefix} ERR frames with arbitrary script messages decode through the core with no warning`, () => {
            for (const message of MESSAGES) {
                const line = `<<${prefix}:0a1b2c3d:ERR:${hexEncode(message)}>>`;
                const viaCore = parseSentinelViaCoreSync(line, prefix);
                expect(viaCore).toEqual({ kind: "err", nonce: "0a1b2c3d", error: message });
                expect(parseSentinelLine(line, prefix)).toEqual({ kind: "err", nonce: "0a1b2c3d", error: message });
            }
            expect(coreWarnings()).toEqual([]);
        });
    }
    it("RF-WASM-11: the FIRST frame of a fresh session being an ERR does not trip the one-shot failure latch", () => {
        const err = `<<LUAREPL:01020304:ERR:${hexEncode("TypeError: st.slice is not a function")}>>`;
        const ok = "<<LUAREPL:01020304:OK>>";
        expect(parseSentinelLine(err, "LUAREPL")).toMatchObject({ kind: "err" });
        expect(parseSentinelViaCoreSync(ok, "LUAREPL")).toMatchObject({ kind: "ok", nonce: "01020304" });
        expect(coreWarnings()).toEqual([]);
    });
    it("RF-WASM-11: a GENUINE core failure (the one-key error envelope) is still rejected", () => {
        const core = coreIfLoaded();
        expect(() => core.callJson(9999, {}, true)).toThrow(/unknown op 9999/);
        // the same op tolerated without rejectError hands the raw envelope back
        expect(core.callJson(9999, {}, false)).toEqual({ error: "unknown op 9999" });
        expect(CORE_OP.PARSE_SENTINEL).toBe(10);
    });
});
describe("RF-WASM-11: parseSentinelLine is total over non-string input", () => {
    const junk = [undefined, null, 42, { line: "<<LUAREPL:ab:OK>>" }, ["<<LUAREPL:ab:OK>>"], Buffer.from("<<LUAREPL:ab:OK>>")];
    it.each(junk.map((j) => [Object.prototype.toString.call(j), j]))("RF-WASM-11: a %s line is not a sentinel (null) and never throws, core warm or cold", (_label, value) => {
        expect(parseSentinelLine(value, "LUAREPL")).toBeNull();
        resetCoreForTests(); // cold core: the TypeScript path must be total too
        expect(parseSentinelLine(value, "LUAREPL")).toBeNull();
        expect(coreWarnings()).toEqual([]);
    });
});
