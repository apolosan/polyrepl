/**
 * tests/unit/mcp-broker-readiness.test.ts
 *
 * RF-NMCP-029 (fix plan 2026-11-11-A, Passo 3; debug RC7): a turn that just spawned the
 * per-project broker waits — bounded — until the channel is usable (a LISTENING unix
 * socket + a non-empty token file) before the interpreter session dispatches its first
 * MCP frame. The wait never breaks a turn: on timeout it resolves false and the bridges
 * keep their CLI fallback. Real filesystem + real AF_UNIX listener; no mocks.
 */
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MCP_BROKER_READY_TIMEOUT_MS, waitForMcpBrokerReady } from "../../src/mcp/broker-spawn.js";
import { writeChannelToken } from "../../src/mcp/channel-token.js";
let dir = "";
let socketPath = "";
const servers = [];
function listenAt(p) {
    return new Promise((resolve) => {
        const server = net.createServer();
        servers.push(server);
        server.listen(p, () => resolve());
    });
}
beforeEach(() => {
    // short path: AF_UNIX paths are limited to ~104 bytes
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdy-"));
    socketPath = path.join(dir, "b.sock");
});
afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(undefined)))));
    fs.rmSync(dir, { recursive: true, force: true });
});
describe("RF-NMCP-029: waitForMcpBrokerReady", () => {
    it("RF-NMCP-029a: resolves true only AFTER the broker starts listening (late listener)", async () => {
        writeChannelToken(socketPath, "t0k3n");
        const started = Date.now();
        setTimeout(() => void listenAt(socketPath), 150);
        const ready = await waitForMcpBrokerReady({ socketPath, token: "t0k3n" }, { timeoutMs: 1500 });
        const elapsed = Date.now() - started;
        expect(ready).toBe(true);
        expect(elapsed).toBeGreaterThanOrEqual(140);
        expect(elapsed).toBeLessThan(1000); // polled, not slept to the bound
    });
    it("RF-NMCP-029b: a broker that never listens resolves false within the bound (never throws, never hangs)", async () => {
        writeChannelToken(socketPath, "t0k3n");
        const started = Date.now();
        const ready = await waitForMcpBrokerReady({ socketPath, token: "t0k3n" }, { timeoutMs: 200 });
        const elapsed = Date.now() - started;
        expect(ready).toBe(false);
        expect(elapsed).toBeGreaterThanOrEqual(190);
        expect(elapsed).toBeLessThan(600);
    });
    it("RF-NMCP-029c: no broker (kill switch / bootstrap failure) resolves false immediately", async () => {
        const started = Date.now();
        expect(await waitForMcpBrokerReady(null)).toBe(false);
        expect(Date.now() - started).toBeLessThan(25);
    });
    it("RF-NMCP-029d: a listening socket WITHOUT the token file is not ready until the token is published", async () => {
        await listenAt(socketPath);
        setTimeout(() => writeChannelToken(socketPath, "t0k3n"), 120);
        const started = Date.now();
        const ready = await waitForMcpBrokerReady({ socketPath, token: "t0k3n" }, { timeoutMs: 1500 });
        expect(ready).toBe(true);
        expect(Date.now() - started).toBeGreaterThanOrEqual(110);
    });
    it("RF-NMCP-029e: a regular FILE squatting the socket path is never mistaken for a ready broker", async () => {
        writeChannelToken(socketPath, "t0k3n");
        fs.writeFileSync(socketPath, "not a socket");
        expect(await waitForMcpBrokerReady({ socketPath, token: "t0k3n" }, { timeoutMs: 150 })).toBe(false);
    });
    it("RF-NMCP-029f: an already-ready broker costs no polling interval (steady-state turns pay ~0)", async () => {
        writeChannelToken(socketPath, "t0k3n");
        await listenAt(socketPath);
        const started = Date.now();
        expect(await waitForMcpBrokerReady({ socketPath, token: "t0k3n" }, { intervalMs: 500 })).toBe(true);
        expect(Date.now() - started).toBeLessThan(50);
    });
    it("RF-NMCP-029g: the default bound is 2 s and an oversized override is clamped to it", async () => {
        expect(MCP_BROKER_READY_TIMEOUT_MS).toBe(2000);
        writeChannelToken(socketPath, "t0k3n");
        const started = Date.now();
        expect(await waitForMcpBrokerReady({ socketPath, token: "t0k3n" }, { timeoutMs: 60_000, intervalMs: 100 })).toBe(false);
        const elapsed = Date.now() - started;
        expect(elapsed).toBeGreaterThanOrEqual(1950);
        expect(elapsed).toBeLessThan(2600);
    });
});
