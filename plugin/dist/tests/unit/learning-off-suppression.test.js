// RF-2014 / RNF-2010 (2026-09-26, explicit user instruction): learning-owned envelope sections exist
// ONLY while the learner flag is ON. User requirement, verbatim: "em modo '/polyrepl learning off', as
// seções [SITUATION] e [RECOMMENDED_ACTIONS] não devem aparecer ... se houver outras seções que
// dependem EXCLUSIVAMENTE/SOMENTE do unsupervised learning, essas também não devem ser
// exibidas/capturadas/processadas se o unsupervised learning estiver desligado".
//
// Learning-owned sections: [SITUATION] (RF-2003), [RECOMMENDED_ACTIONS] (RF-2008) and [LEARNING]
// (RF-614..RF-617) — including its "off - /polyrepl learning on" hint (RF-635), which the pre-fix
// wiring (learningActive && !learningCard ? undefined : learningBodyFor(...)) still rendered while off.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildEnvelopeSections } from "../../src/repl/envelope.js";
import { LEARNING_OFF_BODY, LEARNING_STATUS_REL, learningBodyFor, learningSectionsFor, readLearningState, } from "../../src/repl/learning-status.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { appendTelemetryIfLearning, buildTelemetryRecord, telemetryPath, triggerConsolidationIfLearning, } from "../../src/repl/learning-telemetry.js";
import { resetProactiveRequestsForTests, takeProactiveProposal, } from "../../src/repl/learning-proactive.js";
const CARD = {
    v: 1,
    ts: "2026-09-01T12:00:00Z",
    turns: 72,
    min_samples: 20,
    detection: "open",
    clusters: 2,
    candidates: 1,
    skills: { total: 3, healthy: 2, reused: 2, created: 1 },
    last: { status: "ok", k: 2, ms: 1200 },
    top: [{ slug: "csv_groupby_write_e327e312", params: ["rows", "out"], support_runs: 3, promoted: 1 }],
    proactive: [{ sig: "df|read", label: "df read->aggregate" }],
};
const base = {
    env: { lang: "python", py: "3.14.0b4", ipykernel: "7.3.0", jc: "8.9.1", zmq: "27.2.0", rep: "python", polyrepl: "0.15.1" },
    stateKeys: ["a"],
    agentVersion: 1,
    input: "print(1)",
    output: "1\n",
    dump: { label: "DUMP", body: "ok" },
};
const SITUATION_BODY = "SITUATION_BODY_SENTINEL";
const RECS_BODY = "RECOMMENDED_ACTIONS_BODY_SENTINEL";
const LEARNED = ["LEARNING", "SITUATION", "RECOMMENDED_ACTIONS"];
const roots = [];
function tmpRoot(active, withCard = true) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "learn-off-"));
    roots.push(root);
    rememberLearningActive(active, root);
    if (withCard) {
        const abs = path.join(root, LEARNING_STATUS_REL);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, JSON.stringify(CARD));
    }
    return root;
}
afterEach(() => {
    while (roots.length > 0)
        fs.rmSync(roots.pop(), { recursive: true, force: true });
    resetProactiveRequestsForTests();
});
function sectionsOf(decision) {
    return buildEnvelopeSections({ ...base, ...decision });
}
const bodiesOf = (secs) => secs.map((s) => String(s.body ?? s.content ?? "")).join("\n");
describe("RF-2014 learner OFF suppresses every learning-owned section", () => {
    // RF-2014: the flag is the single source of visibility — a card sitting on disk (stale artifact from
    // an earlier ON period) must NOT be read, surfaced or processed while the learner is off.
    it("RF-2014 OFF reads no card and emits no learning section, labels or bodies", () => {
        const root = tmpRoot(false, true);
        const state = readLearningState(root);
        expect(state.active).toBe(false);
        expect(state.card).toBeUndefined();
        const decision = learningSectionsFor({
            active: state.active,
            card: state.card,
            situationBody: SITUATION_BODY,
            recommendedActionsBody: RECS_BODY,
            projectRoot: root,
        });
        expect(Object.values(decision).every((v) => v === undefined)).toBe(true);
        expect(decision).not.toHaveProperty("learning");
        const secs = sectionsOf(decision);
        expect(secs.map((s) => s.label)).toEqual(["ENV", "STATE", "INPUT", "OUTPUT", "END"]);
        for (const label of LEARNED)
            expect(secs.map((s) => s.label)).not.toContain(label);
        expect(bodiesOf(secs)).not.toContain(SITUATION_BODY);
        expect(bodiesOf(secs)).not.toContain(RECS_BODY);
        expect(bodiesOf(secs)).not.toContain(LEARNING_OFF_BODY);
    });
    // RF-2014 (sensitivity): the same inputs with the flag ON DO surface all three sections in the
    // canonical order — proof that the OFF assertions above are falsifiable, not vacuous.
    it("RF-2014 ON surfaces LEARNING, SITUATION and RECOMMENDED_ACTIONS in canonical order", () => {
        const root = tmpRoot(true, true);
        const state = readLearningState(root);
        expect(state.active).toBe(true);
        expect(state.card).toBeDefined();
        const decision = learningSectionsFor({
            active: state.active,
            card: state.card,
            situationBody: SITUATION_BODY,
            recommendedActionsBody: RECS_BODY,
            projectRoot: root,
        });
        expect(decision.learning).not.toContain("turns=");
        expect(decision.learning).not.toBe(LEARNING_OFF_BODY);
        expect(decision.situation).toBe(SITUATION_BODY);
        expect(decision.recommendedActions).toBe(RECS_BODY);
        const labels = sectionsOf(decision).map((s) => s.label);
        for (const label of LEARNED)
            expect(labels).toContain(label);
        expect(labels.indexOf("SITUATION")).toBeLessThan(labels.indexOf("STATE"));
        expect(labels.indexOf("LEARNING")).toBeLessThan(labels.indexOf("STATE"));
        expect(labels.indexOf("INPUT")).toBeLessThan(labels.indexOf("RECOMMENDED_ACTIONS"));
        expect(labels.indexOf("RECOMMENDED_ACTIONS")).toBeLessThan(labels.indexOf("OUTPUT"));
    });
    // RF-616 must survive the change: ON without a consolidated card hides ONLY [LEARNING]; the v3
    // sections are independent of the card (they follow the flag and the sample floor).
    it("RF-616 ON without a card hides only LEARNING, never the v3 sections", () => {
        const root = tmpRoot(true, false);
        const decision = learningSectionsFor({
            active: true,
            card: readLearningState(root).card,
            situationBody: SITUATION_BODY,
            recommendedActionsBody: RECS_BODY,
            projectRoot: root,
        });
        expect(decision.learning).toBeUndefined();
        expect(decision.situation).toBe(SITUATION_BODY);
        expect(decision.recommendedActions).toBe(RECS_BODY);
        const labels = sectionsOf(decision).map((s) => s.label);
        expect(labels).toContain("SITUATION");
        expect(labels).toContain("RECOMMENDED_ACTIONS");
        expect(labels).not.toContain("LEARNING");
    });
    // RF-2014 regression sentinel: the hint is still produced by the helper (it is the payload of the
    // `/polyrepl learning` status surface), so the ONLY thing that can keep it out of the envelope is the
    // OFF gate. Feeding it through the pre-fix wiring proves the detection power of the assertions above.
    it("RF-2014 regression sentinel: the pre-fix wiring leaks the OFF hint and is detectable", () => {
        expect(learningBodyFor(false, CARD)).toBe(LEARNING_OFF_BODY);
        const leaked = sectionsOf({ learning: learningBodyFor(false, CARD) });
        expect(leaked.map((s) => s.label)).toContain("LEARNING");
        expect(bodiesOf(leaked)).toContain("off - /polyrepl learning on");
        const root = tmpRoot(false, true);
        const gated = learningSectionsFor({ active: false, card: CARD, projectRoot: root });
        expect(gated.learning).toBeUndefined();
        expect(sectionsOf(gated).map((s) => s.label)).not.toContain("LEARNING");
    });
    // RNF-2010: pure decision — same inputs give the same decision and the caller's card is untouched
    // (no capture, no mutation, no hidden state between turns).
    it("RNF-2010 decision is pure: idempotent and mutation-free", () => {
        const card = { ...CARD, skills: { ...CARD.skills }, top: [...CARD.top] };
        const before = JSON.stringify(card);
        const opts = { active: true, card, situationBody: SITUATION_BODY, recommendedActionsBody: RECS_BODY, projectRoot: "/nonexistent" };
        const first = learningSectionsFor(opts);
        const second = learningSectionsFor(opts);
        expect(second).toEqual(first);
        expect(JSON.stringify(card)).toBe(before);
        expect(learningSectionsFor({ active: false, card })).toEqual({});
    });
    // RF-2014 boundary + RNF-2007 analogue: an empty body never becomes a section, even while ON.
    it("RF-2014 empty or missing bodies never emit SITUATION or RECOMMENDED_ACTIONS while ON", () => {
        const root = tmpRoot(true, true);
        const state = readLearningState(root);
        for (const bodies of [{}, { situationBody: "", recommendedActionsBody: "" }]) {
            const decision = learningSectionsFor({ active: true, card: state.card, projectRoot: root, ...bodies });
            expect(decision.situation).toBeUndefined();
            expect(decision.recommendedActions).toBeUndefined();
            expect(decision.learning).not.toContain("turns=");
            expect(decision.learning).not.toBe(LEARNING_OFF_BODY);
        }
    });
});
describe("RF-2014 learner OFF runs no learning processing", () => {
    // RF-2014: telemetry, detached consolidation and proactive consumption are all inert while off —
    // asserted on the observable side (no file created, no return value, no consumption).
    it("RF-2014 OFF appends no telemetry and triggers no consolidation", () => {
        const root = tmpRoot(false, true);
        expect(fs.existsSync(telemetryPath(root))).toBe(false);
        const record = buildTelemetryRecord({
            script: "print(1)",
            session: "s-1",
            sessionSource: "host",
            turnIndex: 1,
            status: "ok",
            durationMs: 1,
            outputBytes: 1,
            envelopeBytes: 1,
            indexRendered: false,
        });
        expect(appendTelemetryIfLearning(root, record)).toBe(false);
        expect(triggerConsolidationIfLearning({ projectRoot: root, extensionRoot: root })).toBe(false);
        expect(fs.existsSync(telemetryPath(root))).toBe(false);
        expect(takeProactiveProposal(CARD, { active: false })).toBeUndefined();
        expect(takeProactiveProposal(CARD, { active: false })).toBeUndefined();
    });
    // RF-2014 (sensitivity): with the flag ON the same calls DO produce observable effects, and the
    // proposal is consumed exactly once (the once-only contract of RF-680..RF-684 is untouched).
    it("RF-2014 ON appends telemetry and consumes the proposal exactly once", () => {
        const root = tmpRoot(true, true);
        const record = buildTelemetryRecord({
            script: "print(1)",
            session: "s-1",
            sessionSource: "host",
            turnIndex: 1,
            status: "ok",
            durationMs: 1,
            outputBytes: 1,
            envelopeBytes: 1,
            indexRendered: false,
        });
        expect(appendTelemetryIfLearning(root, record)).toBe(true);
        expect(fs.readFileSync(telemetryPath(root), "utf8").trim().split("\n")).toHaveLength(1);
        const first = takeProactiveProposal(CARD, { active: true });
        expect(first?.sig).toBe("df|read");
        expect(takeProactiveProposal(CARD, { active: true })).toBeUndefined();
    });
});
describe("RNF-2010 single decision point in the tool wiring", () => {
    // RNF-2010: the leak came from the wiring deciding visibility on its own. The envelope fields must
    // come from exactly one decision function, and the flag must be read through one accessor.
    it("RNF-2010 pyrepl.ts routes every learning section through learningSectionsFor", () => {
        // Delegation: the backend hands the narrative phase to the shared pipeline.
        const src = fs.readFileSync(path.join(process.cwd(), "src/tools/pyrepl.ts"), "utf8");
        expect(src).toContain("runLearnerPipeline(");
        expect(src).not.toMatch(/learningBodyFor\s*\(/);
        expect(src).not.toMatch(/readLearningStatus\s*\(/);
        expect(src).toMatch(/learning:\s*learningSections\./);
        expect(src).toMatch(/situation:\s*learningSections\./);
        expect(src).toMatch(/recommendedActions:\s*learningSections\./);
        // The single decision point lives in the shared pipeline.
        const pipeline = fs.readFileSync(path.join(process.cwd(), "src/repl/learner-pipeline.ts"), "utf8");
        expect(pipeline.match(/learningSectionsFor\s*\(/g) ?? []).toHaveLength(1);
        expect(pipeline).toContain("readLearningState(");
    });
});
