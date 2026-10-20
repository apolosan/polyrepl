// src/mcp/transport.ts
//
// MCP transports behind one interface (Adapter). Two implementations:
//   - stdio: persistent child process, NDJSON framing, id multiplexing,
//     full lifecycle handshake (`initialize` -> `notifications/initialized`).
//   - streamable HTTP: POST + JSON/SSE response parsing, `Mcp-Session-Id`,
//     custom headers, single retry on `initialize` only (audit P-01: a
//     `tools/call` is NEVER retried — the server may already have performed it).
//
// Errors carry a stable `error_class` so callers never parse prose.

import { spawn, type ChildProcess } from "node:child_process";
import type { McpServerConfig } from "./config.js";

export type McpErrorClass =
  | "timeout"
  | "spawn"
  | "rpc"
  | "config"
  | "auth"
  | "http"
  | "unknown_server"
  | "disabled"
  | "circuit_open"
  | "approval_required"
  | "unknown_tool"
  | "malformed"
  // RF-NMCP-020: one MCP tool execution per polyrepl invocation.
  | "turn_budget_exhausted"
  | "budget_unavailable";

export class McpTransportError extends Error {
  readonly error_class: McpErrorClass;
  constructor(errorClass: McpErrorClass, message: string) {
    super(message);
    this.name = "McpTransportError";
    this.error_class = errorClass;
  }
}

export interface McpTransport {
  /** True while the underlying channel can still be used. */
  readonly alive: boolean;
  request(method: string, params: unknown, timeoutMs: number): Promise<unknown>;
  close(): void;
}

export const MCP_PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "polyrepl-native-mcp", version: "1.0.0" };

// ---------------------------------------------------------------------------
// stdio
// ---------------------------------------------------------------------------

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export interface StdioTransportOptions {
  projectRoot: string;
  connectTimeoutMs?: number;
}

export class StdioTransport implements McpTransport {
  private child: ChildProcess | null = null;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private ready: Promise<void> | null = null;
  private stderrTail = "";
  private dead = false;

  constructor(
    private readonly cfg: McpServerConfig,
    private readonly opts: StdioTransportOptions,
  ) {}

  get alive(): boolean {
    return this.child !== null && !this.dead && this.child.exitCode === null;
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      if (!this.cfg.command) {
        reject(new McpTransportError("config", `server "${this.cfg.name}" has no command`));
        return;
      }
      let child: ChildProcess;
      try {
        child = spawn(this.cfg.command, this.cfg.args, {
          cwd: this.cfg.cwd ?? this.opts.projectRoot,
          env: { ...process.env, ...this.cfg.env },
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        reject(new McpTransportError("spawn", `failed to spawn "${this.cfg.name}": ${String(err)}`));
        return;
      }
      this.child = child;
      child.stdout?.on("data", (chunk: Buffer) => this.onData(chunk));
      child.stderr?.on("data", (chunk: Buffer) => {
        this.stderrTail = (this.stderrTail + chunk.toString("utf8")).slice(-800);
      });
      child.on("error", (err) => {
        this.failAll(new McpTransportError("spawn", `server "${this.cfg.name}" process error: ${err.message}`));
      });
      child.on("exit", (code) => {
        this.dead = true;
        this.failAll(
          new McpTransportError(
            "spawn",
            `server "${this.cfg.name}" exited (code=${code ?? "null"})${this.stderrTail ? `; stderr: ${this.stderrTail}` : ""}`,
          ),
        );
      });
      const timeoutMs = this.opts.connectTimeoutMs ?? 15_000;
      this.request("initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      }, timeoutMs)
        .then((result) => {
          const info = result as { serverInfo?: unknown } | null;
          if (!info || typeof info !== "object" || !info.serverInfo) {
            reject(new McpTransportError("malformed", `server "${this.cfg.name}" initialize response has no serverInfo`));
            return;
          }
          this.notify("notifications/initialized");
          resolve();
        })
        .catch((err: Error) => reject(err));
    });
    return this.ready;
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString("utf8");
    for (;;) {
      const nl = this.buffer.indexOf("\n");
      if (nl < 0) break;
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      if (!line.trim()) continue;
      let msg: { id?: unknown; result?: unknown; error?: { code?: number; message?: string } };
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof msg.id === "number" && this.pending.has(msg.id)) {
        const pending = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.error) {
          pending.reject(new McpTransportError("rpc", `server "${this.cfg.name}" RPC error ${msg.error.code ?? ""}: ${msg.error.message ?? "unknown"}`));
        } else {
          pending.resolve(msg.result);
        }
      }
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private notify(method: string, params?: unknown): void {
    try {
      this.child?.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) }) + "\n");
    } catch {
      /* notification is best-effort */
    }
  }

  async request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.dead) throw new McpTransportError("spawn", `server "${this.cfg.name}" is not running`);
    if (method !== "initialize") await this.start();
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        // A timed-out request desyncs the channel: drop the connection so the
        // next call reconnects cleanly instead of reading a stale reply.
        reject(new McpTransportError("timeout", `server "${this.cfg.name}" did not respond to ${method} within ${timeoutMs}ms`));
        this.close();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child?.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new McpTransportError("spawn", `server "${this.cfg.name}" stdin closed: ${String(err)}`));
      }
    });
  }

  close(): void {
    this.dead = true;
    this.failAll(new McpTransportError("spawn", `server "${this.cfg.name}" connection closed`));
    const child = this.child;
    this.child = null;
    this.ready = null;
    if (child && child.exitCode === null) {
      try {
        child.kill("SIGTERM");
        const kill = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            /* already gone */
          }
        }, 500);
        kill.unref?.();
        child.once("exit", () => clearTimeout(kill));
      } catch {
        /* already gone */
      }
    }
  }
}

