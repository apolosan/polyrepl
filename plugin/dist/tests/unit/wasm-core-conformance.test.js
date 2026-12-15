// RF-WASM-01 — the conformance battery for the SHIPPED WASM core.
//
// The golden corpus (`tests/fixtures/wasm-core/corpus.json`) was captured
// from the TypeScript implementation, which is the executable specification
// of the pure core. This battery replays every case through the BINARY THAT
// SHIPS with the extension and asserts the result matches.
//
// This is the gate that proves the shipped artifact is correct — the Rust
// crate has its own replay, but that one proves the SOURCE is correct; this
// one proves the PUBLISHED BYTE-LEVEL artifact is.
//
// Restriction 15: this battery adds coverage; it never weakens an existing
// test.
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CORE_OP } from "../../src/wasm/abi.js";
import { loadCore, resetCoreForTests } from "../../src/wasm/core.js";
import { buildReflectionFallback } from "../../src/repl/narrative-fallback.js";
const CORPUS = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", "fixtures", "wasm-core", "corpus.json"), "utf8"));
/** Normalize a corpus expectation into the shape the core returns. */
function normalize(caseOp, expected) {
    const exp = expected;
    switch (caseOp) {
        case "PARSE_SENTINEL": {
            const kind = exp && typeof exp === "object" && typeof exp.kind === "string" ? exp.kind : null;
            const out = { kind };
            if (exp && typeof exp === "object") {
                for (const key of ["nonce", "payload", "error"]) {
                    if (key in exp)
                        out[key] = exp[key];
                }
            }
            return out;
        }
        case "STRIP_NOISE":
            return { text: typeof exp === "string" ? exp : "" };
        case "CHUNK_BY_TOKENS":
            return { chunks: expected };
        case "BUILD_ENVELOPE":
            return { text: typeof exp === "string" ? exp : "" };
        case "TRUNCATE_HEAD":
            return expected;
        case "NARRATIVE_FALLBACK":
            return { text: typeof exp === "string" ? exp : "" };
        default:
            throw new Error(`unknown op in corpus: ${caseOp}`);
    }
}
const OP_IDS = {
    PARSE_SENTINEL: CORE_OP.PARSE_SENTINEL,
    STRIP_NOISE: CORE_OP.STRIP_NOISE,
    CHUNK_BY_TOKENS: CORE_OP.CHUNK_BY_TOKENS,
    BUILD_ENVELOPE: CORE_OP.BUILD_ENVELOPE,
    TRUNCATE_HEAD: CORE_OP.TRUNCATE_HEAD,
    NARRATIVE_FALLBACK: CORE_OP.NARRATIVE_FALLBACK,
};
describe("WASM core conformance against the golden corpus (RF-WASM-01)", () => {
    beforeEach(() => {
        resetCoreForTests();
    });
    it("RF-WASM-01: the corpus is non-empty and covers every ported op", () => {
        expect(CORPUS.cases.length).toBeGreaterThan(0);
        const ops = new Set(CORPUS.cases.map((c) => c.op));
        for (const required of [
            "PARSE_SENTINEL",
            "STRIP_NOISE",
            "CHUNK_BY_TOKENS",
            "BUILD_ENVELOPE",
            "TRUNCATE_HEAD",
            "NARRATIVE_FALLBACK",
        ]) {
            expect(ops.has(required)).toBe(true);
        }
    });
    it("RF-NARR-RES-06: the corpus pins BOTH fallback texts as the shared TypeScript↔Rust contract", () => {
        // Finding 5: the golden vector IS the shared contract between the two
        // hand-written copies of the fallback strings — no third copy may exist.
        const narrative = CORPUS.cases.filter((c) => c.op === "NARRATIVE_FALLBACK");
        const kinds = new Set(narrative.map((c) => c.input.kind));
        expect(kinds).toEqual(new Set(["reflection", "situation"]));
    });
    it("RF-NARR-RES-06: the corpus carries a FRACTIONAL golden vector — integers alone cannot pin truncation", () => {
        const fractional = CORPUS.cases.find((c) => c.op === "NARRATIVE_FALLBACK" && /\d+\.\d+/.test(JSON.stringify(c.input)));
        expect(fractional, "a narrative case with fractional numeric values").toBeDefined();
        const expected = String(fractional.expected);
        // The specification TRUNCATES (Math.trunc) — never echoes the fraction, never falls to 0.
        expect(expected).toContain("- duration_ms: 1234");
        expect(expected).not.toContain("1234.9");
        expect(expected).not.toContain("duration_ms: 0");
    });
    it("RF-NARR-RES-06: the shipped binary truncates fractional values like the TypeScript spec", async () => {
        const fields = {
            reason: "PROVIDER_ERROR: 429",
            status: "error",
            durationMs: 1234.9,
            bytes: 42.5,
            outputBytes: 7.9,
            stateDiff: "added=[alpha] removed=[]",
            actionLine: "action: js script → error · 7B (1234ms)",
            language: "js",
        };
        // Compute the TypeScript expectation FIRST, while the core is still cold
        // (beforeEach reset it) — after loadCore() the spec fn itself would route
        // through the core and the comparison would become tautological.
        const expected = buildReflectionFallback(fields);
        const core = await loadCore();
        expect(core).not.toBeNull();
        const viaBinary = core.callJson(CORE_OP.NARRATIVE_FALLBACK, {
            kind: "reflection",
            ...fields,
        });
        expect(viaBinary.text).toBe(expected);
        expect(viaBinary.text).toContain("- duration_ms: 1234");
    });
    it("RF-WASM-01: the shipped binary reproduces EVERY golden case", async () => {
        const core = await loadCore();
        expect(core).not.toBeNull();
        // JSON key ORDER is not part of the contract (the host parses the result
        // into an object); the CONTENT is. String payloads (envelope, noise) are
        // compared byte-for-byte by the dedicated case below.
        for (const c of CORPUS.cases) {
            const actual = core.callJson(OP_IDS[c.op], c.input);
            expect(actual, `golden case ${c.id} diverged`).toEqual(normalize(c.op, c.expected));
        }
    });
    it("RF-WASM-01: the envelope case is byte-identical — the envelope is a wire format", async () => {
        const core = await loadCore();
        const c = CORPUS.cases.find((x) => x.id === "build-envelope/lua");
        expect(c).toBeDefined();
        const actual = core.callJson(CORE_OP.BUILD_ENVELOPE, c.input);
        expect(actual.text).toBe(c.expected);
    });
});
