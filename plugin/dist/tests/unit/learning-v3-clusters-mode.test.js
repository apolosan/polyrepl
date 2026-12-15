// tests/unit/learning-v3-clusters-mode.test.ts
//
// RF-2026 / RF-2027 (docs/FIX_PLAN_2026-11-11-B.md §6 F7, owner instruction
// 2026-11-11): the [APRENDIZADO] environment-clusters line reports the X-Means
// pass. In k-NN mode that pass never runs (clusters = k_max = 0 by construction),
// so the line is a non-event and is omitted. The mode is the one the learner pass
// that WROTE the status actually ran (`v3_status.json` `mode`, written by
// src/python/learning/recommend.py), so the line never mislabels stale numbers.
// (The two F7 ids the plan proposed are already cited by other tests.)
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildLearningV3Lines } from "../../src/repl/learning-v3.js";
import { rememberLearningMode } from "../../src/repl/learning-flag.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
const STA = path.join(".agent", "learning", "v3_status.json");
const CLUSTER_LINE = /environment clusters:|clusters de ambiente:/;
function status(mode, extra = {}) {
    return {
        action_universe_size: 291,
        env_universe_size: 290,
        pair_count: 293,
        ...(mode !== undefined ? { mode } : {}),
        clusters: mode === "knn" ? 0 : 5,
        k_max: mode === "knn" ? 0 : 18,
        top_k: 4,
        min_samples: 20,
        runtime_ms: mode === "knn" ? 194.2 : 7058.337,
        ...extra,
    };
}
let root = "";
function write(value) {
    const p = path.join(root, STA);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value));
}
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-v3-clusters-"));
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
});
afterEach(() => {
    resetLiveLocaleForTests();
    fs.rmSync(root, { recursive: true, force: true });
});
describe("RF-2026: k-NN mode omits the environment-clusters line", () => {
    it("RF-2026: en-US — no clusters line; counters, top-K and floor lines are unchanged", () => {
        write(status("knn"));
        const lines = buildLearningV3Lines(root);
        expect(lines.some((l) => CLUSTER_LINE.test(l))).toBe(false);
        const joined = lines.join("\n");
        expect(joined).toContain("universe: 291 actions, 290 environments, 293 pairs");
        expect(joined).toContain("top-K: 4");
        expect(joined).toContain("293/20");
        expect(joined).not.toContain("194ms");
        expect(lines.length).toBe(3);
    });
    it("RF-2026: pt-BR — no `clusters de ambiente` line either", () => {
        setLiveLocaleForTests("pt-br");
        write(status("knn"));
        const lines = buildLearningV3Lines(root);
        expect(lines.some((l) => CLUSTER_LINE.test(l))).toBe(false);
        expect(lines.length).toBe(3);
    });
    it("RF-2026: the mode spelling is normalized like the knob (KNN, ' k-nn ')", () => {
        for (const mode of ["KNN", " k-nn "]) {
            write(status(mode, { clusters: 0, k_max: 0 }));
            expect(buildLearningV3Lines(root).some((l) => CLUSTER_LINE.test(l)), mode).toBe(false);
        }
    });
    it("RF-2026: the degraded line still surfaces in k-NN mode", () => {
        write(status("knn", { degraded: "ae_failed: RuntimeError" }));
        const joined = buildLearningV3Lines(root).join("\n");
        expect(joined).toContain("ae_failed");
        expect(joined).not.toMatch(CLUSTER_LINE);
    });
    it("RF-2026: the line follows the pass that WROTE the numbers, not a later knob flip", () => {
        rememberLearningMode("xmeans", root);
        write(status("knn"));
        expect(buildLearningV3Lines(root).some((l) => CLUSTER_LINE.test(l))).toBe(false);
    });
});
describe("RF-2027: x-means mode keeps the line with the real pass numbers", () => {
    it("RF-2027: en-US — real clusters, real k_max and the measured runtime", () => {
        write(status("xmeans"));
        const lines = buildLearningV3Lines(root);
        expect(lines).toContain("environment clusters: 5 (k_max 18, 7058ms)");
        expect(lines.length).toBe(4);
    });
    it("RF-2027: pt-BR — the localized line carries the same numbers", () => {
        setLiveLocaleForTests("pt-br");
        write(status("xmeans"));
        expect(buildLearningV3Lines(root)).toContain("clusters de ambiente: 5 (k_max 18, 7058ms)");
    });
    it("RF-2027: a status written before the mode was recorded keeps the line (backward compatibility)", () => {
        write(status(undefined));
        expect(buildLearningV3Lines(root)).toContain("environment clusters: 5 (k_max 18, 7058ms)");
    });
});