// ---------------------------------------------------------------------------
// streamable HTTP
// ---------------------------------------------------------------------------

function parseSseBody(body: string): unknown {
  let last: string | null = null;
  for (const chunk of body.split("\n\n")) {
    for (const line of chunk.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.startsWith("data:")) {
        const data = trimmed.slice(5).trim();
        if (data && data !== "[DONE]") last = data;
      }
    }
  }
  if (last === null) throw new McpTransportError("malformed", "SSE response contained no data events");
  return JSON.parse(last);
}

export class HttpTransport implements McpTransport {
  private sessionId: string | null = null;
  private initialized = false;
  private dead = false;

  constructor(private readonly cfg: McpServerConfig) {}

  get alive(): boolean {
    return !this.dead;
  }

  private async post(payload: unknown, timeoutMs: number): Promise<{ status: number; body: string; contentType: string }> {
    if (!this.cfg.url) throw new McpTransportError("config", `server "${this.cfg.name}" has no url`);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "user-agent": `${CLIENT_INFO.name}/${CLIENT_INFO.version}`,
      ...this.cfg.headers,
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    let response: Response;
    try {
      response = await fetch(this.cfg.url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = (err as { name?: string }).name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new McpTransportError("timeout", `server "${this.cfg.name}" timed out after ${timeoutMs}ms`);
      }
      throw new McpTransportError("http", `server "${this.cfg.name}" network error: ${String(err)}`);
    }
    const sid = response.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    const body = await response.text();
    return { status: response.status, body, contentType: response.headers.get("content-type") ?? "" };
  }

  private decode(body: string, contentType: string): unknown {
    if (contentType.includes("text/event-stream")) return parseSseBody(body);
    if (!body.trim()) return null;
    return JSON.parse(body);
  }

  private async initialize(timeoutMs: number): Promise<void> {
    // Audit P-01: only the idempotent handshake is retried (once) on 5xx.
    let attempt = 0;
    for (;;) {
      attempt += 1;
      const res = await this.post(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
        },
        timeoutMs,
      );
      if (res.status >= 500 && attempt === 1) continue;
      if (res.status >= 400) {
        const cls: McpErrorClass = res.status === 401 || res.status === 403 ? "auth" : "http";
        throw new McpTransportError(cls, `server "${this.cfg.name}" initialize failed: HTTP ${res.status} ${res.body.slice(0, 200)}`);
      }
      const msg = this.decode(res.body, res.contentType) as { error?: unknown; result?: { serverInfo?: unknown } } | null;
      if (!msg || typeof msg !== "object") {
        throw new McpTransportError("malformed", `server "${this.cfg.name}" returned a non-object initialize response`);
      }
      if (msg.error) throw new McpTransportError("rpc", `server "${this.cfg.name}" initialize error: ${JSON.stringify(msg.error).slice(0, 200)}`);
      if (!msg.result?.serverInfo) {
        throw new McpTransportError("malformed", `server "${this.cfg.name}" initialize response has no serverInfo`);
      }
      await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, timeoutMs);
      this.initialized = true;
      return;
    }
  }

  async request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.dead) throw new McpTransportError("http", `server "${this.cfg.name}" transport is closed`);
    if (!this.initialized) await this.initialize(timeoutMs);
    const res = await this.post({ jsonrpc: "2.0", id: 2, method, params }, timeoutMs);
    if (res.status >= 400) {
      const cls: McpErrorClass = res.status === 401 || res.status === 403 ? "auth" : "http";
      throw new McpTransportError(cls, `server "${this.cfg.name}" ${method} failed: HTTP ${res.status} ${res.body.slice(0, 200)}`);
    }
    const msg = this.decode(res.body, res.contentType) as { error?: { message?: string }; result?: unknown } | null;
    if (!msg || typeof msg !== "object") {
      throw new McpTransportError("malformed", `server "${this.cfg.name}" returned a non-object response for ${method}`);
    }
    if (msg.error) {
      throw new McpTransportError("rpc", `server "${this.cfg.name}" RPC error on ${method}: ${msg.error.message ?? JSON.stringify(msg.error).slice(0, 200)}`);
    }
    return msg.result ?? {};
  }

  close(): void {
    this.dead = true;
  }
}
