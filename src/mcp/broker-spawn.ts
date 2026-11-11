// src/mcp/broker-spawn.ts
//
// RF-CONF-12: host-side bootstrap of the per-project MCP broker.
//
// The broker is spawned lazily, once per projectRoot, detached and unref'd, so a session
// that never touches MCP pays zero. It exists so the MCP manager lives OUTSIDE the pi host
// event loop: the host blocks in execFileSync (learner CLI, up to 25 s) and shell/Julia/
// Lisp MCP calls must not queue behind that.
//
// Kill switch: `POLYREPL_MCP_SOCKET=0` (or `POLYREPL_MCP=0`) restores the CLI path exactly.

import { spawn as nodeSpawn } from "node:child_process";
import * as fs from "node:fs";
import { randomBytes } from "node:crypto";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveSocketPath } from "./socket-path.js";
import { readChannelToken, writeChannelToken } from "./channel-token.js";

export interface BrokerHandle {
  socketPath: string;
  token: string;
}

export type BrokerSpawn = (
  bin: string,
  args: string[],
  env: Record<string, string | undefined>,
) => { unref?: () => void; pid?: number };

export interface BrokerDeps {
  spawn?: BrokerSpawn;
  execPath?: string;
  entryPath?: string;
  /** Target for POLYREPL_MCP_SOCK / POLYREPL_MCP_SOCK_TOKEN (defaults to process.env). */
  env?: NodeJS.ProcessEnv;
  /** Source of the kill switches (defaults to process.env). */
  processEnv?: Record<string, string | undefined>;
  /** Runtime carrying the extension: a `.ts` entry only runs under Bun. */
  runtime?: "bun" | "node";
}

const brokers = new Map<string, BrokerHandle>();

/** Test isolation: forget every spawned broker (does not kill processes). */
export function resetBrokerForTests(): void {
  brokers.clear();
}

/** RF-CONF-12: sibling of this module — `.ts` under the source tree, `.js` under dist. */
export function brokerEntryPath(moduleUrl: string): string {
  const file = fileURLToPath(moduleUrl);
  const isTs = file.endsWith(".ts");
  return path.join(path.dirname(file), isTs ? "broker.ts" : "broker.js");
}

function disabled(env: Record<string, string | undefined>): boolean {
  return env.POLYREPL_MCP === "0" || env.POLYREPL_MCP_SOCKET === "0";
}

/**
 * Start (or reuse) the broker for one project root and publish the channel contract in
 * `env` so the interpreter sessions inherit it at spawn time. Never throws: a broker that
 * cannot start simply leaves the CLI fallback in place.
 */
export function ensureMcpBroker(projectRoot: string, deps: BrokerDeps = {}): BrokerHandle | null {
  const processEnv = deps.processEnv ?? process.env;
  if (disabled(processEnv)) return null;

  const target = deps.env ?? process.env;
  const existing = brokers.get(projectRoot);
  if (existing) {
    target.POLYREPL_MCP_SOCK = existing.socketPath;
    target.POLYREPL_MCP_SOCK_TOKEN = existing.token;
    return existing;
  }

  const socketPath =
    processEnv.POLYREPL_MCP_SOCK_DIR !== undefined || processEnv.POLYREPL_MCP_SOCK !== undefined
      ? resolveSocketPath(projectRoot, processEnv)
      : resolveSocketPath(projectRoot, processEnv);
  const token = randomBytes(16).toString("hex");
  // RF-CONF-15: publish the token in a file next to the socket BEFORE the broker starts, so
  // the broker can authenticate its clients even if the environment copy is lost.
  writeChannelToken(socketPath, token);
  const entry = deps.entryPath ?? brokerEntryPath(import.meta.url);
  const runtime = deps.runtime ?? (typeof (process.versions as { bun?: string }).bun === "string" ? "bun" : "node");
  // A source-tree entry is TypeScript: only Bun can run it. Under Node the CLI fallback
  // stays in place instead of spawning a process that dies on `Unknown file extension .ts`.
  if (entry.endsWith(".ts") && runtime !== "bun") return null;
  const bin = deps.execPath ?? process.execPath;
  const spawn = deps.spawn ?? (nodeSpawn as unknown as BrokerSpawn);

  try {
    // RF-CONF-15: the token travels via ARGV too: the environment copy can be lost
    // (a broker started by an older build, a stripped env) and then the server would
    // expect a different token than the clients send.
    const child = spawn(
      bin,
      [entry, "--project-root", projectRoot, "--socket", socketPath, "--token", token],
      {
      ...processEnv,
      POLYREPL_MCP_PROJECT_ROOT: projectRoot,
      POLYREPL_MCP_SOCKET_PATH: socketPath,
      POLYREPL_MCP_SOCK_TOKEN: token,
      POLYREPL_MCP_SOCK_DIR: path.dirname(socketPath),
        POLYREPL_MCP_JOURNAL: path.join(projectRoot, ".agent", "events.log"),
      },
    );
    child.unref?.();
  } catch {
    // Never break a turn on broker bootstrap; the CLI path still works.
    return null;
  }

  const handle: BrokerHandle = { socketPath, token };
  brokers.set(projectRoot, handle);
  target.POLYREPL_MCP_SOCK = socketPath;
  target.POLYREPL_MCP_SOCK_TOKEN = token;
  return handle;
}

/** RF-NMCP-029: upper bound of the per-turn readiness wait (debug RC7). */
export const MCP_BROKER_READY_TIMEOUT_MS = 2000;
const READY_INTERVAL_MS = 25;

function channelReady(handle: BrokerHandle): boolean {
  try {
    return fs.statSync(handle.socketPath).isSocket() && readChannelToken(handle.socketPath).length > 0;
  } catch {
    return false;
  }
}

/**
 * RF-NMCP-029: resolve true once the broker's socket is listening and its token file is
 * published, polling every `intervalMs` up to `timeoutMs` (clamped to 2 s). Never throws:
 * false (no broker, or not ready in time) leaves the bridges on their CLI fallback.
 */
export async function waitForMcpBrokerReady(
  handle: BrokerHandle | null,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<boolean> {
  if (!handle) return false;
  if (channelReady(handle)) return true;
  const timeoutMs = Math.min(Math.max(0, opts.timeoutMs ?? MCP_BROKER_READY_TIMEOUT_MS), MCP_BROKER_READY_TIMEOUT_MS);
  const intervalMs = Math.max(1, opts.intervalMs ?? READY_INTERVAL_MS);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, Math.max(1, deadline - Date.now()))));
    if (channelReady(handle)) return true;
  }
  return false;
}
