/**
 * RF-2001..RF-2012 (v3): [SITUATION] and [RECOMMENDED_ACTIONS] envelope surfaces.
 *
 * The Python side publishes `situation.json`, `v3_status.json` and `recommendations.json`; this
 * battery pins the CONTRACT the TypeScript renderer must honour: additive sections (absent instead of
 * empty — RNF-2007), bounded bodies (RNF-2003), score + rank + narrative per line (RF-2008) and the
 * advisory notice closing the list (RF-2009). Cross-project isolation is asserted as well (RNF-2004).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rememberStrictFollow } from "../../src/repl/strict-follow-flag.js";
import { buildLearningV3Lines, buildRecommendedActionsBody, buildSituationBody, RECOMMENDED_BODY_MAX, SITUATION_BODY_MAX, v3SectionLabels, } from "../../src/repl/learning-v3.js";
import { buildEnvelopeSections } from "../../src/repl/envelope.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "learn-v3-"));
}
function writeJson(root, rel, value) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value));
}
const SIT = path.join(".agent", "learning", "situation.json");
const REC = path.join(".agent", "learning", "recommendations.json");
const STA = path.join(".agent", "learning", "v3_status.json");
describe("RF-2003 [SITUATION] body", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-2003: renders the natural-language interpretation and caps it at 2000 chars", () => {
        writeJson(root, SIT, { text: "x".repeat(5000), ts: 1, section: "SITUATION" });
        const body = buildSituationBody(root);
        expect(body).toBeDefined();
        expect(body.length).toBe(SITUATION_BODY_MAX);
    });
    it("RF-2003: an absent or empty capture omits the section instead of rendering blank text", () => {
        expect(buildSituationBody(root)).toBeUndefined();
        writeJson(root, SIT, { text: "   ", section: "SITUATION" });
        expect(buildSituationBody(root)).toBeUndefined();
    });
    it("RNF-2006: a corrupt situation file degrades to no section, never throws", () => {
        const p = path.join(root, SIT);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, "{ not json");
        expect(buildSituationBody(root)).toBeUndefined();
    });
});
describe("RF-2008/RF-2009 [RECOMMENDED_ACTIONS] body", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RNF-2007: absent while below the floor (inactive payload)", () => {
        writeJson(root, REC, { active: false, reason: "below-floor", floor: { current: 3, required: 20 }, lines: [] });
        expect(buildRecommendedActionsBody(root)).toBeUndefined();
    });
    it("RNF-2007: absent when there is no payload at all", () => {
        expect(buildRecommendedActionsBody(root)).toBeUndefined();
    });
    it("RF-2008: renders letter (a/b/c) leading with the score, the ACTION narrative (no per-line truncation), and the advisory notice", () => {
        writeJson(root, REC, {
            active: true,
            floor: { current: 25, required: 20 },
            lines: [
                { rank: 1, score: 9, freq: 3, text: "run the full vitest battery" },
                { rank: 2, score: 7.25, freq: 1, text: "inspect the failing cluster gate" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        // Each item is enumerated with a letter, no per-line trailing metadata
        expect(body).toContain("a) Score: 9.0 | Throughput: 0 B/s -> run the full vitest battery");
        expect(body).toContain("b) Score: 7.3 | Throughput: 0 B/s -> inspect the failing cluster gate");
        // Frequency is never rendered and there is no trailing scores summary line
        expect(body).not.toContain("scores:");
        expect(body).not.toMatch(/\d+(\.\d)?\/\d+/);
        // No 160-char per-item truncation: text appears intact (no mid-word "..." cut)
        expect(body).toContain("Score: 9.0 | Throughput: 0 B/s -> run the full vitest battery");
        expect(body).toContain("Score: 7.3 | Throughput: 0 B/s -> inspect the failing cluster gate");
    });
    it("RF-2009: the body closes with the advisory notice", () => {
        rememberStrictFollow("all", false, root); // fresh installs ship strict-follow ON (2026-11-20); this test covers the advisory notice
        writeJson(root, REC, { active: true, lines: [{ rank: 1, score: 5, freq: 2, text: "do the thing" }] });
        const body = buildRecommendedActionsBody(root);
        const last = body.split("\n").at(-1);
        expect(last.toLowerCase()).toContain("recommendation");
        expect(last.toLowerCase()).toContain("not obligations");
    });
    it("RNF-2003: the rendered body never exceeds the 4000-char budget", () => {
        writeJson(root, REC, {
            active: true,
            lines: Array.from({ length: 40 }, (_, i) => ({ rank: i + 1, score: 10 - i * 0.1, freq: 1, text: "a".repeat(400) })),
        });
        const body = buildRecommendedActionsBody(root);
        expect(body.length).toBeLessThanOrEqual(RECOMMENDED_BODY_MAX);
    });
});
describe("RF-2001/RF-2002 [LEARNING] v3 lines", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-2001: reports the universes, the cluster pass and the pair floor progress", () => {
        writeJson(root, STA, {
            action_universe_size: 12,
            env_universe_size: 12,
            pair_count: 7,
            clusters: 3,
            k_max: 5,
            top_k: 3,
            min_samples: 20,
        });
        const lines = buildLearningV3Lines(root);
        const joined = lines.join("\n");
        expect(joined).toContain("12");
        expect(joined).toContain("7");
        expect(joined).toContain("7/20");
        expect(joined).toContain("top-K: 3");
    });
    it("RNF-2006: a degradation reason is surfaced on the card", () => {
        writeJson(root, STA, { pair_count: 20, degraded: "xmeans_failed: RuntimeError" });
        const joined = buildLearningV3Lines(root).join("\n");
        expect(joined).toContain("xmeans_failed");
    });
    it("RNF-2004: a foreign project root yields no v3 lines (isolation)", () => {
        const other = tmpRoot();
        try {
            writeJson(root, STA, { pair_count: 9 });
            expect(buildLearningV3Lines(other)).toEqual([]);
        }
        finally {
            fs.rmSync(other, { recursive: true, force: true });
        }
    });
});
describe("envelope integration (RF-2009/RF-2010)", () => {
    it("RF-2010: both v3 section labels resolve in en-us and pt-br", () => {
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
        const en = v3SectionLabels();
        expect(en.situation).toBe("SITUATION");
        expect(en.recommended).toBe("RECOMMENDED_ACTIONS");
        setLiveLocaleForTests("pt-br");
        const pt = v3SectionLabels();
        expect(pt.situation).toBe("SITUACAO");
        expect(pt.recommended).toBe("ACOES_RECOMENDADAS");
        resetLiveLocaleForTests();
    });
    it("RNF-2007: the envelope omits both sections when the bodies are absent", () => {
        const labels = buildEnvelopeSections({
            env: { lang: "python", py: "3.13", ipykernel: "7", jc: "8", zmq: "27", rep: "uv", polyrepl: "0.14" },
            stateKeys: ["k"],
            agentVersion: 1,
            input: "=1",
            output: "1",
            dump: { ok: true, path: "p", bytes: 1, keyCount: 1 },
        }).map((s) => s.label);
        expect(labels).not.toContain("SITUATION");
        expect(labels).not.toContain("RECOMMENDED_ACTIONS");
    });
    it("RF-2008: the envelope places [SITUATION] before [STATE] and [RECOMMENDED_ACTIONS] between [INPUT] and [OUTPUT]", () => {
        const labels = buildEnvelopeSections({
            env: { lang: "python", py: "3.13", ipykernel: "7", jc: "8", zmq: "27", rep: "uv", polyrepl: "0.14" },
            stateKeys: ["k"],
            agentVersion: 1,
            input: "=1",
            output: "1",
            situation: "quiet repo",
            recommendedActions: "1. [score 9.0 x1] run",
            dump: { ok: true, path: "p", bytes: 1, keyCount: 1 },
        }).map((s) => s.label);
        expect(labels).toContain("SITUATION");
        expect(labels.indexOf("SITUATION")).toBeLessThan(labels.indexOf("STATE"));
        expect(labels.indexOf("RECOMMENDED_ACTIONS")).toBeGreaterThan(labels.indexOf("INPUT"));
        expect(labels.indexOf("RECOMMENDED_ACTIONS")).toBeLessThan(labels.indexOf("OUTPUT"));
    });
});
