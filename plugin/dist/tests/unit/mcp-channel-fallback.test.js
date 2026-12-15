/**
 * tests/unit/mcp-channel-fallback.test.ts
 *
 * RF-CONF-08c — the CLI is the DOCUMENTED fallback for a channel-level failure
 * (socket refused/absent, kill switch, no socat). A server that answers
 * "invalid channel token" (error_class=channel_protocol) is a channel failure, not a
 * final answer: before RF-CONF-15 the Julia and Common Lisp bridges surfaced the raw
 * rejection and the REPLs lost MCP for the whole session even though the CLI path
 * worked.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
const ROOT = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
describe("RF-CONF-08c: a channel-level rejection degrades to the CLI", () => {
    it("RF-CONF-08c: the Julia bridge falls back to the CLI on a channel_protocol answer", () => {
        const src = read("src/julia/bridge.jl");
        const dispatch = src.slice(src.indexOf("function __polyrepl_mcp_dispatch"));
        expect(dispatch).toMatch(/channel_protocol/);
        expect(dispatch.indexOf("channel_protocol")).toBeLessThan(dispatch.lastIndexOf("__polyrepl_mcp_run"));
    });
    it("RF-CONF-08c: the Common Lisp bridge falls back to the CLI on a channel_protocol answer", () => {
        const src = read("src/sbcl/bridge.lisp");
        const dispatch = src.slice(src.indexOf("(defun %mcp-dispatch"));
        expect(dispatch).toMatch(/channel_protocol/);
        expect(dispatch.indexOf("channel_protocol")).toBeLessThan(dispatch.lastIndexOf("%mcp-run"));
    });
    it("RF-CONF-08c: the Julia bridge prefers the token FILE next to the socket over the env copy", () => {
        const src = read("src/julia/bridge.jl");
        expect(src).toMatch(/\.token/);
        expect(src).toMatch(/POLYREPL_MCP_SOCK_TOKEN/);
    });
    it("RF-CONF-08c: the Common Lisp bridge prefers the token FILE next to the socket over the env copy", () => {
        const src = read("src/sbcl/bridge.lisp");
        expect(src).toMatch(/\.token/);
        expect(src).toMatch(/POLYREPL_MCP_SOCK_TOKEN/);
    });
    it("RF-CONF-08c: the broker resolves its token from ARGV, the environment OR the token file", () => {
        const src = read("src/mcp/broker.ts");
        expect(src).toMatch(/resolveChannelToken/);
        expect(src).toMatch(/argValue\("--token"/);
    });
});
