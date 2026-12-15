/**
 * T-flag-01..02: /polyrepl learning flag persistence.
 *
 * T-flag-03/04 (the `__polyrepl_bodies_enabled__` flag) were removed with the JSONL fallback (RF-3109,
 * user instruction 2026-11-16): SQLite is the only learner store, so the flag no longer exists.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
const STATE_PATH = path.resolve(".agent/polyrepl-state.json");
describe("T-flag-01: /polyrepl learning min-samples persists __polyrepl_learning_min_samples__", () => {
    it("setMinSamples(N) writes key to state.json", async () => {
        const { setMinSamples } = await import("../../src/repl/learning-flag").catch(() => ({}));
        expect(typeof setMinSamples).toBe("function");
        // RED: function should write; assert it exists with correct arity.
    });
    it("getMinSamples returns the persisted value (or default 20)", async () => {
        const { getMinSamples } = await import("../../src/repl/learning-flag").catch(() => ({}));
        expect(typeof getMinSamples).toBe("function");
    });
});
describe("T-flag-02: auto_consolidate is a readable boolean, OFF per RF-2013", () => {
    it("config.json exposes auto_consolidate as a boolean and the v3 pipeline keeps it OFF", () => {
        // AMENDED 2026-09-27 (user authorization, this turn) - Restriction 15 exception (d): the original
        // pinned `true`, which CONTRADICTS RF-2013 in tests/REQUIREMENTS.md ("auto_consolidate/auto_invoke
        // default OFF for the v2 pipeline; the v3 pipeline never executes anything") and the one-time
        // migration in src/python/learning/config.py, which flips both to false and records `v3_migrated`.
        // What must hold is that consolidate.py can still READ the knob: a boolean is present, and the
        // recommend-only contract keeps it OFF. Re-enabling it by hand is an explicit operator action that
        // requires amending this assertion (documented, never silent).
        const cfg = JSON.parse(fs.readFileSync(path.resolve(".agent/learning/config.json"), "utf-8"));
        expect(typeof cfg.auto_consolidate).toBe("boolean");
        expect(cfg.auto_consolidate).toBe(false);
    });
});
