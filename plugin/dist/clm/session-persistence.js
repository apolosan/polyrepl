// src/clm/session-persistence.ts
// RF-CLM-032: complete session entry persistence.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
function sessionPath(sessionId, baseDir) {
    return join(baseDir, "sessions", `${sessionId}.json`);
}
export function saveSessionState(sessionId, state, baseDir = ".agent/polyrepl-clm") {
    const path = sessionPath(sessionId, baseDir);
    mkdirSync(join(baseDir, "sessions"), { recursive: true });
    writeFileSync(path, JSON.stringify(state, null, 2), "utf8");
    return path;
}
export function loadSessionState(sessionId, baseDir = ".agent/polyrepl-clm") {
    const path = sessionPath(sessionId, baseDir);
    if (!existsSync(path))
        return null;
    const raw = readFileSync(path, "utf8");
    if (raw.trim() === "")
        return null;
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || typeof parsed.version !== "number")
            return null;
        return parsed;
    }
    catch {
        return null;
    }
}
export function listSessions(baseDir = ".agent/polyrepl-clm") {
    const dir = join(baseDir, "sessions");
    if (!existsSync(dir))
        return [];
    return readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.replace(/\.json$/, ""))
        .sort();
}
export function deleteSessionState(sessionId, baseDir = ".agent/polyrepl-clm") {
    const path = sessionPath(sessionId, baseDir);
    if (!existsSync(path))
        return false;
    unlinkSync(path);
    return true;
}
