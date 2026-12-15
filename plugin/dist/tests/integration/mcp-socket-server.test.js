/**
 * tests/integration/mcp-socket-server.test.ts
 *
 * RF-CONF-08/10 — the Unix-socket host-call server, exercised over a REAL socket with a
 * scripted client. No mocks of the socket layer (AGENTS.md §5): the manager is a stub
 * because the manager is not the layer under test — the channel is.
 */
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { McpSocketServer } from "../../src/mcp/socket-server.js";
import { encodeFrame } from "../../src/mcp/frame-codec.js";
const dirs = [];
const servers = [];
function tmp() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-mcpsock-"));
    dirs.push(d);
    return d;
}
function stubManager(overrides = {}) {
    return {
        calls: [],
        listServers: () => [{ name: "stub", transport: "stdio", enabled: true }],
        tools: async (server) => {
            if (server === "missing")
                throw Object.assign(new Error("unknown"), { error_class: "unknown_server" });
            return [{ name: "ping" }];
        },
        async call(server, tool, args, opts) {
            this.calls.push({ server, tool, args, turn: opts?.turn });
            if (tool === "explode")
                return { ok: false, text: "boom", error: "boom", error_class: "rpc" };
            return { ok: true, text: `pong:${tool}`, content: { echoed: args } };
        },
        ...overrides,
    };
}
async function start(manager, opts = {}) {
    const root = tmp();
    const server = new McpSocketServer({
        projectRoot: root,
        manager: manager,
        token: opts.token ?? "tok",
        socketPath: path.join(root, "mcp.sock"),
        ...(opts.maxFrameBytes ? { maxFrameBytes: opts.maxFrameBytes } : {}),
    });
    await server.start();
    servers.push(server);
    return server;
}
/** One request, one response, on its own connection (the shell/one-shot shape). */
function roundTrip(socketPath, frame) {
    return new Promise((resolve, reject) => {
        const sock = net.createConnection(socketPath, () => {
            sock.write(typeof frame === "string" ? frame : encodeFrame(frame));
        });
        let buf = "";
        sock.setEncoding("utf8");
        sock.on("data", (chunk) => {
            buf += chunk;
            const i = buf.indexOf("\n");
            if (i >= 0) {
                sock.destroy();
                resolve(JSON.parse(buf.slice(0, i)));
            }
        });
        sock.on("error", reject);
        sock.setTimeout(5_000, () => reject(new Error("client timeout")));
    });
}
const base = { id: 1, token: "tok" };
afterEach(async () => {
    for (const s of servers.splice(0))
        await s.close();
    for (const d of dirs.splice(0))
        fs.rmSync(d, { recursive: true, force: true });
});
describe("RF-CONF-08: socket server happy paths", () => {
    it("answers mcp_servers, mcp_tools and mcp_call with the manager's payload", async () => {
        const manager = stubManager();
        const server = await start(manager);
        const list = await roundTrip(server.socketPath, { ...base, kind: "mcp_servers" });
        expect(list.ok).toBe(true);
        const tools = await roundTrip(server.socketPath, { ...base, id: 2, kind: "mcp_tools", server: "stub" });
        expect(tools).toMatchObject({ ok: true, result: [{ name: "ping" }] });
        const call = await roundTrip(server.socketPath, {
            ...base, id: 3, kind: "mcp_call", server: "stub", tool: "ping", args: { a: 1 },
        });
        expect(call).toMatchObject({ ok: true });
        expect(manager.calls[0]).toMatchObject({ server: "stub", tool: "ping", args: { a: 1 } });
    });
    it("surfaces the manager error_class verbatim", async () => {
        const server = await start(stubManager());
        const r = await roundTrip(server.socketPath, {
            ...base, kind: "mcp_call", server: "stub", tool: "explode", args: {},
        });
        expect(r).toMatchObject({ ok: false, error_class: "rpc" });
    });
    it("sets 0600 on the socket and 0700 on its directory", async () => {
        const server = await start(stubManager());
        expect(fs.lstatSync(server.socketPath).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.dirname(server.socketPath)).mode & 0o777).toBe(0o700);
    });
});
describe("RF-CONF-08: token, protocol and frame limits", () => {
    it("refuses a wrong token with channel_protocol and closes", async () => {
        const server = await start(stubManager());
        const r = await roundTrip(server.socketPath, { id: 1, token: "wrong", kind: "mcp_servers" });
        expect(r).toMatchObject({ ok: false, error_class: "channel_protocol" });
    });
    it("answers malformed JSON with channel_protocol and keeps serving the next connection", async () => {
        const manager = stubManager();
        const server = await start(manager);
        const bad = await roundTrip(server.socketPath, "{oops}\n");
        expect(bad).toMatchObject({ ok: false, error_class: "channel_protocol" });
        const ok = await roundTrip(server.socketPath, { ...base, kind: "mcp_servers" });
        expect(ok.ok).toBe(true);
    });
    it("rejects an oversize frame without calling the manager", async () => {
        const manager = stubManager();
        const server = await start(manager, { maxFrameBytes: 512 });
        const r = await roundTrip(server.socketPath, "x".repeat(600));
        expect(r).toMatchObject({ ok: false, error_class: "channel_protocol" });
        expect(manager.calls).toHaveLength(0);
    });
    it("rejects an unknown kind", async () => {
        const server = await start(stubManager());
        const r = await roundTrip(server.socketPath, { ...base, kind: "nope" });
        expect(r).toMatchObject({ ok: false, error_class: "channel_protocol" });
    });
});
describe("RF-CONF-10: turn budget travels with the frame", () => {
    it("passes the turn from the frame to the manager", async () => {
        const manager = stubManager();
        const server = await start(manager);
        await roundTrip(server.socketPath, {
            ...base, kind: "mcp_call", server: "stub", tool: "ping", args: {},
            turn: { id: "turn-42", dir: "/tmp/turns" },
        });
        expect(manager.calls[0].turn).toEqual({ id: "turn-42", dir: "/tmp/turns" });
    });
    it("rejects a half-declared turn instead of silently ignoring it", async () => {
        const server = await start(stubManager());
        const r = await roundTrip(server.socketPath, {
            ...base, kind: "mcp_call", server: "stub", tool: "ping", args: {}, turn: { id: "t" },
        });
        expect(r).toMatchObject({ ok: false, error_class: "channel_protocol" });
    });
});
describe("RF-CONF-11: lifecycle", () => {
    it("replaces a stale socket left by a crashed host", async () => {
        const root = tmp();
        const socketPath = path.join(root, "mcp.sock");
        // A crashed host leaves the socket FILE behind. `server.close()` unlinks it (Node does
        // that for UDS), so the only faithful simulation is a process killed while bound.
        const { spawn } = await import("node:child_process");
        const child = spawn(process.execPath, ["-e", "const net=require('net');net.createServer().listen(process.argv[1],()=>process.stdout.write('ready'))", socketPath], { stdio: ["ignore", "pipe", "ignore"] });
        await new Promise((resolve, reject) => {
            child.stdout.once("data", () => resolve());
            child.once("error", reject);
            setTimeout(() => reject(new Error("child did not bind")), 5_000);
        });
        child.kill("SIGKILL");
        await new Promise((resolve) => child.once("exit", resolve));
        expect(fs.lstatSync(socketPath).isSocket()).toBe(true);
        const live = new McpSocketServer({ projectRoot: root, manager: stubManager(), token: "tok", socketPath });
        await live.start();
        servers.push(live);
        expect(fs.lstatSync(socketPath).isSocket()).toBe(true);
        const r = await roundTrip(socketPath, { id: 1, token: "tok", kind: "mcp_servers" });
        expect(r.ok).toBe(true);
    });
    it("refuses to start over a NON-socket file (never deletes it)", async () => {
        const root = tmp();
        const socketPath = path.join(root, "mcp.sock");
        fs.writeFileSync(socketPath, "precious");
        const s = new McpSocketServer({ projectRoot: root, manager: stubManager(), token: "tok", socketPath });
        await expect(s.start()).rejects.toThrow(/not a socket/i);
        expect(fs.readFileSync(socketPath, "utf8")).toBe("precious");
    });
    it("unlinks the socket on close and refuses further connections", async () => {
        const server = await start(stubManager());
        const p = server.socketPath;
        await server.close();
        servers.length = 0;
        expect(fs.existsSync(p)).toBe(false);
        await expect(roundTrip(p, { ...base, kind: "mcp_servers" })).rejects.toBeTruthy();
    });
    it("does not leak file descriptors across 200 calls on one connection", async () => {
        const manager = stubManager();
        const server = await start(manager);
        const fdDir = "/proc/self/fd";
        const before = fs.existsSync(fdDir) ? fs.readdirSync(fdDir).length : 0;
        await new Promise((resolve, reject) => {
            const sock = net.createConnection(server.socketPath);
            let buf = "";
            let sent = 0;
            sock.setEncoding("utf8");
            const pump = () => {
                while (sent < 200) {
                    sent += 1;
                    sock.write(encodeFrame({ ...base, id: sent, kind: "mcp_call", server: "s", tool: "ping", args: {} }));
                }
            };
            sock.on("connect", pump);
            sock.on("data", (chunk) => {
                buf += chunk;
                let i;
                while ((i = buf.indexOf("\n")) >= 0)
                    buf = buf.slice(i + 1);
                if (manager.calls.length >= 200) {
                    sock.destroy();
                    resolve();
                }
            });
            sock.on("error", reject);
            sock.setTimeout(20_000, () => reject(new Error("fd test timeout")));
        });
        const after = fs.existsSync(fdDir) ? fs.readdirSync(fdDir).length : 0;
        expect(after - before).toBeLessThanOrEqual(4);
    }, 30_000);
});
