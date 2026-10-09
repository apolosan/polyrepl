// src/clm/debug.ts
// P-08: log rotation for the CLM debug channel. When the active log file
// exceeds MAX_DEBUG_LOG_BYTES, it is moved to <logPath>.1 and a fresh
// <logPath> is left for the next write. Rotation is best-effort and never
// throws — a debug log is observational, not a critical path.
import { rename, stat, unlink } from "node:fs/promises";
import { dirname } from "node:path";
/** Hard cap for the active debug log before rotation. 1 MiB. */
export const MAX_DEBUG_LOG_BYTES = 1024 * 1024;
/**
 * Rotate the log file at `logPath` when it exceeds MAX_DEBUG_LOG_BYTES.
 * Moves the current file to `<logPath>.1` (overwriting any previous .1).
 * Silent no-op when the file does not exist or is under the cap.
 */
export async function rotateDebugLog(logPath: string): Promise<void> {
  try {
    const s = await stat(logPath);
    if (!s.isFile() || s.size < MAX_DEBUG_LOG_BYTES) return;
  } catch {
    return; // file does not exist or is unreadable — nothing to rotate
  }
  const backupPath = `${logPath}.1`;
  try {
    await unlink(backupPath);
  } catch {
    /* no previous backup */
  }
  try {
    await rename(logPath, backupPath);
  } catch (e) {
    console.warn(`polyrepl: failed to rotate CLM debug log at ${logPath}`, e);
  }
}
/**
 * Synchronous variant of rotateDebugLog — used when an async boundary would
 * delay the observation that should be persisted. Same semantics; never throws.
 */
export function rotateDebugLogSync(logPath: string): void {
  try {
    const s = require("node:fs").statSync(logPath);
    if (!s.isFile() || s.size < MAX_DEBUG_LOG_BYTES) return;
  } catch {
    return;
  }
  const backupPath = `${logPath}.1`;
  try {
    require("node:fs").unlinkSync(backupPath);
  } catch {
    /* no previous backup */
  }
  try {
    require("node:fs").renameSync(logPath, backupPath);
  } catch (e) {
    console.warn(`polyrepl: failed to rotate CLM debug log at ${logPath}`, e);
  }
}
/** Path helper: the canonical CLM debug log lives at <projectRoot>/.agent/polyrepl-clm/debug.log. */
export function defaultDebugLogPath(projectRoot: string): string {
  return path_join(projectRoot, ".agent", "clm", "debug.log");
}
// Tiny inlined path.join so the file does not need a top-level "node:path" import for one call.
function path_join(...parts: string[]): string {
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (i === 0) { out = part; continue; }
    if (out.endsWith("/") || part.startsWith("/")) {
      out += part;
    } else {
      out += "/" + part;
    }
  }
  return out;
}
// Re-export dirname for callers that need to ensure the directory exists.
export { dirname };