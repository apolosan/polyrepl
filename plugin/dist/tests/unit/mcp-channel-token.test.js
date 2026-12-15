/**
 * tests/unit/mcp-channel-token.test.ts
 *
 * RF-CONF-15 — the shared secret that authenticates the Unix-socket channel must survive
 * the loss of its environment copy.
 *
 * Why: the broker is detached and outlives the host that spawned it, and the socket path
 * is deterministic per projectRoot. A broker whose environment never carried the token
 * ends up expecting an EMPTY token, so every client frame is rejected with
 * "invalid channel token" (error_class=channel_protocol) and the Julia/Common Lisp
 * REPLs lose MCP for the whole session. The token therefore travels in a file next to
 * the socket as well, and the host writes it BEFORE the broker is spawned.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { channelTokenPath, readChannelToken, removeChannelToken, resolveChannelToken, writeChannelToken, } from "../../src/mcp/channel-token.js";
import { ensureMcpBroker, resetBrokerForTests, } from "../../src/mcp/broker-spawn.js";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-chan-token-"));
const socketPath = path.join(tmp, "chan.sock");
afterEach(() => {
    resetBrokerForTests();
    fs.rmSync(tmp, { recursive: true, force: true });
});
describe("RF-CONF-15: the channel token file", () => {
    it("RF-CONF-15: the token file sits next to the socket and stays owner-only (0600)", () => {
        writeChannelToken(socketPath, "abc123");
        expect(channelTokenPath(socketPath)).toBe(`${socketPath}.token`);
        expect(fs.readFileSync(channelTokenPath(socketPath), "utf8")).toBe("abc123");
        expect(fs.statSync(channelTokenPath(socketPath)).mode & 0o777).toBe(0o600);
    });
    it("RF-CONF-15: an absent token file reads as empty instead of throwing", () => {
        expect(readChannelToken(path.join(tmp, "absent.sock"))).toBe("");
    });
    it("RF-CONF-15: the environment copy wins and the file is the fallback", () => {
        writeChannelToken(socketPath, "from-file");
        expect(resolveChannelToken(socketPath, { POLYREPL_MCP_SOCK_TOKEN: "from-env" })).toBe("from-env");
        expect(resolveChannelToken(socketPath, {})).toBe("from-file");
        expect(resolveChannelToken(socketPath, { POLYREPL_MCP_SOCK_TOKEN: "   " })).toBe("from-file");
        expect(resolveChannelToken(path.join(tmp, "absent.sock"), {})).toBe("");
    });
    it("RF-CONF-15: removing the token file clears the published secret", () => {
        writeChannelToken(socketPath, "abc123");
        removeChannelToken(socketPath);
        expect(fs.existsSync(channelTokenPath(socketPath))).toBe(false);
    });
});
describe("RF-CONF-15: ensureMcpBroker publishes the token file before the broker spawns", () => {
    it("RF-CONF-15: the file, the spawned broker and the published env carry the SAME token", () => {
        const env = {};
        const spawned = [];
        const deps = {
            spawn: (_bin, _args, e) => {
                spawned.push({ env: e });
                return { unref: () => undefined, pid: 4242 };
            },
            execPath: "/usr/bin/node",
            entryPath: "/opt/polyrepl/dist/mcp/broker.js",
            env,
            processEnv: { POLYREPL_MCP_SOCK_DIR: tmp },
        };
        const handle = ensureMcpBroker("/tmp/proj-chan-token", deps);
        expect(handle).not.toBeNull();
        expect(readChannelToken(handle.socketPath)).toBe(handle.token);
        expect(env.POLYREPL_MCP_SOCK_TOKEN).toBe(handle.token);
        expect(spawned[0].env.POLYREPL_MCP_SOCK_TOKEN).toBe(handle.token);
    });
    it("RF-CONF-15: the token also travels via ARGV, so a lost env copy cannot break the channel", () => {
        const env = {};
        const spawned = [];
        const deps = {
            spawn: (_bin, args) => {
                spawned.push({ args });
                return { unref: () => undefined, pid: 4242 };
            },
            execPath: "/usr/bin/node",
            entryPath: "/opt/polyrepl/dist/mcp/broker.js",
            env,
            processEnv: { POLYREPL_MCP_SOCK_DIR: tmp },
        };
        const handle = ensureMcpBroker("/tmp/proj-chan-argv", deps);
        expect(handle).not.toBeNull();
        const args = spawned[0].args;
        const i = args.indexOf("--token");
        expect(i).toBeGreaterThan(-1);
        expect(args[i + 1]).toBe(handle.token);
    });
});
