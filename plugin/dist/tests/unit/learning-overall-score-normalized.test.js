/**
 * RF-OS-20..27 / RNF-OS-04: the normalized, linear Overall Score (amends RF-OS-01, owner authorization
 * 2026-12-08: "a função utilizada para cálculo do score deve normalizar (Min-Max) os valores inseridos
 * na função ... considere implementar esse ajuste também no polyrepl").
 *
 *   OS = (ws*S^ + wt*T^ + wi*Si) / (ws + wt + wi), every term in [0, 1]:
 *     S^ = (clamp(S, -10, 10) + 10) / 20
 *     T^ = clamp(ln(1 + T) / ln(1 + Tmax), 0, 1), Tmax = memory-wide maximum (payload `throughput_max`);
 *          without a valid Tmax the throughput term is dropped and the weights renormalize.
 *     Si = cosine similarity in [0, 1]
 * The bounds are GLOBAL (fixed ranges + memory-wide Tmax), never the displayed list: an item's OS never
 * depends on its neighbours (no rank reversal).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRecommendedActionsBody, computeOverallScore } from "../../src/repl/learning-v3.js";
import { OS_WEIGHTS_DEFAULT, OS_WEIGHTS_KEY, parseLearningToggle, recallLearningWeights, rememberLearningWeights, } from "../../src/repl/learning-flag.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
const REC = path.join(".agent", "learning", "recommendations.json");
const STATE = path.join(".agent", "polyrepl-state.json");
const E1 = Math.E - 1; // ln(1 + E1) = 1
const E2 = Math.E ** 2 - 1; // ln(1 + E2) = 2
function write(root, rel, value) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value));
}
const items = (body) => body.split("\n").filter((l) => /^[a-j]\) /.test(l));
const osOf = (line) => Number(/Overall Score: (-?\d+\.\d{4})/.exec(line)[1]);
/** Deterministic LCG so the sweeps are reproducible. */
function lcg(seed) {
    let s = seed >>> 0;
    return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32; };
}
describe("RF-OS-20 computeOverallScore: weighted mean of Min-Max-normalized inputs", () => {
    it.each([
        ["all at maximum", 10, E2, 1, E2, 1],
        ["all at minimum", -10, 0, 0, E2, 0],
        ["midpoints", 0, E1, 0.5, E2, 0.5],
        ["score max only", 10, 0, 0, E2, 1 / 3],
        ["similarity only", -10, 0, 0.9, E2, 0.3],
    ])("RF-OS-20: %s (S=%s T=%s Si=%s Tmax=%s) -> %s", (_n, s, t, si, tmax, expected) => {
        expect(computeOverallScore(s, t, si, { throughputMax: tmax })).toBeCloseTo(expected, 12);
    });
    it("RF-OS-20: explicit weights (2, 0, 1) -> (2*S^ + Si) / 3", () => {
        const w = { score: 2, throughput: 0, similarity: 1 };
        expect(computeOverallScore(10, 123, 0.4, { throughputMax: E2, weights: w })).toBeCloseTo((2 + 0.4) / 3, 12);
    });
    it("RF-OS-20: a score outside [-10, 10] is clamped to the scale ends", () => {
        expect(computeOverallScore(25, 0, 0, { throughputMax: E2 })).toBeCloseTo(1 / 3, 12);
        expect(computeOverallScore(-99, 0, 0, { throughputMax: E2 })).toBeCloseTo(0, 12);
    });
    it("RNF-OS-04: 2000 random valid inputs always land in [0, 1] and are never NaN", () => {
        const r = lcg(20261208);
        for (let i = 0; i < 2000; i++) {
            const tmax = r() * 1e7;
            const os = computeOverallScore(-15 + 30 * r(), r() * 2e7, r(), { throughputMax: tmax });
            expect(Number.isFinite(os)).toBe(true);
            expect(os).toBeGreaterThanOrEqual(0);
            expect(os).toBeLessThanOrEqual(1);
        }
    });
    it("RNF-OS-04: extreme magnitudes stay finite", () => {
        const os = computeOverallScore(1e9, 1e300, 1, { throughputMax: 1e300 });
        expect(os).toBeCloseTo(1, 12);
    });
    it.each([[Number.NaN], [Number.POSITIVE_INFINITY], [-5]])("RNF-OS-01: invalid throughput %s still yields undefined", (t) => {
        expect(computeOverallScore(9, t, 0.9, { throughputMax: E2 })).toBeUndefined();
    });
    it.each([[Number.NaN], [-0.1], [1.0001]])("RNF-OS-01: similarity %s outside [0,1] still yields undefined", (si) => {
        expect(computeOverallScore(9, 1000, si, { throughputMax: E2 })).toBeUndefined();
    });
});
describe("RF-OS-21 global bounds: no dependence on the displayed list, stale Tmax clamps", () => {
    it("RF-OS-21: a throughput above a stale Tmax counts as 1, never above", () => {
        const os = computeOverallScore(-10, 10 * E2, 0, { throughputMax: E2 });
        expect(os).toBeCloseTo(1 / 3, 12);
    });
    let root;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "rec-osn-"));
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
    });
    afterEach(() => { resetLiveLocaleForTests(); fs.rmSync(root, { recursive: true, force: true }); });
    it("RF-OS-21: the same item renders the same OS whatever its neighbours are (no rank reversal)", () => {
        const target = { rank: 1, score: 4, similarity: 0.61, throughput: 2048, text: "target" };
        const others = [
            [{ rank: 2, score: -9, similarity: 0.2, throughput: 1, text: "weak" }],
            [{ rank: 2, score: 10, similarity: 0.99, throughput: 900_000, text: "strong" },
                { rank: 3, score: 0, similarity: 0.5, throughput: 50, text: "mid" }],
            [],
        ];
        const seen = new Set();
        for (const extra of others) {
            write(root, REC, { active: true, throughput_max: 1_000_000, lines: [target, ...extra] });
            seen.add(items(buildRecommendedActionsBody(root))[0]);
        }
        expect(seen.size).toBe(1);
    });
    it("RF-OS-26: the renderer uses the payload Tmax: OS matches computeOverallScore to 4 decimals", () => {
        const line = { rank: 1, score: -3, similarity: 0.7342, throughput: 59 * 1024, text: "alpha" };
        write(root, REC, { active: true, throughput_max: 512 * 1024, lines: [line] });
        const expected = computeOverallScore(-3, 59 * 1024, 0.7342, { throughputMax: 512 * 1024 });
        expect(osOf(items(buildRecommendedActionsBody(root))[0])).toBeCloseTo(expected, 4);
    });
    it("RF-OS-26: every rendered OS is a 4-decimal number in [0, 1], negative scores included", () => {
        write(root, REC, {
            active: true, throughput_max: 4096,
            lines: [
                { rank: 1, score: -10, similarity: 0, throughput: 0, text: "worst" },
                { rank: 2, score: -7, similarity: 0.9, throughput: 4096, text: "neg" },
                { rank: 3, score: 10, similarity: 1, throughput: 4096, text: "best" },
            ],
        });
        const got = items(buildRecommendedActionsBody(root)).map(osOf);
        expect(got).toEqual([0, expect.any(Number), 1]);
        for (const v of got) {
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(1);
        }
    });
});
describe("RF-OS-22 monotonicity: more is never worse", () => {
    const r = lcg(7);
    const cases = Array.from({ length: 40 }, () => ({ s: -10 + 20 * r(), t: r() * 1000, si: r() }));
    it.each(cases)("RF-OS-22: raising the score strictly raises OS (S=$s T=$t Si=$si)", ({ s, t, si }) => {
        const lo = computeOverallScore(s, t, si, { throughputMax: 1000 });
        const hi = computeOverallScore(Math.min(10, s + 0.5), t, si, { throughputMax: 1000 });
        if (s < 10)
            expect(hi).toBeGreaterThan(lo);
    });
    it("RF-OS-22: with a NEGATIVE score, a closer neighbour now scores HIGHER (the old product inverted this)", () => {
        const far = computeOverallScore(-7, 4096, 0.3, { throughputMax: 8192 });
        const near = computeOverallScore(-7, 4096, 0.9, { throughputMax: 8192 });
        expect(near).toBeGreaterThan(far);
    });
    it("RF-OS-22: a faster strategy outranks a slower one at equal S and Si", () => {
        expect(computeOverallScore(9, 10, 0.9, { throughputMax: 10_000 }))
            .toBeLessThan(computeOverallScore(9, 10_000, 0.9, { throughputMax: 10_000 }));
    });
});
describe("RF-OS-23 no valid Tmax: the throughput term is dropped and the weights renormalize", () => {
    it.each([[undefined], [0], [-4], [Number.NaN], [Number.POSITIVE_INFINITY]])("RF-OS-23: Tmax=%s", (tmax) => {
        const os = computeOverallScore(10, 5000, 0.5, { throughputMax: tmax });
        expect(os).toBeCloseTo((1 + 0.5) / 2, 12);
    });
    it("RF-OS-23: no options at all behaves as no Tmax with the default weights", () => {
        expect(computeOverallScore(0, 5000, 1)).toBeCloseTo((0.5 + 1) / 2, 12);
    });
});
describe("RF-OS-24 weights: scale-invariant, zero mutes a term, invalid falls back to defaults", () => {
    it("RF-OS-24: (2, 2, 2) equals the default (1, 1, 1)", () => {
        const a = computeOverallScore(3, 700, 0.42, { throughputMax: 9000, weights: { score: 2, throughput: 2, similarity: 2 } });
        const b = computeOverallScore(3, 700, 0.42, { throughputMax: 9000 });
        expect(a).toBeCloseTo(b, 12);
    });
    it("RF-OS-24: a zero throughput weight makes OS independent of T", () => {
        const w = { score: 1, throughput: 0, similarity: 1 };
        const a = computeOverallScore(3, 1, 0.42, { throughputMax: 9000, weights: w });
        const b = computeOverallScore(3, 9000, 0.42, { throughputMax: 9000, weights: w });
        expect(a).toBeCloseTo(b, 12);
    });
    it.each([
        [{ score: 0, throughput: 0, similarity: 0 }],
        [{ score: -1, throughput: 1, similarity: 1 }],
        [{ score: Number.NaN, throughput: 1, similarity: 1 }],
    ])("RF-OS-24: invalid weights %j fall back to the defaults", (w) => {
        const a = computeOverallScore(3, 700, 0.42, { throughputMax: 9000, weights: w });
        const b = computeOverallScore(3, 700, 0.42, { throughputMax: 9000 });
        expect(a).toBeCloseTo(b, 12);
    });
});
describe("RF-OS-25 `/polyrepl learning weights <score> <throughput> <similarity>` knob", () => {
    it.each([
        ["learning weights 1 0.5 2", { score: 1, throughput: 0.5, similarity: 2 }],
        ["learning weights 0 0 1", { score: 0, throughput: 0, similarity: 1 }],
        ["Learning WEIGHTS 3 3 3", { score: 3, throughput: 3, similarity: 3 }],
    ])("RF-OS-25: %s parses", (raw, weights) => {
        expect(parseLearningToggle(raw)).toEqual({ kind: "learning", state: "weights", weights });
    });
    it.each([
        "learning weights 1 2", "learning weights 1 2 3 4", "learning weights -1 1 1",
        "learning weights 0 0 0", "learning weights a b c", "learning weights 1 Infinity 1",
    ])("RF-OS-25: %s is reported invalid, never applied", (raw) => {
        expect(parseLearningToggle(raw)).toEqual({ kind: "learning", state: "invalid" });
    });
    let root;
    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "rec-osw-")); });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-OS-25: remember/recall round-trips and keeps sibling keys (merge discipline)", () => {
        write(root, STATE, { __polyrepl_learning_top_k__: 5, __polyrepl_ui_locale__: "pt-br" });
        rememberLearningWeights({ score: 1, throughput: 0.25, similarity: 3 }, root);
        expect(recallLearningWeights(root)).toEqual({ score: 1, throughput: 0.25, similarity: 3 });
        const state = JSON.parse(fs.readFileSync(path.join(root, STATE), "utf8"));
        expect(state.__polyrepl_learning_top_k__).toBe(5);
        expect(state.__polyrepl_ui_locale__).toBe("pt-br");
        expect(state[OS_WEIGHTS_KEY]).toEqual({ score: 1, throughput: 0.25, similarity: 3 });
    });
    it.each([[undefined], ["junk"], [{ score: 0, throughput: 0, similarity: 0 }], [{ score: 1 }], [[1, 2, 3]]])("RF-OS-25: absent or corrupt persisted weights %j resolve to the defaults", (value) => {
        write(root, STATE, value === undefined ? {} : { [OS_WEIGHTS_KEY]: value });
        expect(recallLearningWeights(root)).toEqual(OS_WEIGHTS_DEFAULT);
    });
    it("RF-OS-25: the defaults are equal weights (no a-priori preference)", () => {
        expect(OS_WEIGHTS_DEFAULT).toEqual({ score: 1, throughput: 1, similarity: 1 });
    });
    it("RF-OS-27: the renderer applies the persisted weights", () => {
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
        const line = { rank: 1, score: 10, similarity: 0, throughput: 0, text: "w" };
        write(root, REC, { active: true, throughput_max: 4096, lines: [line] });
        const base = osOf(items(buildRecommendedActionsBody(root))[0]);
        rememberLearningWeights({ score: 1, throughput: 0, similarity: 0 }, root);
        const scoreOnly = osOf(items(buildRecommendedActionsBody(root))[0]);
        resetLiveLocaleForTests();
        expect(base).toBeCloseTo(1 / 3, 4);
        expect(scoreOnly).toBeCloseTo(1, 4);
    });
});
describe("RF-OS-25 `/polyrepl learning weights` command wiring", () => {
    // Same harness as tests/unit/learning-toggle.test.ts: the real handler, a captured notify.
    async function run(root, args) {
        const { registerPolyreplCommand } = await import("../../src/tools/builtin-toggle.js");
        let handler;
        registerPolyreplCommand({ registerCommand: (_n, o) => { handler = o.handler; } });
        const notices = [];
        await handler(args, { cwd: root, ui: { notify: (m) => notices.push(m) } });
        return notices;
    }
    let root;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "rec-oscmd-"));
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
    });
    afterEach(() => { resetLiveLocaleForTests(); fs.rmSync(root, { recursive: true, force: true }); });
    it("RF-OS-25: a valid command persists the weights and confirms them", async () => {
        const notices = await run(root, "learning weights 2 0 1");
        expect(recallLearningWeights(root)).toEqual({ score: 2, throughput: 0, similarity: 1 });
        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatch(/weights/i);
        expect(notices[0]).toMatch(/\b2\b.*\b0\b.*\b1\b/);
    });
    it("RF-OS-25: an invalid command changes nothing and reports the usage", async () => {
        write(root, STATE, { [OS_WEIGHTS_KEY]: { score: 1, throughput: 2, similarity: 3 } });
        const notices = await run(root, "learning weights 0 0 0");
        expect(recallLearningWeights(root)).toEqual({ score: 1, throughput: 2, similarity: 3 });
        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatch(/usage|uso/i);
    });
});
