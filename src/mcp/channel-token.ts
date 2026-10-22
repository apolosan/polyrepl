// src/mcp/channel-token.ts
//
// RF-CONF-15: the shared secret that authenticates the Unix-socket MCP channel.
//
// The socket path is deterministic per projectRoot, but the broker process is detached
// and outlives the host that spawned it. The token therefore travels in TWO channels:
// the environment (fast, inherited by the interpreter sessions) and a 0600 file next to
// the socket (durable). Without the file, a broker whose environment never carried the
// token expects an EMPTY token and rejects every client frame with
// "invalid channel token" (error_class=channel_protocol) — the Julia and Common Lisp
// REPLs then lose MCP for the whole session.

import * as fs from "node:fs";
import * as path from "node:path";

/** The token file lives next to the socket: <socketPath>.token. */
export function channelTokenPath(socketPath: string): string {
  return `${socketPath}.token`;
}

/** The token a live broker published. Empty string when absent or unreadable. */
export function readChannelToken(socketPath: string): string {
  try {
    return fs.readFileSync(channelTokenPath(socketPath), "utf8").trim();
  } catch {
    return "";
  }
}

/** Publish the token for the broker (and for a host that adopts it later). Owner-only. */
export function writeChannelToken(socketPath: string, token: string): void {
  const file = channelTokenPath(socketPath);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, token, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  } catch {
    /* the channel degrades to the CLI path */
  }
}

/** Drop the published token. With expectedToken, only when it is still ours. */
export function removeChannelToken(socketPath: string, expectedToken?: string): void {
  const file = channelTokenPath(socketPath);
  if (expectedToken !== undefined && readChannelToken(socketPath) !== expectedToken) return;
  try {
    fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
}

/** The environment copy wins; the file is the fallback. Empty when neither has one. */
export function resolveChannelToken(
  socketPath: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const fromEnv = (env.POLYREPL_MCP_SOCK_TOKEN ?? "").trim();
  return fromEnv !== "" ? fromEnv : readChannelToken(socketPath);
}
