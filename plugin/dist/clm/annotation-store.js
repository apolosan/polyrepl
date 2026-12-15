export const ANNOTATION_TYPES = ["pin", "continuity", "archive"];
// Module-level in-memory store. Per-session list of annotations.
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
const byId = new Map();
export function _resetAnnotationsForTests() {
    byId.clear();
}
function isValidType(t) {
    return typeof t === "string" && ANNOTATION_TYPES.includes(t);
}
export function addAnnotation(a) {
    if (!isValidType(a.type)) {
        throw new Error(`invalid annotation type: ${String(a.type)} (must be pin|continuity|archive)`);
    }
    byId.set(a.id, { ...a, createdAt: a.createdAt ?? Date.now() });
    return byId.get(a.id);
}
export function getAnnotation(id) {
    return byId.get(id);
}
export function listAnnotations(sessionId, opts = {}) {
    const all = Array.from(byId.values()).filter((a) => a.sessionId === sessionId);
    const active = all.filter((a) => !a.resolved && !a.archived);
    if (opts.includeResolved && opts.includeArchived)
        return all;
    if (opts.includeResolved)
        return all.filter((a) => !a.archived);
    if (opts.includeArchived)
        return all.filter((a) => !a.resolved);
    return active;
}
export function listAnnotationsByBlock(sessionId, blockId) {
    return Array.from(byId.values()).filter((a) => a.sessionId === sessionId && a.blockId === blockId && !a.resolved);
}
export function listAnnotationsByType(sessionId, type) {
    return Array.from(byId.values()).filter((a) => a.sessionId === sessionId && a.type === type && !a.resolved);
}
export function resolveAnnotation(id) {
    const a = byId.get(id);
    if (!a)
        return false;
    a.resolved = true;
    a.resolvedAt = Date.now();
    return true;
}
// ----------------------------------------------------------------------------
// RF-CLM-033 (extended): file persistence + archive + clear
// ----------------------------------------------------------------------------
export function archiveAnnotation(id) {
    const a = byId.get(id);
    if (!a)
        return false;
    a.archived = true;
    a.archivedAt = Date.now();
    return true;
}
export function clearAnnotations(sessionId) {
    let count = 0;
    for (const [id, a] of byId) {
        if (a.sessionId === sessionId) {
            byId.delete(id);
            count++;
        }
    }
    return count;
}
function annotationPath(sessionId, baseDir) {
    // Use the same directory convention as the rest of CLM: .agent/polyrepl-clm/annotations/<id>.json
    return join(baseDir, "annotations", `${sessionId}.json`);
}
export function persistAnnotations(sessionId, baseDir = ".agent/polyrepl-clm") {
    const path = annotationPath(sessionId, baseDir);
    const list = Array.from(byId.values()).filter((a) => a.sessionId === sessionId);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(list, null, 2), "utf8");
    return path;
}
export function loadAnnotations(sessionId, baseDir = ".agent/polyrepl-clm") {
    const path = annotationPath(sessionId, baseDir);
    if (!existsSync(path))
        return [];
    const raw = readFileSync(path, "utf8");
    if (raw.trim() === "")
        return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed))
            return [];
        // Re-import into the in-memory store
        for (const a of parsed) {
            if (a && typeof a.id === "string")
                byId.set(a.id, a);
        }
        return parsed;
    }
    catch {
        return [];
    }
}
