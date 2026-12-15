/**
 * tests/unit/mcp-frame-codec.test.ts
 *
 * RF-CONF-08a — NDJSON frame codec for the MCP Unix-socket channel.
 *
 * The codec is the only piece of the channel that must be perfect: every interpreter
 * (Julia, SBCL, shell) speaks exactly these bytes. Tests are pure (no sockets).
 */
import { describe, it, expect } from "vitest";
import { MAX_FRAME_BYTES, NdjsonDecoder, FrameCodecError, encodeFrame, parseRequest, encodeResponse, } from "../../src/mcp/frame-codec.js";
describe("RF-CONF-08a: encodeFrame", () => {
    it("emits exactly one trailing newline and no embedded newline", () => {
        const line = encodeFrame({ id: 1, text: "a\nb\r\nc" });
        expect(line.endsWith("\n")).toBe(true);
        expect(line.slice(0, -1)).not.toMatch(/[\r\n]/);
        expect(JSON.parse(line)).toEqual({ id: 1, text: "a\nb\r\nc" });
    });
    it("rejects a frame above MAX_FRAME_BYTES with a typed error", () => {
        const huge = "x".repeat(MAX_FRAME_BYTES + 1);
        expect(() => encodeFrame({ id: 1, big: huge })).toThrow(FrameCodecError);
        try {
            encodeFrame({ id: 1, big: huge });
        }
        catch (err) {
            expect(err.code).toBe("oversize");
        }
    });
});
describe("RF-CONF-08a: NdjsonDecoder tolerates every chunking", () => {
    const sample = JSON.stringify({ id: 7, token: "abc", kind: "mcp_call", server: "s", tool: "t" }) + "\n";
    it("decodes a whole frame in one chunk", () => {
        const d = new NdjsonDecoder();
        expect(d.push(sample).frames).toEqual([JSON.parse(sample)]);
    });
    it("decodes a frame split at EVERY byte boundary", () => {
        for (let cut = 1; cut < sample.length; cut++) {
            const d = new NdjsonDecoder();
            const a = d.push(sample.slice(0, cut));
            const b = d.push(sample.slice(cut));
            expect([...a.frames, ...b.frames]).toHaveLength(1);
        }
    });
    it("decodes two frames arriving in one chunk", () => {
        const d = new NdjsonDecoder();
        const { frames } = d.push(sample + JSON.stringify({ id: 8 }) + "\n");
        expect(frames).toHaveLength(2);
    });
    it("ignores blank lines and tolerates CRLF", () => {
        const d = new NdjsonDecoder();
        const { frames } = d.push("\n" + sample.replace("\n", "\r\n") + "\n");
        expect(frames).toEqual([JSON.parse(sample)]);
        expect(d.pendingBytes).toBe(0);
    });
    it("reports malformed JSON as an error entry and keeps the connection usable", () => {
        const d = new NdjsonDecoder();
        const r = d.push("{not json}\n" + JSON.stringify({ id: 9 }) + "\n");
        expect(r.frames).toEqual([{ id: 9 }]);
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0].code).toBe("malformed");
    });
    it("reports an oversize partial line instead of growing without bound", () => {
        const d = new NdjsonDecoder();
        const r = d.push("x".repeat(MAX_FRAME_BYTES + 10));
        expect(r.errors[0].code).toBe("oversize");
        expect(d.pendingBytes).toBe(0); // buffer dropped
    });
});
describe("RF-CONF-08b: request/response validation", () => {
    const base = { id: 1, token: "tok", kind: "mcp_call", server: "s", tool: "t", args: {} };
    it("accepts a well-formed call", () => {
        expect(parseRequest(base)).toEqual({ ok: true, request: base });
    });
    it("rejects missing token, unknown kind and non-object bodies", () => {
        expect(parseRequest({ ...base, token: "" }).ok).toBe(false);
        expect(parseRequest({ ...base, kind: "nope" }).ok).toBe(false);
        expect(parseRequest("string").ok).toBe(false);
        expect(parseRequest(null).ok).toBe(false);
    });
    it("rejects a call without server/tool and accepts discovery without them", () => {
        expect(parseRequest({ ...base, server: undefined }).ok).toBe(false);
        expect(parseRequest({ ...base, tool: undefined }).ok).toBe(false);
        expect(parseRequest({ id: 1, token: "t", kind: "mcp_servers" }).ok).toBe(true);
    });
    it("encodes an error response with the error_class verbatim", () => {
        const line = encodeResponse({ id: 3, ok: false, error: "boom", error_class: "turn_budget_exhausted" });
        expect(JSON.parse(line)).toEqual({ id: 3, ok: false, error: "boom", error_class: "turn_budget_exhausted" });
    });
});
