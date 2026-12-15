// src/mcp/socket-server.ts
//
// RF-CONF-08/10/11: the Unix-socket host-call server.
//
// Why a socket and not the in-process channel: Julia and SBCL have stdlib/native AF_UNIX
// clients (Julia `Sockets.connect`, SBCL `sb-bsd-sockets`), so the SAME wire reaches both
// without a new dependency, and the broker process keeps the McpManager (warm connections,
// breaker, catalog) out of the pi host event loop — which blocks in execFileSync for up to
// 25 s on the learner CLI.
//
// The server is a Guard + Adapter: it adapts NDJSON frames to McpManager calls and guards
// the token, the frame size and the turn budget. It owns no MCP logic.
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { MAX_FRAME_BYTES, NdjsonDecoder, encodeResponse, parseRequest, } from "./frame-codec.js";
import { resolveSocketPath, safeUnlinkSocket } from "./socket-path.js";
import { channelTokensMatch } from "./channel-auth.js";
/** Errors that carry a stable class, mirroring the transport taxonomy. */
function classify(err) {
    const candidate = err;
    return {
        message: typeof candidate?.message === "string" ? candidate.message : String(err),
        error_class: typeof candidate?.error_class === "string" ? candidate.error_class : "rpc",
    };
}
export class McpSocketServer {
    socketPath;
    token;
    options;
    maxFrameBytes;
    server = null;
    clients = new Set();
    idleTimer = null;
    closed = false;
    constructor(options) {
        this.options = options;
        this.socketPath = options.socketPath ?? resolveSocketPath(options.projectRoot);
        this.token = options.token ?? crypto.randomBytes(16).toString("hex");
        this.maxFrameBytes = options.maxFrameBytes ?? MAX_FRAME_BYTES;
    }
    get activeClients() {
        return this.clients.size;
    }
    transition(event) {
        this.options.onTransition?.(event);
    }
    async start() {
        if (this.server)
            return;
        const dir = path.dirname(this.socketPath);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        try {
            fs.chmodSync(dir, 0o700);
        }
        catch {
            /* an existing runtime dir may be stricter already */
        }
        const stale = safeUnlinkSocket(this.socketPath);
        if (stale === "not-a-socket") {
            throw new Error(`refusing to replace ${this.socketPath}: it exists but is not a socket`);
        }
        const server = net.createServer((socket) => this.onConnection(socket));
        this.server = server;
        await new Promise((resolve, reject) => {
            const onError = (err) => {
                server.removeListener("listening", onListening);
                reject(err);
            };
            const onListening = () => {
                server.removeListener("error", onError);
                resolve();
            };
            server.once("error", onError);
            server.once("listening", onListening);
            server.listen(this.socketPath);
        });
        // 0600: same-uid only; the directory is 0700 and the name is a digest of the root.
        try {
            fs.chmodSync(this.socketPath, 0o600);
        }
        catch {
            /* best effort: umask may already give 0600 */
        }
        // Default: never keep the HOST process alive. The broker opts out (unref: false).
        if (this.options.unref !== false)
            server.unref?.();
        this.transition({ event: "channel_started", socketPath: this.socketPath, pid: process.pid });
    }
    onConnection(socket) {
        const state = { socket, decoder: new NdjsonDecoder(this.maxFrameBytes) };
        this.clients.add(state);
        socket.setEncoding("utf8");
        this.cancelIdleClose();
        socket.on("data", (chunk) => {
            const { frames, errors } = state.decoder.push(chunk);
            for (const error of errors) {
                this.transition({ event: "channel_protocol", reason: error.message });
                this.reply(state, {
                    id: 0,
                    ok: false,
                    error: `${error.code}: ${error.message}`,
                    error_class: "channel_protocol",
                });
            }
            for (const frame of frames)
                void this.handleFrame(state, frame);
        });
        socket.on("error", () => this.dropClient(state));
        socket.on("close", () => this.dropClient(state));
    }
    dropClient(state) {
        if (!this.clients.delete(state))
            return;
        try {
            state.socket.destroy();
        }
        catch {
            /* already gone */
        }
        if (this.clients.size === 0)
            this.scheduleIdleClose();
    }
    scheduleIdleClose() {
        const idleMs = this.options.idleMs ?? 0;
        if (idleMs <= 0 || this.closed)
            return;
        this.cancelIdleClose();
        this.idleTimer = setTimeout(() => {
            void this.close("idle");
        }, idleMs);
        this.idleTimer.unref?.();
    }
    cancelIdleClose() {
        if (this.idleTimer === null)
            return;
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
    }
    reply(state, response) {
        if (state.socket.destroyed)
            return;
        try {
            state.socket.write(encodeResponse(response));
        }
        catch {
            /* a vanished client is not an error */
        }
    }
    turnFromFrame(turn) {
        if (!turn)
            return undefined;
        return { id: turn.id, dir: turn.dir };
    }
    async handleFrame(state, frame) {
        const parsed = parseRequest(frame);
        if (!parsed.ok) {
            this.transition({ event: "channel_protocol", reason: parsed.error });
            this.reply(state, { id: 0, ok: false, error: parsed.error, error_class: "channel_protocol" });
            return;
        }
        const request = parsed.request;
        // Constant-time comparison via the shared helper (RF-CONF-16): one
        // fixed-length comparison per frame, no short-circuit, no length leak.
        // Replay protection is NOT added — see channel-auth.ts header.
        const tokensMatch = this.options.compareToken ?? channelTokensMatch;
        if (!tokensMatch(request.token, this.token)) {
            this.transition({ event: "channel_protocol", reason: "bad token" });
            this.reply(state, {
                id: request.id,
                ok: false,
                error: "invalid channel token",
                error_class: "channel_protocol",
            });
            state.socket.end();
            return;
        }
        try {
            if (request.kind === "mcp_servers") {
                this.reply(state, { id: request.id, ok: true, result: this.options.manager.listServers() });
                return;
            }
            if (request.kind === "mcp_tools") {
                const tools = await this.options.manager.tools(request.server);
                this.reply(state, { id: request.id, ok: true, result: tools });
                return;
            }
            // RF-CONF-10: the manager enforces the single allowance inside call() — the SAME
            // on-disk ledger as the in-process path. The server never consumes it twice.
            const result = (await this.options.manager.call(request.server, request.tool, request.args ?? {}, { turn: this.turnFromFrame(request.turn) }));
            this.reply(state, result.ok
                ? { id: request.id, ok: true, result: { text: result.text ?? "", content: result.content } }
                : {
                    id: request.id,
                    ok: false,
                    error: result.error ?? result.text ?? "mcp call failed",
                    error_class: result.error_class ?? "rpc",
                });
        }
        catch (err) {
            const { message, error_class } = classify(err);
            this.reply(state, { id: request.id, ok: false, error: message, error_class });
        }
    }
    async stop(reason = "stopped") {
        return this.close(reason);
    }
    async close(reason = "closed") {
        if (this.closed)
            return;
        this.closed = true;
        this.cancelIdleClose();
        for (const client of [...this.clients])
            this.dropClient(client);
        const server = this.server;
        this.server = null;
        if (server)
            await new Promise((resolve) => server.close(() => resolve()));
        safeUnlinkSocket(this.socketPath);
        this.transition({ event: "channel_closed", socketPath: this.socketPath, reason });
    }
}
export function socketChannelState(env = process.env) {
    if (env.POLYREPL_MCP === "0")
        return "off";
    if (env.POLYREPL_MCP_SOCKET === "0")
        return "cli";
    return env.POLYREPL_MCP_SOCK ? "unix-socket" : "cli";
}
