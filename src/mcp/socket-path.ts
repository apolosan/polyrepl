// src/mcp/socket-path.ts
//
// RF-CONF-09: where the per-project Unix socket lives, and how a stale one is removed.
//
// Two hard constraints drive this file:
//   1. `sun_path` is 92-108 bytes (Linux) and Julia documents the same limit, so the path
//      can never embed the projectRoot. A 16-hex digest of the absolute root keeps it at
//      ~40 bytes for any input.
//   2. The base directory is shared (XDG_RUNTIME_DIR or /tmp), so an unlink must prove the
//      path is a socket first. A symlink or a regular file at that name is never deleted.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const SOCKET_DIR_NAME = "polyrepl-mcp";

/** RF-CONF-09: deterministic, short, per-user socket path for one projectRoot. */
export function resolveSocketPath(
  projectRoot: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const base = env.POLYREPL_MCP_SOCK_DIR || env.XDG_RUNTIME_DIR || os.tmpdir();
  let real = path.resolve(projectRoot);
  try {
    real = fs.realpathSync(real);
  } catch {
    /* a not-yet-created root still gets a stable path */
  }
  const digest = createHash("sha256").update(real).digest("hex").slice(0, 16);
  return path.join(base, SOCKET_DIR_NAME, `${digest}.sock`);
}

export type UnlinkOutcome = "missing" | "unlinked" | "not-a-socket";

/** RF-CONF-09: remove a stale socket, and ONLY a socket. */
export function safeUnlinkSocket(socketPath: string): UnlinkOutcome {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(socketPath);
  } catch {
    return "missing";
  }
  if (!stat.isSocket()) return "not-a-socket";
  try {
    fs.unlinkSync(socketPath);
    return "unlinked";
  } catch {
    return "missing";
  }
}
