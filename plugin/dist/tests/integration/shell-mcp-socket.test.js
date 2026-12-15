/**
 * RF-CONF-14 — the shell MCP shim prefers the per-project Unix socket (spoken by python3)
 * and falls back to the bun CLI. Exercised with a REAL bash process and a REAL UDS server;
 * only the broker is stubbed (it is not the layer under test).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ShellBackend } from "../../src/repl/backend-shell.js";
const dirs = [];
const servers = [];
function tmp() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-shellmcp-"));
    dirs.push(d);
    return d;
}
afterEach(() => {
    for (const s of servers.splice(0))
        s.close();
    for (const d of dirs.splice(0))
        fs.rmSync(d, { recursive: true, force: true });
});
async function startStub() {
    const dir = tmp();
    const socketPath = path.join(dir, "mcp.sock");
    const frames = [];
    const server = net.createServer((socket) => {
        let buf = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk) => {
            buf += chunk;
            let i;
            while ((i = buf.indexOf("\n")) >= 0) {
                const frame = JSON.parse(buf.slice(0, i));
                buf = buf.slice(i + 1);
                frames.push(frame);
                socket.write(JSON.stringify({ id: frame.id, ok: true, result: [{ name: "stub", kind: frame.kind }] }) + "\n");
            }
        });
    });
    servers.push(server);
    await new Promise((resolve) => server.listen(socketPath, resolve));
    return { socketPath, frames };
}
function globalsFile(bridgePath = "/opt/x/bridge.mjs") {
    const backend = new ShellBackend();
    const code = backend.buildGlobalsChunk({ projectRoot: "/tmp/proj", bridgePath });
    const file = path.join(tmp(), "globals.sh");
    fs.writeFileSync(file, code + "\n");
    return file;
}
const execFileAsync = promisify(execFile);
// ASYNC on purpose: the stub broker lives in THIS process, so a synchronous child would
// block the event loop and the server could never answer.
async function runShell(script, env) {
    const { stdout } = await execFileAsync("bash", ["--noprofile", "--norc", "-c", script], {
        encoding: "utf8",
        env: { ...process.env, ...env },
    });
    return stdout.trim();
}
describe("RF-CONF-14: shell MCP channel", () => {
    it("speaks the broker socket when POLYREPL_MCP_SOCK is set", async () => {
        const stub = await startStub();
        const file = globalsFile();
        const out = await runShell(`source ${file}; mcp_servers`, {
            POLYREPL_MCP_SOCK: stub.socketPath,
            POLYREPL_MCP_SOCK_TOKEN: "tok-123",
            POLYREPL_MCP_TURN_ID: "turn-9",
            POLYREPL_MCP_TURN_DIR: "/tmp/turns",
        });
        expect(JSON.parse(out)).toMatchObject({ ok: true });
        expect(stub.frames).toHaveLength(1);
        expect(stub.frames[0]).toMatchObject({
            token: "tok-123",
            kind: "mcp_servers",
            turn: { id: "turn-9", dir: "/tmp/turns" },
        });
    });
    it("carries server/tool/args for mcp_call", async () => {
        const stub = await startStub();
        const file = globalsFile();
        const out = await runShell(`source ${file}; mcp_call design-patterns find_patterns '{"q":"x"}'`, {
            POLYREPL_MCP_SOCK: stub.socketPath,
            POLYREPL_MCP_SOCK_TOKEN: "t",
        });
        expect(JSON.parse(out).ok).toBe(true);
        expect(stub.frames[0]).toMatchObject({
            kind: "mcp_call",
            server: "design-patterns",
            tool: "find_patterns",
            args: { q: "x" },
        });
    });
    it("falls back to the CLI when the socket does not answer", async () => {
        // Real dist bridge path -> the fallback reaches the actual one-shot CLI.
        const file = globalsFile(path.resolve("dist/shell/bridge.mjs"));
        const out = await runShell(`source ${file}; mcp_servers`, {
            POLYREPL_MCP_SOCK: path.join(tmp(), "absent.sock"),
            POLYREPL_MCP_SOCK_TOKEN: "t",
        });
        expect(JSON.parse(out)).toMatchObject({ ok: true }); // bun CLI lists the real config
    }, 60_000);
    it("honours the kill switch (POLYREPL_MCP_SOCKET=0) without touching the socket", async () => {
        const stub = await startStub();
        const file = globalsFile(path.resolve("dist/shell/bridge.mjs"));
        const out = await runShell(`source ${file}; mcp_servers`, {
            POLYREPL_MCP_SOCK: stub.socketPath,
            POLYREPL_MCP_SOCK_TOKEN: "t",
            POLYREPL_MCP_SOCKET: "0",
        });
        expect(JSON.parse(out)).toMatchObject({ ok: true });
        expect(stub.frames).toHaveLength(0);
    }, 60_000);
});
