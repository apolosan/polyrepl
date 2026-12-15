// src/clm/debug.ts
// P-08: CLM debug-log path and rotation facade. RF-CLM-STD-11: ONE rotation
// implementation (rotateDebugLogAt, below; debug-rotation.ts re-exports it) behind
// both the sync and async surfaces.
import * as fs from "node:fs";
import * as path from "node:path";
export const MAX_DEBUG_LOG_BYTES = 1024 * 1024;
export function rotateDebugLogAt(logPath) {
    try {
        const stat = fs.statSync(logPath);
        if (!stat.isFile() || stat.size < MAX_DEBUG_LOG_BYTES)
            return;
    }
    catch {
        return;
    }
    const backup = `${logPath}.1`;
    try {
        fs.unlinkSync(backup);
    }
    catch {
        /* no previous backup */
    }
    try {
        fs.renameSync(logPath, backup);
    }
    catch (e) {
        console.warn(`polyrepl: failed to rotate CLM debug log at ${logPath}`, e);
    }
}
export async function rotateDebugLog(logPath) {
    rotateDebugLogAt(logPath);
}
export function rotateDebugLogSync(logPath) {
    rotateDebugLogAt(logPath);
}
/** The canonical CLM debug log lives at <projectRoot>/.agent/clm/debug.log. */
export function defaultDebugLogPath(projectRoot) {
    return path.join(projectRoot, ".agent", "clm", "debug.log");
}
export { dirname } from "node:path";
