// src/mcp/broker.ts
//
// RF-CONF-12: the per-project MCP broker process.
//
// One process per projectRoot, spawned lazily by the host (broker-spawn.ts) with a token
// and a socket path. It owns the McpManager, so warm connections, the circuit breaker, the
// persisted catalog and the turn ledger all live OUTSIDE the pi host event loop.
//
// Exits on SIGTERM/SIGINT (host shutdown) or after two minutes without a client, so a
// crashed host never leaves a process behind — only a socket file, which the next start
// removes after proving it is a socket (socket-path.ts:safeUnlinkSocket).
import { randomBytes } from "node:crypto";
import { appendEvent } from "../repl/journal.js";
import { McpManager } from "./manager.js";
import { McpSocketServer } from "./socket-server.js";
import { resolveSocketPath } from "./socket-path.js";
import { removeChannelToken, resolveChannelToken, writeChannelToken } from "./channel-token.js";
function argValue(name, fallback) {
    const index = process.argv.indexOf(name);
    if (index >= 0 && process.argv[index + 1] !== undefined)
        return process.argv[index + 1];
    return fallback;
}
const projectRoot = argValue("--project-root", process.env.POLYREPL_MCP_PROJECT_ROOT ?? process.cwd());
const socketPath = argValue("--socket", process.env.POLYREPL_MCP_SOCKET_PATH ?? resolveSocketPath(projectRoot));
// RF-CONF-15: the environment copy is the fast path; the token file next to the socket
// is the durable one. A broker that finds neither generates and publishes its own.
let token = argValue("--token", "") || resolveChannelToken(socketPath, process.env);
if (token === "") {
    token = randomBytes(16).toString("hex");
}
writeChannelToken(socketPath, token);
const journalPath = process.env.POLYREPL_MCP_JOURNAL;
const idleMs = Number.parseInt(process.env.POLYREPL_MCP_IDLE_MS ?? "", 10);
const manager = new McpManager({ projectRoot });
const server = new McpSocketServer({
    projectRoot,
    manager,
    token,
    socketPath,
    idleMs: Number.isFinite(idleMs) && idleMs > 0 ? idleMs : 120_000,
    // The broker has no other handle: the listening server is what keeps it alive.
    unref: false,
    onTransition: (event) => {
        if (journalPath)
            appendEvent(journalPath, { ...event });
    },
});
await server.start();
let stopping = false;
const shutdown = async (reason) => {
    if (stopping)
        return;
    stopping = true;
    await server.close(reason).catch(() => undefined);
    await manager.shutdown().catch(() => undefined);
    removeChannelToken(socketPath, token);
    process.exit(0);
};
process.on("SIGTERM", () => void shutdown("sigterm"));
process.on("SIGINT", () => void shutdown("sigint"));
process.on("uncaughtException", () => void shutdown("uncaught"));
