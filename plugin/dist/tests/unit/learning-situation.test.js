/**
 * RF-2003/RF-2004/RF-2012: the [SITUATION] capture, the score parser and the v3 [LEARNING] lines.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSituationPrompt, generateSituation, normalizeSituation, SITUATION_CAP, writeSituation, } from "../../src/repl/situation.js";
import { parseReinforcementScore, buildSituationBody } from "../../src/repl/learning-v3.js";
import { learningBodyFor } from "../../src/repl/learning-status.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "situation-"));
}
describe("RF-2003 [SITUATION] prompt + normalization", () => {
    it("RF-2003: the prompt names the section, the cap and the active language", () => {
        const p = buildSituationPrompt({ envBody: "lang=python py=3.13", language: "python", ok: true });
        expect(p).toContain("SITUATION CAPTURE");
        expect(p).toContain(String(SITUATION_CAP));
        expect(p).toContain("python");
    });
    it("RF-2003: the prompt is locale-aware (RF-IO-09 directive)", () => {
        resetLiveLocaleForTests();
        const en = buildSituationPrompt({ envBody: "", language: "python" }, "en-us");
        const pt = buildSituationPrompt({ envBody: "", language: "python" }, "pt-br");
        expect(en).not.toBe(pt);
        expect(pt.toLowerCase()).toContain("portug");
    });
    it("RNF-2003: normalization strips fences/control chars and caps at 2000", () => {
        expect(normalizeSituation("```text\nquiet repo\x00\n```")).toBe("quiet repo");
        expect(normalizeSituation("x".repeat(5000)).length).toBe(SITUATION_CAP);
        expect(normalizeSituation(undefined)).toBe("");
    });
    it("RF-2012: no sub-LLM degrades to a notice instead of a section", async () => {
        const res = await generateSituation({ envBody: "", language: "python" }, undefined);
        expect(res.state).toBeNull();
        expect(res.llmUsed).toBe(false);
        expect(res.notice).toBeDefined();
    });
    it("RNF-2006: a throwing sub-LLM degrades with a visible reason", async () => {
        const res = await generateSituation({ envBody: "", language: "python" }, async () => {
            throw new Error("model down");
        });
        expect(res.state).toBeNull();
        expect(res.notice).toContain("model down");
    });
    it("RF-2003: a good answer becomes the published state and survives a round-trip", async () => {
        const root = tmpRoot();
        try {
            const res = await generateSituation({ envBody: "", language: "python" }, async () => "quiet repository");
            expect(res.state?.text).toBe("quiet repository");
            expect(res.state?.section).toBe("SITUATION");
            writeSituation(root, res.state);
            expect(buildSituationBody(root)).toBe("quiet repository");
            const mode = (fs.statSync(path.join(root, ".agent", "learning", "situation.json")).mode & 0o777).toString(8);
            expect(mode).toBe("600");
        }
        finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
describe("RF-2004 reinforcement score parsing", () => {
    it("RF-2004: extracts the signed score from the [reinforcement] sub-section", () => {
        expect(parseReinforcementScore("... [reinforcement] solid work [score:+9]")).toBe(9);
        expect(parseReinforcementScore("[score: -3] regression")).toBe(-3);
        expect(parseReinforcementScore("[score:+10]")).toBe(10);
    });
    it("RF-2004: an absent score yields undefined (the pair is then skipped, never coerced)", () => {
        expect(parseReinforcementScore("no score here")).toBeUndefined();
        expect(parseReinforcementScore(undefined)).toBeUndefined();
    });
});
describe("RF-2001/RF-2005 v3 lines on the [LEARNING] body", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-2001: the body carries the counters and the pair floor progress", () => {
        const p = path.join(root, ".agent", "learning", "v3_status.json");
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, JSON.stringify({ action_universe_size: 3, env_universe_size: 3, pair_count: 5, clusters: 2, k_max: 3, top_k: 3, min_samples: 20 }));
        const body = learningBodyFor(true, undefined, root);
        expect(body).toContain("5/20");
        expect(body).toContain("top-K: 3");
    });
    it("RF-635: while the learner is OFF the section reports the off state only", () => {
        expect(learningBodyFor(false, undefined, root)).toBe("off - /polyrepl learning on");
    });
});
