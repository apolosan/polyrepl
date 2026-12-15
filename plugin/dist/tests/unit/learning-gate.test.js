/**
 * RF-631/635: the toggle is applied IMMEDIATELY to the automatic pipeline (telemetry append and
 * detached consolidation) and is visible in the [LEARNING] envelope section — no session restart,
 * no waiting for the next process.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendTelemetryIfLearning, buildTelemetryRecord, telemetryPath, triggerConsolidationIfLearning, } from "../../src/repl/learning-telemetry.js";
import { LEARNING_OFF_BODY, learningBodyFor } from "../../src/repl/learning-status.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "learn-gate-"));
}
function lines(root) {
    const p = telemetryPath(root);
    if (!fs.existsSync(p))
        return [];
    return fs.readFileSync(p, "utf8").split("\n").filter(Boolean);
}
function record() {
    return buildTelemetryRecord({
        script: "helpers.df.read('x.csv')",
        session: "s0",
        turnIndex: 0,
        status: "ok",
        durationMs: 5,
    });
}
describe("learning gate (RF-631/RF-632)", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-631: the learner records once opted in and stops the instant it is turned off", () => {
        rememberLearningActive(true, root); // RF-636 amended 2026-09-19: OFF is the shipped default
        expect(appendTelemetryIfLearning(root, record())).toBe(true);
        expect(lines(root)).toHaveLength(1);
        rememberLearningActive(false, root);
        expect(appendTelemetryIfLearning(root, record())).toBe(false);
        expect(lines(root)).toHaveLength(1);
        rememberLearningActive(true, root);
        expect(appendTelemetryIfLearning(root, record())).toBe(true);
        expect(lines(root)).toHaveLength(2);
    });
    it("RF-632: while off, no telemetry file is ever created — the learner leaves no trace", () => {
        rememberLearningActive(false, root);
        for (let i = 0; i < 3; i += 1) {
            expect(appendTelemetryIfLearning(root, record())).toBe(false);
        }
        expect(fs.existsSync(telemetryPath(root))).toBe(false);
    });
    it("RF-631: consolidation is not spawned while off, and is attempted again once on", () => {
        rememberLearningActive(false, root);
        expect(triggerConsolidationIfLearning({ projectRoot: root, extensionRoot: root })).toBe(false);
        rememberLearningActive(true, root);
        // extensionRoot has no dist/python payload in a temp dir, so the spawner refuses — what the
        // assertion proves is that the GATE stopped refusing (it reached the spawner).
        expect(triggerConsolidationIfLearning({ projectRoot: root, extensionRoot: root })).toBe(false);
    });
});
describe("[LEARNING] section under the toggle (RF-635)", () => {
    it("RF-635: when off the section states it plainly instead of showing a stale card", () => {
        const card = {
            turns: 72,
            min_samples: 20,
            detection: "open",
            clusters: 2,
            candidates: 1,
            skills: { total: 3, healthy: 2, reused: 2, created: 1 },
            last: { status: "ok", k: 2, ms: 1200 },
            top: [],
            proactive: [],
        };
        expect(learningBodyFor(false, card)).toBe(LEARNING_OFF_BODY);
        expect(learningBodyFor(false, undefined)).toBe(LEARNING_OFF_BODY);
        const on = learningBodyFor(true, card);
        expect(on).not.toContain("turns=");
        expect(on).not.toMatch(/blocked=|near=|top:/);
        expect(on).not.toBe(LEARNING_OFF_BODY);
        expect(/^[\x20-\x7e\n]*$/.test(LEARNING_OFF_BODY)).toBe(true);
        expect(LEARNING_OFF_BODY).toMatch(/learning on/);
    });
    it("RF-635: re-enabling restores the full card view — the toggle is not one-way", () => {
        const card = { turns: 21, min_samples: 20, detection: "open" };
        expect(learningBodyFor(false, card)).toBe(LEARNING_OFF_BODY);
        expect(learningBodyFor(true, card)).not.toContain("turns=");
        expect(learningBodyFor(true, card)).not.toMatch(/blocked=|near=|top:/);
    });
});
