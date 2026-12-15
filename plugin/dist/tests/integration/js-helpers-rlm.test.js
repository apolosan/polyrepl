// RF-JSH-17: JSREPL host-call channel (llm_query / rlm_query) — Lua/Python parity.
// The harness emulates the polyrepl host: it answers REQ frames with a resume chunk.
import { describe, expect, it } from "vitest";
import { withBridge } from "../helpers/js-bridge-harness";
describe("RF-JSH-17: host-call channel", () => {
    it("RF-JSH-17.1: llm_query emits a REQ frame and resolves with the host reply", async () => {
        const r = await withBridge(async (b) => {
            b.onRequest(() => "pong");
            const t = await b.send("const out = await llm_query(\"ping\"); JSON.stringify(out)");
            return { t, reqs: b.requests };
        });
        expect(r.t.kind).toBe("OK");
        expect(JSON.parse(r.t.payload)).toBe("pong");
        expect(r.reqs.length).toBe(1);
        expect(r.reqs[0].kind).toBe("llm_query");
        expect(r.reqs[0].prompt).toBe("ping");
    });
    it("RF-JSH-17.2: rlm_pack.llm_query is available and keeps the tuple contract", async () => {
        const r = await withBridge(async (b) => {
            b.onRequest(() => "42");
            const t = await b.send("const avail = helpers.rlm_pack.available(); const out = await helpers.rlm_pack.llm_query({ prompt: \"q\" }); JSON.stringify([avail, out])");
            return { t, reqs: b.requests };
        });
        expect(r.t.kind).toBe("OK");
        expect(JSON.parse(r.t.payload)).toEqual([true, ["42", null]]);
    });
    it("RF-JSH-17.3: two sequential host calls inside one turn both resolve", async () => {
        const r = await withBridge(async (b) => {
            let i = 0;
            b.onRequest(() => "r" + (++i));
            const t = await b.send("const a = await llm_query(\"one\"); const c = await llm_query(\"two\"); JSON.stringify([a, c])");
            return { t, reqs: b.requests };
        });
        expect(r.t.kind).toBe("OK");
        expect(JSON.parse(r.t.payload)).toEqual(["r1", "r2"]);
        expect(r.reqs.map((x) => x.prompt)).toEqual(["one", "two"]);
    });
    it("RF-JSH-17.4: a host ERR answer surfaces as a failed turn carrying the host message", async () => {
        const r = await withBridge(async (b) => {
            b.onRequest(() => { throw new Error("host-refused"); });
            const t = await b.send("await llm_query(\"boom\")");
            return { t, reqs: b.requests };
        });
        expect(r.t.kind).toBe("ERR");
        expect(r.t.payload).toMatch(/host-refused/);
    });
    it("RF-JSH-17.5: rlm_query wraps the context slice into the prompt", async () => {
        const r = await withBridge(async (b) => {
            b.onRequest(() => "ok");
            const t = await b.send("await rlm_query(\"summarise\", \"the-context\")");
            return { t, reqs: b.requests };
        });
        expect(r.t.kind).toBe("OK");
        expect(r.reqs[0].prompt).toContain("summarise");
        expect(r.reqs[0].prompt).toContain("<context>");
        expect(r.reqs[0].prompt).toContain("the-context");
    });
    it("RF-JSH-17.6: a host-call turn leaves the session usable and the wire clean", async () => {
        const r = await withBridge(async (b) => {
            b.onRequest(() => "first");
            const a = await b.send("await llm_query(\"x\")");
            const c = await b.send("1 + 1");
            return { a, c, leaks: b.protocolLeaks() };
        });
        expect(r.a.kind).toBe("OK");
        expect(r.c.kind).toBe("OK");
        expect(r.c.payload).toContain("2");
        expect(r.leaks).toEqual([]);
    });
});
