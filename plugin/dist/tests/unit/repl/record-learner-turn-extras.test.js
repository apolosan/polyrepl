// RF-SEAM-17 — Stage 5 of 5_STAGE_PLAN: the shared turn recorder keeps what Lua and Python recorded
// themselves — whether the helper catalog was rendered (telemetry `indexRendered`) and the
// capability fields Python adds to the journal `turn` event. Both are OPTIONAL: a caller that passes
// neither records exactly what it always did.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordLearnerTurn } from "../../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { telemetryPath } from "../../../src/repl/learning-telemetry.js";
import { journalPathFor } from "../../../src/repl/journal.js";
let root = "";
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "record-extras-"));
    rememberLearningActive(true, root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const base = () => ({
    projectRoot: root, language: "python", code: "x = 1", ok: true, durationMs: 5, rawOutput: "out",
    envelope: "## [END]", learningActive: false, learnerPython: {}, dumpOk: true, ctx: {},
});
const lines = (file) => readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
describe("RF-SEAM-17: recordLearnerTurn extras", () => {
    it("RF-SEAM-17: indexRendered=true reaches the telemetry record", async () => {
        await recordLearnerTurn({ ...base(), indexRendered: true });
        expect(lines(telemetryPath(root)).at(-1)).toMatchObject({ index_rendered: true });
    });
    it("RF-SEAM-17: without indexRendered the telemetry record keeps indexRendered=false", async () => {
        await recordLearnerTurn(base());
        expect(lines(telemetryPath(root)).at(-1)).toMatchObject({ index_rendered: false });
    });
    it("RF-SEAM-17: turnEvent fields are merged into the journal `turn` event next to the standard ones", async () => {
        await recordLearnerTurn({ ...base(), turnEvent: { caps: ["fs.read"], indexRendered: true } });
        const turn = lines(journalPathFor(root)).filter((e) => e.event === "turn").at(-1);
        expect(turn).toMatchObject({ event: "turn", status: "ok", caps: ["fs.read"], indexRendered: true, language: "python" });
    });
    it("RF-SEAM-17: turnEvent can never overwrite the standard fields (status, durationMs, event)", async () => {
        await recordLearnerTurn({ ...base(), turnEvent: { status: "forged", event: "other", durationMs: -1 } });
        const turn = lines(journalPathFor(root)).filter((e) => e.event === "turn").at(-1);
        expect(turn).toMatchObject({ event: "turn", status: "ok", durationMs: 5 });
    });
    it("RF-SEAM-17: without turnEvent the journal turn event carries no capability fields", async () => {
        await recordLearnerTurn(base());
        const turn = lines(journalPathFor(root)).filter((e) => e.event === "turn").at(-1);
        expect("caps" in turn).toBe(false);
    });
});
