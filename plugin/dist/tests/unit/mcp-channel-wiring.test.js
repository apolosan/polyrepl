/**
 * tests/unit/mcp-channel-wiring.test.ts
 *
 * RF-CONF-08c — source-level wiring of the Unix-socket channel into the three CLI-based
 * backends. These are static assertions on purpose: the interpreters are not installed in
 * CI (and not required to be), and the failure mode this guards is silent drift — a bridge
 * losing the socket branch, a tool forgetting to start the broker, a session not refreshing
 * the channel env for a pooled process.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect } from "vitest";
import { socketChannelState } from "../../src/mcp/socket-server.js";
const ROOT = path.resolve(".");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
describe("RF-CONF-08c: Julia bridge", () => {
    const src = read("src/julia/bridge.jl");
    it("prefers the Unix socket and keeps the CLI as fallback", () => {
        expect(src).toContain("using Sockets");
        expect(src).toContain("Sockets.connect(path)");
        expect(src).toContain('get(ENV, "POLYREPL_MCP_SOCK"');
        expect(src).toContain("__polyrepl_mcp_run(argv)");
    });
    it("sends token and turn in the frame", () => {
        expect(src).toContain("POLYREPL_MCP_SOCK_TOKEN");
        expect(src).toContain("POLYREPL_MCP_TURN_ID");
        expect(src).toContain("POLYREPL_MCP_TURN_DIR");
    });
    it("bounds the wait so a wedged broker degrades instead of hanging", () => {
        expect(src).toMatch(/timedwait\(/);
    });
});
describe("RF-CONF-08c: Common Lisp bridge", () => {
    const src = read("src/sbcl/bridge.lisp");
    it("requires sb-bsd-sockets and prefers the socket", () => {
        expect(src).toContain("(require :sb-bsd-sockets)");
        expect(src).toContain("sb-bsd-sockets:local-socket");
        expect(src).toContain("sb-bsd-sockets:socket-connect");
        expect(src).toContain('(%mcp-env "POLYREPL_MCP_SOCK")');
    });
    it("creates the stream once per connection and encodes the frame with json-encode", () => {
        expect(src).toContain("socket-make-stream");
        expect(src).toContain("(json-encode frame)");
        expect(src).toContain("%mcp-run cli-args");
    });
});
describe("RF-CONF-08c: broker bootstrap", () => {
    for (const tool of ["src/tools/juliaRepl.ts", "src/tools/sbclRepl.ts"]) {
        it(`${tool} starts the broker before the session spawns`, () => {
            const src = read(tool);
            expect(src).toContain('from "../mcp/broker-spawn.js"');
            expect(src).toContain("ensureMcpBroker(projectRoot)");
            const guard = src.indexOf("runBuiltinGuard(projectRoot)");
            const broker = src.indexOf("ensureMcpBroker(projectRoot)");
            expect(guard).toBeGreaterThan(-1);
            expect(broker).toBeGreaterThan(guard);
        });
    }
});
describe("RF-CONF-08c: pooled sessions refresh the channel env per turn", () => {
    for (const session of ["src/repl/julia-session.ts", "src/repl/sbcl-session.ts"]) {
        it(`${session} republishes POLYREPL_MCP_SOCK`, () => {
            const src = read(session);
            expect(src).toContain("POLYREPL_MCP_SOCK\"");
            expect(src).toContain("POLYREPL_MCP_SOCK_TOKEN");
        });
    }
});
describe("RF-CONF-08c: shell returns structured MCP errors", () => {
    const src = read("src/repl/backend-shell.ts");
    it("replaces the swallowed failure with error_class spawn", () => {
        expect(src).toMatch(/error_class[\\"]*:[\\"]*spawn/);
        expect(src).toContain("command -v bun");
    });
    it("never pipes mcp_call output through 2>/dev/null without a fallback payload", () => {
        const line = src.split("\n").find((l) => l.includes("mcp_call()")) ?? "";
        expect(line).not.toContain("2>/dev/null");
    });
});
describe("RF-CONF-08c: channel state is observable", () => {
    it("reports unix-socket / cli / off from the environment", () => {
        expect(socketChannelState({ POLYREPL_MCP: "0" })).toBe("off");
        expect(socketChannelState({ POLYREPL_MCP_SOCKET: "0" })).toBe("cli");
        expect(socketChannelState({})).toBe("cli");
        expect(socketChannelState({ POLYREPL_MCP_SOCK: "/tmp/x.sock" })).toBe("unix-socket");
    });
});
