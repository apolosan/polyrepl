/**
 * RF-696..RF-698 (S17) — observability for the learning paths.
 *
 * The learner now does things nobody can see: it requests a proactive surface mark, it syncs the
 * portable bundle, and (later) it vetoes candidates. Without events, a failure in any of those paths is
 * silent — which is exactly the failure mode F-13 named. This module writes ONE bounded ASCII JSONL
 * line per action into the SAME journal the turns already use (`.agent/events.log`), so a single
 * `readEvents()` call sees turns and learning actions together.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendLearningEvent, JOURNAL_REL_PATH, journalPathFor, readEvents, } from "../../src/repl/journal.js";
const tempDirs = [];
function tmp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "journal-"));
    tempDirs.push(dir);
    return dir;
}
afterEach(() => {
    while (tempDirs.length)
        fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
});
function lines(root) {
    const file = journalPathFor(root);
    if (!fs.existsSync(file))
        return [];
    return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim().length > 0);
}
describe("learning journal (RF-696..RF-698)", () => {
    // RF-696: one file, one location — the turns and the learner write to the SAME journal.
    it("RF-696: writes into the shared turn journal at .agent/events.log", () => {
        expect(JOURNAL_REL_PATH).toBe(".agent/events.log");
        const root = tmp();
        expect(journalPathFor(root)).toBe(path.join(root, ".agent", "events.log"));
        expect(appendLearningEvent(root, { event: "bundle_sync", outcome: "ok", imported: 2, exported: 3 })).toBe(true);
        const [line] = lines(root);
        const parsed = JSON.parse(line);
        expect(parsed.event).toBe("bundle_sync");
        expect(parsed.outcome).toBe("ok");
        expect(parsed.imported).toBe(2);
        expect(parsed.exported).toBe(3);
        expect(typeof parsed.ts).toBe("string");
        expect(/^[\x20-\x7e]+$/.test(line)).toBe(true);
        expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(300);
    });
    // RF-697: append-only and readable together with turn events; a hostile signature is not recorded.
    it("RF-697: appends without clobbering turns and refuses an untrusted signature", () => {
        const root = tmp();
        const file = journalPathFor(root);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify({ event: "turn", ts: "T0", status: "ok" })}\n`);
        expect(appendLearningEvent(root, { event: "proactive_surfaced", outcome: "requested", sig: "df|read" })).toBe(true);
        expect(appendLearningEvent(root, { event: "proactive_surfaced", outcome: "requested", sig: "--exec" })).toBe(false);
        const all = lines(root);
        expect(all).toHaveLength(2);
        expect(JSON.parse(all[0]).event).toBe("turn");
        expect(JSON.parse(all[1]).sig).toBe("df|read");
        const events = readEvents(file);
        expect(events.map((e) => e.event)).toEqual(["turn", "proactive_surfaced"]);
    });
    // RF-698: observability must never break the turn it observes.
    it("RF-698: never throws, even when the journal cannot be written", () => {
        const root = tmp();
        const file = journalPathFor(root);
        // A DIRECTORY where the journal file should be is the classic unwritable case: `appendFileSync`
        // raises EISDIR, and the helper must swallow it (this is the "never breaks the action" promise).
        fs.mkdirSync(file, { recursive: true });
        expect(appendLearningEvent(root, { event: "veto", outcome: "suppressed" })).toBe(false);
        // and an empty/garbage event name is refused rather than written
        expect(appendLearningEvent(root, { event: "", outcome: "x" })).toBe(false);
    });
});
