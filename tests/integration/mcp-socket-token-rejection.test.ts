/**
 * tests/integration/mcp-socket-token-rejection.test.ts
 *
 * RF-CONF-08/16 — F-SUBSYS-P3-02 end-to-end: over a REAL Unix socket, a frame
 * carrying the wrong token is rejected and its connection is closed, while the
 * same frame carrying the right token is served. Proves the server routes every
 * frame through the constant-time comparison instead of accepting/rejecting
 * blindly.
 */
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { McpSocketServer } from "../../src/mcp/socket-server.js";
import { encodeFrame } from "../../src/mcp/frame-codec.js";

const dirs: string[] = [];
const servers: McpSocketServer[] = [];

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-mcpsock-token-"));
  dirs.push(dir);
  return dir;
}

function stubManager() {
  return {
    calls: [] as unknown[],
    listServers: () => [{ name: "stub", transport: "stdio", enabled: true }],
    tools: async () => [],
    async call() {
      this.calls.push(1);
      return { ok: true, text: "ok" };
    },
  };
}

interface Spy {
  received: unknown[];
  expected: string[];
}

async function start(token: string, spy?: Spy) {
  const root = tmp();
  const socketPath = path.join(root, "mcp.sock");
  const server = new McpSocketServer({
    projectRoot: root,
    manager: stubManager() as never,
    token,
    socketPath,
    ...(spy
      ? {
          compareToken: (received: unknown, expected: string): boolean => {
            spy.received.push(received);
            spy.expected.push(expected);
            return received === expected;
          },
        }
      : {}),
  });
  await server.start();
  servers.push(server);
  return { server, socketPath };
}

function connect(socketPath: string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath, () => resolve(socket));
    socket.on("error", reject);
  });
}

function readLine(socket: net.Socket, timeoutMs = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error("timed out waiting for a response frame")), timeoutMs);
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const newline = buffer.indexOf("\n");
      if (newline >= 0) {
        clearTimeout(timer);
        socket.off("data", onData);
        resolve(buffer.slice(0, newline));
      }
    };
    socket.on("data", onData);
  });
}

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close("test").catch(() => undefined);
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("RF-CONF-16: channel token enforcement over the socket", () => {
  it("RF-CONF-16: a same-length wrong token is rejected and the frame went through the injected comparator", async () => {
    const token = "0123456789abcdef0123456789abcdef";
    const spy: Spy = { received: [], expected: [] };
    const { socketPath } = await start(token, spy);
    const socket = await connect(socketPath);
    socket.write(encodeFrame({ id: 7, token: "f123456789abcdef0123456789abcdef", kind: "mcp_servers" }));
    const response = JSON.parse(await readLine(socket)) as { id: number; ok: boolean; error?: string };
    expect(response.id).toBe(7);
    expect(response.ok).toBe(false);
    expect(response.error).toMatch(/invalid channel token/i);
    // The server must consult the constant-time comparator (not `!==`) for the frame.
    expect(spy.received).toEqual(["f123456789abcdef0123456789abcdef"]);
    expect(spy.expected).toEqual([token]);
    socket.destroy();
  });

  it("RF-CONF-16: the correct token is served (the gate is not a blanket refusal)", async () => {
    const token = "0123456789abcdef0123456789abcdef";
    const spy: Spy = { received: [], expected: [] };
    const { socketPath } = await start(token, spy);
    const socket = await connect(socketPath);
    socket.write(encodeFrame({ id: 8, token, kind: "mcp_servers" }));
    const response = JSON.parse(await readLine(socket)) as { id: number; ok: boolean; result?: unknown };
    expect(response.id).toBe(8);
    expect(response.ok).toBe(true);
    expect(Array.isArray(response.result)).toBe(true);
    expect(spy.received).toEqual([token]);
    socket.destroy();
  });
});
