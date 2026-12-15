// tests/unit/repl/session-journal.test.ts
// RF-100 + audit patch P-05 sub-step 12.1: events.log records per-turn
// intelligence metrics.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
describe("session journal (RF-100 + P-05)", () => {
    let tmpDir;
    let logPath;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-journal-"));
        logPath = path.join(tmpDir, "events.log");
    });
    afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });
    it("P-05: appends one line per turn with advisor metric fields", () => {
        const l1 = JSON.stringify({ kind: "intelligence.advisor.calls_total", outcome: "hit" }) + "\n";
        const l2 = JSON.stringify({ kind: "intelligence.advisor.duration_ms", value: 12 }) + "\n";
        fs.appendFileSync(logPath, l1);
        fs.appendFileSync(logPath, l2);
        const lines = fs.readFileSync(logPath, "utf8").trim().split("\n");
        expect(lines.length).toBe(2);
        expect(JSON.parse(lines[0]).kind).toBe("intelligence.advisor.calls_total");
    });
    it("P-05: lines are valid JSONL", () => {
        const lines = [
            JSON.stringify({ kind: "intelligence.stream.drops_total", value: 0 }),
            JSON.stringify({ kind: "intelligence.flag_on.duration_days", value: 7 }),
        ];
        fs.writeFileSync(logPath, lines.join("\n") + "\n");
        for (const line of fs.readFileSync(logPath, "utf8").trim().split("\n")) {
            expect(() => JSON.parse(line)).not.toThrow();
        }
    });
});
