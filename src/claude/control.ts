// Control channel between Claude Code hook / slash-command processes and the long-lived
// polyrepl MCP server of the same Claude Code process. One NDJSON request per connection.
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { Env } from "./llm-registry.js";

export type ControlRequest =
  | { op: "hook"; event: string; input: Record<string, unknown> }
  | { op: "command"; name: string; args: string }
  | { op: "wake"; timeoutMs: number }
  | { op: "panel"; rowId?: string; delta?: number };

/**
 * The owning Claude Code process id. Measured (Claude Code 2.1.332): `CLAUDE_PID` is
 * inherited from an outer session and is NOT reliable; `CLAUDE_CODE_MESSAGING_SOCKET`
 * (`/tmp/cc-socks/<pid>.sock`) names the real process in both MCP servers and hooks.
 */
export function claudeProcessKey(env: Env, fallbackPid: number): string {
  const m = /(\d+)\.sock$/.exec(env.CLAUDE_CODE_MESSAGING_SOCKET ?? "");
  return m?.[1] ?? String(fallbackPid);
}

export function controlSocketPath(key: string, env: Env = process.env): string {
  const dir = env.XDG_RUNTIME_DIR && fs.existsSync(env.XDG_RUNTIME_DIR) ? env.XDG_RUNTIME_DIR : os.tmpdir();
  return path.join(dir, `polyrepl-cc-${key}.sock`);
}

export function serveControl(socketPath: string, handle: (req: ControlRequest) => Promise<unknown>): net.Server {
  try {
    fs.unlinkSync(socketPath);
  } catch {
    /* no stale socket */
  }
  const server = net.createServer((conn) => {
    let buf = "";
    conn.on("data", async (chunk) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = "";
      let reply: unknown;
      try {
        reply = { ok: true, result: await handle(JSON.parse(line) as ControlRequest) };
      } catch (err) {
        reply = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      conn.end(JSON.stringify(reply) + "\n");
    });
    conn.on("error", () => undefined);
  });
  // RF-CC-CTL-01: a listen failure must not become an uncaught 'error' that kills the MCP server; hooks fall back in-process.
  server.on("error", (err) => console.error(`polyrepl: control socket ${socketPath} unavailable`, err));
  server.listen(socketPath, () => {
    try {
      fs.chmodSync(socketPath, 0o600);
    } catch {
      /* best effort */
    }
  });
  return server;
}

/** Send one request; resolves null when no server listens (caller falls back in-process). */
export function requestControl(socketPath: string, req: ControlRequest, timeoutMs: number): Promise<{ ok: boolean; result?: any; error?: string } | null> {
  return new Promise((resolve) => {
    const conn = net.connect(socketPath);
    let buf = "";
    const timer = setTimeout(() => {
      conn.destroy();
      resolve(null);
    }, timeoutMs);
    conn.on("connect", () => conn.write(JSON.stringify(req) + "\n"));
    conn.on("data", (c) => (buf += c));
    conn.on("end", () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(buf));
      } catch {
        resolve(null);
      }
    });
    conn.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}
