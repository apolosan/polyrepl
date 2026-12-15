/**
 * RF-580/581/582 (automatic per-turn telemetry) + RNF-522 (no secrets, no raw text).
 * These are the rules the polyrepl tool calls on EVERY turn, independent of what the model did.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TELEMETRY_ROTATE_BYTES, appendTelemetry, buildTelemetryRecord, codeHash, telemetryPath, } from "../../src/repl/learning-telemetry.js";
describe("buildTelemetryRecord (RF-580, RNF-522)", () => {
    it("RF-580: carries the capability fingerprint, sizes and status — and no script text", () => {
        const script = "import subprocess\nhelpers.fs.read_file('a.txt')\nsubprocess.run(['ls'])\n";
        const rec = buildTelemetryRecord({
            script, session: "s1", turnIndex: 3, status: "ok", durationMs: 42, outputBytes: 10,
            envelopeBytes: 1234, indexRendered: true,
        });
        expect(rec.session).toBe("s1");
        expect(rec.turn_index).toBe(3);
        expect(rec.status).toBe("ok");
        expect(rec.script_bytes).toBe(Buffer.byteLength(script));
        expect(rec.caps?.packs).toContain("fs");
        expect(rec.caps?.libs).toContain("subprocess");
        expect(rec.caps?.verbs).toContain("run");
        expect(rec.classes).toContain("shell");
        expect(rec.index_rendered).toBe(true);
        const raw = JSON.stringify(rec);
        expect(raw).not.toContain("read_file('a.txt')");
        expect(raw).not.toContain("subprocess.run");
        expect(raw).not.toMatch(/[A-Za-z0-9_\-]{40,}/);
    });
    it("RF-582: the code hash is stable for identical scripts and distinct otherwise", () => {
        expect(codeHash("print(1)")).toBe(codeHash("print(1)"));
        expect(codeHash("print(1)")).not.toBe(codeHash("print(2)"));
        expect(codeHash("print(1)")).toMatch(/^[0-9a-f]{16}$/);
    });
});
describe("appendTelemetry (RF-581)", () => {
    let root;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-tel-"));
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-581: creates .agent/learning/telemetry.jsonl and appends one JSON object per call", () => {
        for (let i = 0; i < 3; i++) {
            appendTelemetry(root, buildTelemetryRecord({
                script: `print(${i})`, session: "s", turnIndex: i, status: "ok", durationMs: 1,
                outputBytes: 1, envelopeBytes: 10, indexRendered: false,
            }));
        }
        const p = telemetryPath(root);
        expect(fs.existsSync(p)).toBe(true);
        const lines = fs.readFileSync(p, "utf8").trim().split("\n");
        expect(lines).toHaveLength(3);
        expect(JSON.parse(lines[2]).turn_index).toBe(2);
    });
    it("RF-581: rotates the active file when it exceeds the configured size", () => {
        const big = "x".repeat(2048);
        for (let i = 0; i < 40; i++) {
            appendTelemetry(root, buildTelemetryRecord({
                script: `print(${i})${big}`, session: "s", turnIndex: i, status: "ok", durationMs: 1,
                outputBytes: 1, envelopeBytes: 10, indexRendered: false,
            }), { rotateBytes: 4096 });
        }
        const p = telemetryPath(root);
        expect(fs.existsSync(p)).toBe(true);
        expect(fs.existsSync(`${p}.1`)).toBe(true);
        expect(fs.statSync(p).size).toBeLessThanOrEqual(TELEMETRY_ROTATE_BYTES * 2);
    });
    it("RF-581: never throws when the project dir is not writable (degrades to a no-op)", () => {
        expect(() => appendTelemetry(root, { ts: "t" }, { rotateBytes: 1 })).not.toThrow();
    });
});
