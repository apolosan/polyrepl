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
import type { McpManager, McpServerStatus } from "./manager.js";
import type { McpTurnBudget } from "./turn-budget.js";
import {
  MAX_FRAME_BYTES,
  NdjsonDecoder,
  encodeResponse,
  parseRequest,
  type FrameKind,
  type FrameResponse,
  type FrameTurn,
} from "./frame-codec.js";
import { resolveSocketPath, safeUnlinkSocket } from "./socket-path.js";
import { channelTokensMatch } from "./channel-auth.js";

export type SocketTransition =
  | { event: "channel_started"; socketPath: string; pid: number }
  | { event: "channel_closed"; socketPath: string; reason: string }
  | { event: "channel_fallback"; reason: string }
  | { event: "channel_protocol"; reason: string };

export interface McpSocketServerOptions {
  projectRoot: string;
  manager: McpManager;
  /** Shared secret from POLYREPL_MCP_SOCK_TOKEN; generated when absent. */
  token?: string;
  /** Override for tests. */
  socketPath?: string;
  maxFrameBytes?: number;
  /** Close automatically when no client has been connected for this long (0 = never). */
  idleMs?: number;
  /**
   * Keep the host process alive while listening (default true = do NOT). The broker runs
   * this server as its only handle, so it must be referenced there; an in-process host
   * must never be pinned by it.
   */
  unref?: boolean;
  /** RF-CONF-11: every lifecycle transition is observable. */
  onTransition?: (event: SocketTransition) => void;
  /**
   * RF-CONF-16: token comparator seam. Defaults to the constant-time shared
   * helper; a test may inject its own to observe that EVERY frame goes through
   * one fixed-length comparison (never a `!==` short-circuit).
   */
  compareToken?: (received: unknown, expected: string) => boolean;
}

interface ClientState {
  socket: net.Socket;
  decoder: NdjsonDecoder;
}

/** Errors that carry a stable class, mirroring the transport taxonomy. */
function classify(err: unknown): { message: string; error_class: string } {
  const candidate = err as { error_class?: unknown; message?: unknown } | null;
  return {
    message: typeof candidate?.message === "string" ? candidate.message : String(err),
    error_class: typeof candidate?.error_class === "string" ? candidate.error_class : "rpc",
  };
}

export class McpSocketServer {
  readonly socketPath: string;
  readonly token: string;
  private readonly options: McpSocketServerOptions;
  private readonly maxFrameBytes: number;
  private server: net.Server | null = null;
  private readonly clients = new Set<ClientState>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(options: McpSocketServerOptions) {
    this.options = options;
    this.socketPath = options.socketPath ?? resolveSocketPath(options.projectRoot);
    this.token = options.token ?? crypto.randomBytes(16).toString("hex");
    this.maxFrameBytes = options.maxFrameBytes ?? MAX_FRAME_BYTES;
  }

  get activeClients(): number {
    return this.clients.size;
  }

  private transition(event: SocketTransition): void {
    this.options.onTransition?.(event);
  }

  async start(): Promise<void> {
    if (this.server) return;
    const dir = path.dirname(this.socketPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      /* an existing runtime dir may be stricter already */
    }
    const stale = safeUnlinkSocket(this.socketPath);
    if (stale === "not-a-socket") {
      throw new Error(`refusing to replace ${this.socketPath}: it exists but is not a socket`);
    }

    const server = net.createServer((socket) => this.onConnection(socket));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => {
        server.removeListener("listening", onListening);
        reject(err);
      };
      const onListening = (): void => {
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
    } catch {
      /* best effort: umask may already give 0600 */
    }
    // Default: never keep the HOST process alive. The broker opts out (unref: false).
    if (this.options.unref !== false) (server as net.Server & { unref?: () => void }).unref?.();
    this.transition({ event: "channel_started", socketPath: this.socketPath, pid: process.pid });
  }

  private onConnection(socket: net.Socket): void {
    const state: ClientState = { socket, decoder: new NdjsonDecoder(this.maxFrameBytes) };
    this.clients.add(state);
    socket.setEncoding("utf8");
    this.cancelIdleClose();
    socket.on("data", (chunk: string) => {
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
      for (const frame of frames) void this.handleFrame(state, frame);
    });
    socket.on("error", () => this.dropClient(state));
    socket.on("close", () => this.dropClient(state));
  }

  private dropClient(state: ClientState): void {
    if (!this.clients.delete(state)) return;
    try {
      state.socket.destroy();
    } catch {
      /* already gone */
    }
    if (this.clients.size === 0) this.scheduleIdleClose();
  }

  private scheduleIdleClose(): void {
    const idleMs = this.options.idleMs ?? 0;
    if (idleMs <= 0 || this.closed) return;
    this.cancelIdleClose();
    this.idleTimer = setTimeout(() => {
      void this.close("idle");
    }, idleMs);
    (this.idleTimer as { unref?: () => void }).unref?.();
  }

  private cancelIdleClose(): void {
    if (this.idleTimer === null) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private reply(state: ClientState, response: FrameResponse): void {
    if (state.socket.destroyed) return;
    try {
      state.socket.write(encodeResponse(response));
    } catch {
      /* a vanished client is not an error */
    }
  }

  private turnFromFrame(turn: FrameTurn | undefined): McpTurnBudget | undefined {
    if (!turn) return undefined;
    return { id: turn.id, dir: turn.dir };
  }

  private async handleFrame(state: ClientState, frame: unknown): Promise<void> {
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
        const tools = await this.options.manager.tools(request.server!);
        this.reply(state, { id: request.id, ok: true, result: tools });
        return;
      }
      // RF-CONF-10: the manager enforces the single allowance inside call() — the SAME
      // on-disk ledger as the in-process path. The server never consumes it twice.
      const result = (await this.options.manager.call(
        request.server!,
        request.tool!,
        request.args ?? {},
        { turn: this.turnFromFrame(request.turn) },
      )) as { ok: boolean; text?: string; content?: unknown; error?: string; error_class?: string };
      this.reply(
        state,
        result.ok
          ? { id: request.id, ok: true, result: { text: result.text ?? "", content: result.content } }
          : {
              id: request.id,
              ok: false,
              error: result.error ?? result.text ?? "mcp call failed",
              error_class: result.error_class ?? "rpc",
            },
      );
    } catch (err) {
      const { message, error_class } = classify(err);
      this.reply(state, { id: request.id, ok: false, error: message, error_class });
    }
  }

  async stop(reason = "stopped"): Promise<void> {
    return this.close(reason);
  }

  async close(reason = "closed"): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.cancelIdleClose();
    for (const client of [...this.clients]) this.dropClient(client);
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    safeUnlinkSocket(this.socketPath);
    this.transition({ event: "channel_closed", socketPath: this.socketPath, reason });
  }
}

/** RF-CONF-01 parity helper for the [MCP] section: which channel served the turn. */
export type SocketChannelState = "unix-socket" | "cli" | "off";

export function socketChannelState(
  env: Record<string, string | undefined> = process.env,
): SocketChannelState {
  if (env.POLYREPL_MCP === "0") return "off";
  if (env.POLYREPL_MCP_SOCKET === "0") return "cli";
  return env.POLYREPL_MCP_SOCK ? "unix-socket" : "cli";
}

export type { McpServerStatus };
