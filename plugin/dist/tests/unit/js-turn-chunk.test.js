// RF-794: JSREPL wire format — the TS host must emit the exact turn-line grammar
// that src/js/bridge.mjs parses (parseTurnLine: hex payload, single physical line).
// Regression guard: buildJsTurnChunk used to embed a JS string literal instead of
// hex, so every session-level JS turn was rejected by the bridge as "malformed".
import { describe, expect, it } from "vitest";
import { buildJsHostResumeChunk, buildJsTurnChunk } from "../../src/repl/turnchunk.js";
/** Verbatim copy of bridge.mjs parseTurnLine grammar. */
const BRIDGE_TURN_LINE = /^<<JSREPL:([0-9a-f]+):OK:([0-9a-f]*)>>$/;
describe("RF-794: JSREPL turn chunk wire format", () => {
    it("RF-794: turn chunk matches the bridge grammar and decodes back to the script", () => {
        const line = buildJsTurnChunk('console.log("hi")', "a1b2c3d4");
        const m = BRIDGE_TURN_LINE.exec(line);
        expect(m, `bridge would reject this line: ${line}`).not.toBeNull();
        expect(m[1]).toBe("a1b2c3d4");
        expect(Buffer.from(m[2], "hex").toString("utf8")).toBe('console.log("hi")');
    });
    it("RF-794: multi-line script stays ONE physical line (RF-01 turn-chunk invariant)", () => {
        const script = 'const a = 1;\nconsole.log(a);\nawait Promise.resolve(a);';
        const line = buildJsTurnChunk(script, "00ff00ff");
        expect(line).not.toContain("\n");
        expect(line.split("\n")).toHaveLength(1);
        const m = BRIDGE_TURN_LINE.exec(line);
        expect(m).not.toBeNull();
        expect(Buffer.from(m[2], "hex").toString("utf8")).toBe(script);
    });
    it("RF-794: host-resume chunk uses the same bridge grammar", () => {
        const line = buildJsHostResumeChunk("resume-me", "deadbeef");
        const m = BRIDGE_TURN_LINE.exec(line);
        expect(m, `bridge would reject this line: ${line}`).not.toBeNull();
        expect(Buffer.from(m[2], "hex").toString("utf8")).toBe("resume-me");
    });
    it("RF-794: payload never contains raw quotes/newlines that break the [0-9a-f]* group", () => {
        const line = buildJsTurnChunk("if (a < b) { console.log('x\\ny'); }", "cafe0123");
        const payload = BRIDGE_TURN_LINE.exec(line)[2];
        expect(/^[0-9a-f]*$/.test(payload)).toBe(true);
    });
});
