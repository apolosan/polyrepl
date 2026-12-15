/**
 * tests/unit/mcp-channel-auth.test.ts
 *
 * RF-CONF-08/16 — F-SUBSYS-P3-02: the channel token must be compared in constant
 * time. The observable contract: the accept/reject decision comes from ONE
 * full-length comparison per frame, so the position of the first differing byte
 * cannot change the work done (no `a !== b` short-circuit) and the compared
 * values never leak the token length.
 */
import { describe, expect, it } from "vitest";
import { channelTokensMatch } from "../../src/mcp/channel-auth.js";
const TOKEN = "0123456789abcdef0123456789abcdef";
function spyCompare() {
    const seen = [];
    return {
        seen,
        compare: (a, b) => {
            seen.push({ a, b });
            return a.equals(b);
        },
    };
}
describe("RF-CONF-16: constant-time channel token comparison", () => {
    it("RF-CONF-16: a mismatch in the FIRST byte costs the same single comparison as a mismatch in the LAST byte", () => {
        const spy = spyCompare();
        const firstByteWrong = "Z" + TOKEN.slice(1); // TOKEN contains no "Z"
        const lastByteWrong = TOKEN.slice(0, -1) + "Z"; // TOKEN already ends with "f"
        expect(channelTokensMatch(firstByteWrong, TOKEN, { compare: spy.compare })).toBe(false);
        expect(channelTokensMatch(lastByteWrong, TOKEN, { compare: spy.compare })).toBe(false);
        // One comparison per decision, never a byte-by-byte walk: a `!==` path would
        // either skip the comparison entirely or perform up to 32 of them.
        expect(spy.seen).toHaveLength(2);
    });
    it("RF-CONF-16: both operands reach the comparison at an identical, fixed length regardless of token size", () => {
        const spy = spyCompare();
        expect(channelTokensMatch("short", TOKEN, { compare: spy.compare })).toBe(false);
        expect(channelTokensMatch(`${TOKEN}${TOKEN}`, TOKEN, { compare: spy.compare })).toBe(false);
        expect(spy.seen).toHaveLength(2);
        for (const pair of spy.seen)
            expect(pair.a.length).toBe(pair.b.length);
        expect(spy.seen[0].a.length).toBe(spy.seen[1].a.length);
    });
    it("RF-CONF-16: an exact token matches, and absent/empty tokens never match", () => {
        const spy = spyCompare();
        expect(channelTokensMatch(TOKEN, TOKEN, { compare: spy.compare })).toBe(true);
        expect(channelTokensMatch(undefined, TOKEN, { compare: spy.compare })).toBe(false);
        expect(channelTokensMatch("", TOKEN, { compare: spy.compare })).toBe(false);
        expect(channelTokensMatch(TOKEN, "", { compare: spy.compare })).toBe(false);
        // Absent input is rejected before any comparison work happens.
        expect(spy.seen).toHaveLength(1);
    });
    it("RF-CONF-16: the default comparison is case/byte exact (a near miss is still a miss)", () => {
        expect(channelTokensMatch(TOKEN.toUpperCase(), TOKEN)).toBe(false);
        expect(channelTokensMatch(TOKEN, TOKEN)).toBe(true);
    });
});
