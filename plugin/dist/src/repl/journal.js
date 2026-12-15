// RF-05: log episódico append-only (.agent/events.log) — uma linha JSON por turno.
import * as fs from "node:fs";
import * as path from "node:path";
export function appendEvent(logPath, entry) {
    const line = JSON.stringify({ ...entry, ts: new Date().toISOString() });
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, line + "\n", { encoding: "utf8" });
}
export function readEvents(logPath) {
    if (!fs.existsSync(logPath))
        return [];
    return fs
        .readFileSync(logPath, "utf8")
        .split("\n")
        .filter((l) => l.trim().length > 0)
        .map((l) => JSON.parse(l));
}
// ---------------------------------------------------------------------------------------------
// S17 (RF-696..RF-698): the LEARNING events.
//
// The learner acts in three places nobody can see — it asks for a proactive surface mark, it syncs the
// portable bundle, and it will veto candidates — so a failure there is silent (audit finding F-13).
// These events go into the SAME journal the turns use, so one `readEvents()` call sees everything.
// ---------------------------------------------------------------------------------------------
/** Shared journal location, relative to the project root. */
export const JOURNAL_REL_PATH = ".agent/events.log";
/** Hard per-line budget: an event is a signal, never a payload. */
const LEARNING_EVENT_MAX_BYTES = 300;
const LEARNING_EVENTS = ["proactive_surfaced", "bundle_sync", "veto", "libs_probe", "libs_ensure"];
/** Same charset the proactive gate uses: a signature never travels unvalidated. */
const SIGNATURE_RE = /^[a-z0-9_][a-z0-9_|.:+-]{0,63}$/;
export function journalPathFor(projectRoot) {
    return path.join(projectRoot, JOURNAL_REL_PATH);
}
function ascii(value, limit) {
    return String(value ?? "").replace(/[^\x20-\x7e]/g, "").slice(0, limit);
}
/**
 * Append ONE learning event. Returns false (never throws) when the record is invalid or the journal is
 * unwritable: observability must not break the action it observes.
 */
export function appendLearningEvent(projectRoot, record) {
    try {
        if (!LEARNING_EVENTS.includes(String(record?.event)))
            return false;
        if (record.sig !== undefined && !SIGNATURE_RE.test(String(record.sig)))
            return false;
        const entry = {
            event: record.event,
            ts: new Date().toISOString(),
        };
        if (record.outcome !== undefined)
            entry.outcome = ascii(record.outcome, 32);
        if (record.sig !== undefined)
            entry.sig = ascii(record.sig, 64);
        if (record.source !== undefined)
            entry.source = record.source === "py" ? "py" : "ts";
        for (const key of ["imported", "exported", "skipped", "rejected"]) {
            const value = record[key];
            if (typeof value === "number" && Number.isFinite(value))
                entry[key] = Math.trunc(value);
        }
        let line = JSON.stringify(entry);
        while (Buffer.byteLength(line, "utf8") > LEARNING_EVENT_MAX_BYTES && Object.keys(entry).length > 3) {
            delete entry[Object.keys(entry).filter((k) => !["event", "ts", "outcome"].includes(k)).pop()];
            line = JSON.stringify(entry);
        }
        if (Buffer.byteLength(line, "utf8") > LEARNING_EVENT_MAX_BYTES)
            return false;
        const target = journalPathFor(projectRoot);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.appendFileSync(target, `${line}\n`, { encoding: "utf8" });
        return true;
    }
    catch {
        return false;
    }
}
