// RF-614..RF-617: [LEARNING] envelope section — brief but elucidative unsupervised-learning status.
// The section is the agent's standing window into the learner: how many samples were seen, whether
// the non-negotiable 20-sample gate is open, how many behaviors were found, which generalized
// behaviors already exist (the reuse surface) and what the learner proposes right now.
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ENVELOPE_CANONICAL_LABELS, buildEnvelopeSections } from "../../src/repl/envelope";
import { LEARNING_STATUS_REL, formatLearningBody, readLearningStatus, learningBodyFromCard, } from "../../src/repl/learning-status";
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
    // EnvelopeInput.env is the structured [ENV] payload (buildEnvelope keys off it), not the
    // rendered line — the previous string fixture tripped the "lua" in env check.
    env: {
        lang: "python",
        py: "3.14.0b4",
        ipykernel: "7.3.0",
        jc: "8.9.1",
        zmq: "27.2.0",
        rep: "python",
        polyrepl: "0.15.1",
    },
    stateKeys: ["a"],
    agentVersion: 1,
    input: "print(1)",
    output: "1\n",
    dump: { label: "DUMP", body: "ok" },
};
function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "learn-section-"));
}
describe("[LEARNING] section", () => {
    // RF-614: the body answers, in one screen, the four questions the agent actually has:
    // is detection on, was anything found, which behaviors exist, what is being proposed.
    it("RF-614 renders the proposal and never the removed skill-card rows (RF-2016)", () => {
        const body = formatLearningBody(CARD);
        expect(body).not.toContain("turns=");
        expect(body).not.toContain("detection=");
        expect(body).not.toContain("clusters=");
        expect(body).not.toContain("candidates=");
        expect(body).not.toContain("skills=");
        expect(body).not.toContain("csv_groupby_write_e327e312");
        expect(body).toContain("df read->aggregate");
        expect(body).not.toContain("last=");
        expect(body.length).toBeLessThanOrEqual(320);
    });
    // RF-614 (boundary): below the gate the section stays elucidative — it states the deficit
    // instead of going blank, which is what makes the learner visible from the first turn.
    it("RF-614 below the gate omits the stale head row and every empty subsection", () => {
        const body = formatLearningBody({
            ...CARD,
            turns: 7,
            detection: "waiting",
            clusters: 0,
            candidates: 0,
            skills: { total: 0, healthy: 0, reused: 0, created: 0 },
            last: { status: "samples_insufficient", k: 0, ms: 40 },
            top: [],
            proactive: [],
        });
        expect(body).not.toContain("turns=");
        expect(body).not.toContain("detection=");
        // the stale card status lived in the removed head row; the real deficit is reported by the
        // v3 floor line (`amostras minimas: 7/20`), covered in learning-card-v4.test.ts
        expect(body).not.toContain("samples_insufficient");
        expect(body).not.toContain("top:");
        expect(body).not.toContain("proactive:");
        expect(body).not.toContain("undefined");
    });
    // RF-614 (security/robustness): data, never free text — ASCII only (JSONL U+2028/U+2029
    // pitfall), no absolute paths, no script source echoed back, truncation keeps the head.
    it("RF-614 body is ASCII, path-free and truncation-safe", () => {
        const body = formatLearningBody(CARD);
        expect(/^[\x20-\x7e\n]*$/.test(body)).toBe(true);
        expect(body).not.toContain("/home/");
        expect(body).not.toContain("print(");
        const many = Array.from({ length: 40 }, (_, i) => ({
            slug: `very_long_behavior_name_${i}_${"x".repeat(20)}`,
            params: ["a", "b"],
            support_runs: 40 - i,
            promoted: 1,
        }));
        const big = formatLearningBody({ ...CARD, top: many });
        expect(big.length).toBeLessThanOrEqual(320);
        expect(big).not.toContain("turns=");
        expect(big).not.toContain("skills=");
    });
    // RF-615: reading never throws and never fabricates — absent, corrupt or foreign shapes all
    // degrade to "no section" (an envelope section that lies is worse than none).
    it("RF-615 readLearningStatus tolerates absent, corrupt and partial cards", () => {
        expect(LEARNING_STATUS_REL).toBe(path.join(".agent", "learning", "status.json"));
        const root = tmpDir();
        expect(readLearningStatus(root)).toBeUndefined();
        const abs = path.join(root, LEARNING_STATUS_REL);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, "{ truncated");
        expect(readLearningStatus(root)).toBeUndefined();
        fs.writeFileSync(abs, JSON.stringify({ ts: "x" }));
        const partial = readLearningStatus(root);
        expect(partial).toBeDefined();
        expect(learningBodyFromCard(partial)).not.toContain("turns=");
        fs.writeFileSync(abs, JSON.stringify({ ...CARD, future_field: { nested: true } }));
        expect(readLearningStatus(root)).toMatchObject({ turns: 72 });
    });
    // RF-616: additive by construction — without a card the RF-06 canonical order is untouched
    // (regression sentinel for the six-section contract); with a card it lands before STATE,
    // early enough to be read before the model plans the turn.
    it("RF-616 is silent without a card and ordered before STATE with one", () => {
        const without = buildEnvelopeSections({ ...base }).map((s) => s.label);
        expect(without).toEqual(["ENV", "STATE", "INPUT", "OUTPUT", "END"]);
        const withCard = buildEnvelopeSections({ ...base, learning: formatLearningBody(CARD) }).map((s) => s.label);
        // No optional section in this fixture, so the card-backed section sits directly after [ENV].
        expect(withCard).toEqual(["ENV", "LEARNING", "STATE", "INPUT", "OUTPUT", "END"]);
        const withAll = buildEnvelopeSections({
            ...base,
            helpers: "catalog",
            learning: formatLearningBody(CARD),
        }).map((s) => s.label);
        expect(withAll.indexOf("LEARNING")).toBe(withAll.indexOf("HELPERS") + 1);
        expect(withAll.indexOf("LEARNING")).toBeLessThan(withAll.indexOf("STATE"));
    });
    // RF-617: i18n parity — the label is localized exactly like [CONTEXT]/[CONTEXTO]; both catalogs
    // carry the key and the canonical list registers it for the reverse parser map.
    it("RF-617 label is localized in both catalogs and registered as canonical", () => {
        const read = (loc) => fs.readFileSync(path.join(__dirname, "..", "..", "src", "i18n", "catalogs", `${loc}.ts`), "utf8");
        const en = read("en-us");
        const pt = read("pt-br");
        const grab = (src) => /"env\.section\.LEARNING":\s*"([^"]+)"/.exec(src)?.[1];
        expect(grab(en)).toBe("LEARNING");
        expect(grab(pt)).toBe("APRENDIZADO");
        expect(pt).not.toContain('"env.section.LEARNING": "LEARNING"');
        expect(ENVELOPE_CANONICAL_LABELS).toContain("LEARNING");
        // RF-616: [LEARNING] sits between [HELPERS] and [STATE] in the canonical order.
        // RF-CONF-06: [SITUATION] sits between [HELPERS] and [LEARNING] in the canonical list.
        expect(ENVELOPE_CANONICAL_LABELS.indexOf("LEARNING")).toBe(ENVELOPE_CANONICAL_LABELS.indexOf("SITUATION") + 1);
    });
    // ----- P-14 (RF-740..743, RNF-740..742): surface aborted runs in [LEARNING] -----
    // The learner pipeline can fail (timeout, exception, OOM) and persists runs.status='aborted'
    // into SQLite, but the [LEARNING] section never reflected that — silent no-op (F-16).
    // These tests pin the contract that, when the Python side reports recent aborted runs,
    // the section MUST render a degraded-mode line so the agent knows the pipeline is sick.
    // RF-740: when aborted_runs_24h > 0, the body carries a degraded-mode line with the count.
    it("RF-740 aborted_runs_24h > 0 surfaces a degraded-mode line with the count", () => {
        const body = formatLearningBody({ ...CARD, aborted_runs_24h: 1 });
        expect(body).toMatch(/aborted=1/);
        expect(body).not.toContain("last="); // head row removed (RF-2016)
    });
    // RF-740 (variant): a higher count is reflected, the noun is plural-aware.
    it("RF-740 aborted_runs_24h=3 still surfaces a single line with the numeric count", () => {
        const body = formatLearningBody({ ...CARD, aborted_runs_24h: 3 });
        expect(body).toMatch(/\baborted=3\b/);
    });
    // RF-740 (boundary): zero aborted runs ⇒ the degraded line is OMITTED (no false alarms).
    it("RF-740 aborted_runs_24h=0 omits the degraded line", () => {
        const body = formatLearningBody({ ...CARD, aborted_runs_24h: 0 });
        expect(body).not.toContain("aborted=");
    });
    // RF-740 (boundary): field absent (card from an older run) ⇒ no degraded line, no "undefined".
    it("RF-740 absent aborted_runs_24h omits the degraded line and never prints undefined", () => {
        const body = formatLearningBody({ turns: 12, min_samples: 20 });
        expect(body).not.toContain("aborted=");
        expect(body).not.toContain("undefined");
    });
    // RF-741: the degraded line lives on its own row (not glued onto the head summary) so the
    // agent sees it without reading the dense first line.
    it("RF-741 degraded line lives on its own row and leads the card", () => {
        const body = formatLearningBody({ ...CARD, aborted_runs_24h: 2 });
        const lines = body.split("\n");
        const headIdx = lines.findIndex((l) => l.startsWith("turns="));
        const abortIdx = lines.findIndex((l) => l.startsWith("aborted="));
        expect(headIdx).toBe(-1); // the head row no longer exists (RF-2016)
        expect(abortIdx).toBe(0); // the degraded row is now first
    });
    // RF-742 + RNF-742 (security): the degraded line is ASCII, path-free, never echoes the row
    // payload or any script — same envelope-bound contract as RF-614's body.
    it("RF-742 degraded line is ASCII-only, path-free, and never echoes script", () => {
        const body = formatLearningBody({ ...CARD, aborted_runs_24h: 1 });
        expect(/^[\x20-\x7e\n]*$/.test(body)).toBe(true);
        expect(body).not.toContain("/home/");
        expect(body).not.toContain("print(");
        expect(body).not.toContain("Traceback");
    });
    // RNF-742 (truncation): even with many aborted runs and a full top[], the head summary and
    // the degraded line both survive clip() — that is the part the agent must always see.
    it("RNF-742 truncation preserves the degraded line", () => {
        const many = Array.from({ length: 40 }, (_, i) => ({
            slug: `behavior_${i}_${"x".repeat(20)}`,
            params: ["a", "b"],
            support_runs: 40 - i,
            promoted: 1,
        }));
        const body = formatLearningBody({ ...CARD, top: many, aborted_runs_24h: 1 });
        expect(body.length).toBeLessThanOrEqual(320);
        expect(body).not.toContain("turns=");
        expect(body).toMatch(/\baborted=1\b/);
    });
});
