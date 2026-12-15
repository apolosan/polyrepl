// RF-WASM-01 (Phase 4) — the truncation port must match pi's implementation
// EXACTLY.
//
// pi's `truncateHead` is the reference: it decides the 50KB/2000-line output
// cap of every REPL turn. The port in `src/repl/truncate.ts` (and its Rust
// twin in the WASM core) replaces it so the extension no longer needs the
// host runtime on the hot path. A divergence here would silently change the
// output a model sees — so this battery is a DIFFERENTIAL test against pi's
// own implementation over a matrix of inputs.
//
// Restriction 15: this battery adds coverage; it never weakens an existing
// test.
import { describe, expect, it } from "vitest";
import { truncateHead as piTruncateHead } from "@earendil-works/pi-coding-agent";
import { truncateHead, byteLength, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "../../src/repl/truncate.js";
/** The input matrix: every branch of the truncation logic. */
const CASES = [
    { name: "empty", content: "" },
    { name: "single line", content: "hello" },
    { name: "trailing newline", content: "a\nb\n" },
    { name: "many lines under the line limit", content: Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n") },
    { name: "line limit hit", content: Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n"), maxLines: 10 },
    { name: "exactly the line limit", content: Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n"), maxLines: 10 },
    { name: "byte limit hit", content: Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n"), maxBytes: 50 },
    { name: "exactly the byte limit", content: "0123456789", maxBytes: 10 },
    { name: "first line exceeds the byte limit", content: "x".repeat(200), maxBytes: 10 },
    { name: "multi-byte characters", content: "acentuação ✅ 😀\n".repeat(20), maxBytes: 60 },
    { name: "empty lines", content: "\n\n\n", maxLines: 2 },
    { name: "single long line then more", content: `${"a".repeat(50)}\n${"b".repeat(50)}`, maxBytes: 60 },
    { name: "zero line limit", content: "a\nb\nc", maxLines: 0 },
    { name: "zero byte limit", content: "abc", maxBytes: 0 },
    { name: "trailing newline with a line limit", content: "a\nb\nc\n", maxLines: 2 },
];
describe("truncation parity with the pi host implementation (RF-WASM-01)", () => {
    it("RF-WASM-01: the port matches pi's truncateHead on every matrix case", () => {
        for (const c of CASES) {
            const options = { maxLines: c.maxLines, maxBytes: c.maxBytes };
            const mine = truncateHead(c.content, options);
            const theirs = piTruncateHead(c.content, options);
            expect(mine, `case "${c.name}" diverged`).toEqual(theirs);
        }
    });
    it("RF-WASM-01: the port matches pi's DEFAULT limits", () => {
        expect(DEFAULT_MAX_LINES).toBe(2000);
        expect(DEFAULT_MAX_BYTES).toBe(50 * 1024);
    });
    it("RF-WASM-01: byteLength counts UTF-8 bytes, not characters", () => {
        expect(byteLength("abc")).toBe(3);
        expect(byteLength("acentuação")).toBe(12);
        expect(byteLength("✅")).toBe(3);
    });
    it("RF-WASM-01: content under both limits is returned untouched", () => {
        const r = truncateHead("hello\nworld");
        expect(r.truncated).toBe(false);
        expect(r.truncatedBy).toBeNull();
        expect(r.content).toBe("hello\nworld");
        expect(r.totalLines).toBe(2);
    });
    it("RF-WASM-01: a first line over the byte limit yields empty content and the flag", () => {
        const r = truncateHead("x".repeat(100), { maxBytes: 10 });
        expect(r.content).toBe("");
        expect(r.firstLineExceedsLimit).toBe(true);
        expect(r.truncatedBy).toBe("bytes");
        expect(r.outputLines).toBe(0);
    });
    it("RF-WASM-01: the line limit is reported as \"lines\" and the byte limit as \"bytes\"", () => {
        const byLines = truncateHead(Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n"), { maxLines: 5 });
        expect(byLines.truncatedBy).toBe("lines");
        expect(byLines.outputLines).toBe(5);
        const byBytes = truncateHead(Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n"), { maxBytes: 20 });
        expect(byBytes.truncatedBy).toBe("bytes");
    });
});
