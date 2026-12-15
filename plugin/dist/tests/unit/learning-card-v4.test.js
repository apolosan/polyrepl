/**
 * [APRENDIZADO] card v4 — signal-only, truthful cluster numbers, readable counters.
 *
 * User instructions (verbatim, in-turn):
 *   - "As linhas \"blocked=2 by=sessions / near=... / top: ...\", por exemplo, sao desnecessarias,
 *     pode remover..."
 *   - "...AINDA nao condizem com os valores reais do clustering atualmente realizado. Mantenha
 *     apenas a quantidade de clusters e o tempo de execucao em ms."
 *   - "O que vem a ser \"a=282 amb=282 p=284\"?? Encurtar as variaveis p/ \"a\", \"amb\" e \"p\" acabou
 *     tornando a identificacao impossivel!"
 *
 * So: the legacy head line (turns/detection/clusters/candidates/skills/last) and the blocked/near/top
 * rows are gone; the cluster count + runtime come from the REAL X-Means status; the universe counters
 * are spelled out.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { learningBodyFor, LEARNING_BODY_MAX } from "../../src/repl/learning-status";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
const STA = path.join(".agent", "learning", "v3_status.json");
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
    blocked_by_gate: { sessions: 2 },
    near_misses: [{ gate: "sessions", gap: 1.0 }],
};
const STATUS = {
    action_universe_size: 291,
    env_universe_size: 291,
    pair_count: 293,
    clusters: 5,
    k_max: 18,
    cluster_id: 3,
    top_k: 3,
    min_samples: 20,
    active: true,
    reason: "ok",
    runtime_ms: 7058.337,
};
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "learn-card-v4-"));
}
function writeJson(root, rel, value) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value));
}
describe("[APRENDIZADO] card v4", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
        writeJson(root, STA, STATUS);
    });
    afterEach(() => {
        resetLiveLocaleForTests();
        fs.rmSync(root, { recursive: true, force: true });
    });
    it("RF-2016: blocked, near and top diagnostic rows are never rendered", () => {
        const body = learningBodyFor(true, CARD, root);
        expect(body).not.toContain("blocked=");
        expect(body).not.toContain("near=");
        expect(body).not.toContain("top:");
        expect(body).not.toContain("gap=");
    });
    it("RF-2016: the stale skill-card head line is gone (turns/detection/candidates/skills/last)", () => {
        const body = learningBodyFor(true, CARD, root);
        expect(body).not.toContain("turns=");
        expect(body).not.toContain("detection=");
        expect(body).not.toContain("candidates=");
        expect(body).not.toContain("skills=");
        expect(body).not.toContain("last=");
    });
    it("RF-2016: only the REAL cluster count and the REAL runtime are shown", () => {
        const body = learningBodyFor(true, CARD, root);
        expect(body).toContain("environment clusters: 5 (k_max 18, 7058ms)"); // locale pinned en-us
        // the legacy card said clusters=2 / 1200ms — those numbers must not survive
        expect(body).not.toContain("clusters=2");
        expect(body).not.toContain("1200ms");
        expect(body).not.toContain("907ms");
    });
    it("RF-2017: universe counters are spelled out, never cryptic a=/amb=/p= abbreviations", () => {
        const body = learningBodyFor(true, CARD, root);
        expect(body).toContain("universe: 291 actions, 291 environments, 293 pairs");
        expect(body).not.toMatch(/\ba=\d/);
        expect(body).not.toMatch(/\bamb=\d/);
        expect(body).not.toMatch(/\bp=\d/);
    });
    it("RF-2017: pt-br spells the counters out too (locale parity)", () => {
        setLiveLocaleForTests("pt-br");
        const body = learningBodyFor(true, CARD, root);
        expect(body).toContain("universo: 291 acoes, 291 ambientes, 293 pares");
        expect(body).not.toMatch(/\ba=\d/);
    });
    it("RF-2016: the pair floor still reports progress against the 20-sample gate", () => {
        const body = learningBodyFor(true, CARD, root);
        expect(body).toContain("293/20");
    });
    it("RF-2016: top-K is still reported", () => {
        expect(learningBodyFor(true, CARD, root)).toContain("top-K: 3");
    });
    it("RNF-742: the slimmed card still fits the 320-char budget", () => {
        const body = learningBodyFor(true, CARD, root);
        expect(body.length).toBeLessThanOrEqual(LEARNING_BODY_MAX);
    });
    it("RF-614: a proactive proposal is still surfaced (it was never part of the removed noise)", () => {
        expect(learningBodyFor(true, CARD, root)).toContain("df read->aggregate");
    });
    it("RF-635: the off switch still wins over a stale card", () => {
        expect(learningBodyFor(false, CARD, root)).not.toContain("turns=");
        expect(learningBodyFor(false, CARD, root)).not.toMatch(/clusters/i);
    });
    it("RF-2016: without a v3 status the card degrades to the remaining signal, never to garbage", () => {
        fs.rmSync(path.join(root, STA));
        const body = learningBodyFor(true, CARD, root);
        expect(body).not.toContain("undefined");
        expect(body).not.toContain("blocked=");
        expect(body.length).toBeLessThanOrEqual(LEARNING_BODY_MAX);
    });
});
