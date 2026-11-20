// src/clm/debug.ts
// P-08: CLM debug-log path and rotation facade. RF-CLM-STD-11: the rotation
// algorithm itself lives in debug-rotation.ts; the sync and async surfaces are
// both thin wrappers over that single implementation.
import * as path from "node:path";
import { MAX_DEBUG_LOG_BYTES, rotateDebugLogAt } from "./debug-rotation.js";

export { MAX_DEBUG_LOG_BYTES } from "./debug-rotation.js";

export async function rotateDebugLog(logPath: string): Promise<void> {
  rotateDebugLogAt(logPath);
}

export function rotateDebugLogSync(logPath: string): void {
  rotateDebugLogAt(logPath);
}

/** The canonical CLM debug log lives at <projectRoot>/.agent/clm/debug.log. */
export function defaultDebugLogPath(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "clm", "debug.log");
}

export { dirname } from "node:path";
