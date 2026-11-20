// src/clm/debug-rotation.ts
// RF-CLM-STD-11: one rotation implementation shared by the sync and async CLM
// debug-log surfaces. Best-effort by design: a debug log is observational.
import * as fs from "node:fs";

export const MAX_DEBUG_LOG_BYTES = 1024 * 1024;

export function rotateDebugLogAt(logPath: string): void {
  try {
    const stat = fs.statSync(logPath);
    if (!stat.isFile() || stat.size < MAX_DEBUG_LOG_BYTES) return;
  } catch {
    return;
  }
  const backup = `${logPath}.1`;
  try {
    fs.unlinkSync(backup);
  } catch {
    /* no previous backup */
  }
  try {
    fs.renameSync(logPath, backup);
  } catch (e) {
    console.warn(`polyrepl: failed to rotate CLM debug log at ${logPath}`, e);
  }
}
