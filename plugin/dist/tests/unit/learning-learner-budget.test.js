/**
 * Learner budget + v3 cluster label - RF-2006 / RNF-2011 / RF-2001 (fixes 2 and 3).
 *
 * Fix 2: LEARNER_CLI_TIMEOUT_MS was 8000 while the learner CLI measures ~14.1s on a
 * cold start (Keras/torch import + X-Means), so execFileSync always timed out, the
 * pass silently reported an error and `v3_status.json` froze for 87 minutes.
 *
 * Fix 3: the v3 card rendered a bare `clusters: N (k_max M)` next to the legacy
 * detection card's `clusters=N`, which read as a contradiction. The v3 line now
 * names its subject; the legacy label is contract-locked by learning-section.test.ts.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { LEARNER_CLI_TIMEOUT_MS, runLearnerCli, buildLearningV3Lines, } from "../../src/repl/learning-v3.js";
/** Measured 2026-09-27: `python -m learning.recommend` needs 14.1s on this host. */
const OBSERVED_COLD_START_MS = 14_100;
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "learner-budget-"));
}
describe("RF-2006: the learner cold-start budget", () => {
    it("covers the observed cold start instead of aborting every pass", () => {
        expect(LEARNER_CLI_TIMEOUT_MS).toBeGreaterThanOrEqual(OBSERVED_COLD_START_MS);
        expect(LEARNER_CLI_TIMEOUT_MS).toBeGreaterThanOrEqual(20_000);
    });
    it("is the budget the executor actually receives", () => {
        let seen;
        const out = runLearnerCli(["--env-text", "x"], tmpRoot(), {
            execute: (_c, _a, opts) => {
                seen = opts;
                return JSON.stringify({ ok: true });
            },
            env: {},
        });
        expect(out).toBeDefined();
        expect(seen?.timeoutMs).toBe(LEARNER_CLI_TIMEOUT_MS);
    });
    it("an explicit timeout still overrides the default budget", () => {
        let seen;
        runLearnerCli(["--env-text", "x"], tmpRoot(), {
            timeoutMs: 1_234,
            execute: (_c, _a, opts) => {
                seen = opts;
                return JSON.stringify({ ok: true });
            },
            env: {},
        });
        expect(seen?.timeoutMs).toBe(1_234);
    });
});
describe("RF-2001: the v3 cluster line names its subject", () => {
    function render(clusters, kMax) {
        const root = tmpRoot();
        const dir = path.join(root, ".agent", "learning");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "v3_status.json"), JSON.stringify({ action_universe_size: 12, env_universe_size: 12, pair_count: 7,
            clusters, k_max: kMax, top_k: 3, min_samples: 20 }));
        return buildLearningV3Lines(root).join("\n");
    }
    it("carries the persisted k_max instead of falling back to zero", () => {
        expect(render(15, 15)).toContain("k_max 15");
    });
    it("is not the bare ambiguous label used by the legacy detection card", () => {
        expect(render(3, 5)).not.toMatch(/^clusters:/m);
        expect(render(3, 5)).not.toMatch(/clusters=\d/);
    });
});
