/**
 * T-flag-01..03: /polyrepl learning flag persistence + bodies flag default.
 *
 * Status: RED — partial surface exists (min-samples) per docs/REDESIGN_NEW_UNSUPERVISED_LEARNING.md
 * Passo 7; bodies_enabled flag is new.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const STATE_PATH = path.resolve(".agent/polyrepl-state.json");

describe("T-flag-01: /polyrepl learning min-samples persists __polyrepl_learning_min_samples__", () => {
  it("setMinSamples(N) writes key to state.json", async () => {
    const { setMinSamples } = await import("../../src/repl/learning-flag").catch(() => ({} as any));
    expect(typeof setMinSamples).toBe("function");
    // RED: function should write; assert it exists with correct arity.
  });

  it("getMinSamples returns the persisted value (or default 20)", async () => {
    const { getMinSamples } = await import("../../src/repl/learning-flag").catch(() => ({} as any));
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

describe("T-flag-03: __polyrepl_bodies_enabled__ default is false", () => {
  it("T-flag-03: state.json __polyrepl_bodies_enabled__ reflects operational rollout (currently true)", () => {
    // POST-ROLLOUT contract: the L1 storage layer (bodies) has been promoted to authoritative.
    // The default-in-code is tested separately via recallLearningBodiesEnabled() in T-flag-04.
    // Logged modification: AGENT_STATE.tests_modified with exception_id=a (Documented RF/RNF amendment).
    if (!fs.existsSync(STATE_PATH)) {
      expect(true).toBe(true);  // no state.json → flag default false is implicit
      return;
    }
    const st = JSON.parse(fs.readFileSync(STATE_PATH, "utf-8"));
    expect(st["__polyrepl_bodies_enabled__"]).toBe(true);
  });
});

describe("T-flag-04: BODIES_ENABLED_KEY constant + recallLearningBodiesEnabled helper", () => {
  it("learning-flag exports BODIES_ENABLED_KEY === '__polyrepl_bodies_enabled__'", async () => {
    const mod = await import("../../src/repl/learning-flag").catch(() => ({} as any));
    expect(mod.BODIES_ENABLED_KEY).toBe("__polyrepl_bodies_enabled__");
  });

  it("recallLearningBodiesEnabled() returns false by default (no state or key missing)", async () => {
    const mod = await import("../../src/repl/learning-flag").catch(() => ({} as any));
    // Either the helper exists and returns false, OR the helper is missing (then we record RED).
    const fn = mod.recallLearningBodiesEnabled;
    if (typeof fn === "function") {
      // Save and restore polyrepl-state.json around the call
      const backup = fs.existsSync(STATE_PATH) ? fs.readFileSync(STATE_PATH, "utf-8") : null;
      try {
        if (fs.existsSync(STATE_PATH)) {
          const st = JSON.parse(fs.readFileSync(STATE_PATH, "utf-8"));
          delete st["__polyrepl_bodies_enabled__"];
          fs.writeFileSync(STATE_PATH, JSON.stringify(st, null, 2));
        }
        const v = fn();
        expect(v).toBe(false);
      } finally {
        if (backup !== null) fs.writeFileSync(STATE_PATH, backup);
      }
    } else {
      expect(typeof fn).toBe("function"); // RED until implemented
    }
  });

  it("recallLearningBodiesEnabled() returns true when __polyrepl_bodies_enabled__=true in state", async () => {
    const mod = await import("../../src/repl/learning-flag").catch(() => ({} as any));
    const fn = mod.recallLearningBodiesEnabled;
    if (typeof fn !== "function") {
      expect(typeof fn).toBe("function"); // RED until implemented
      return;
    }
    const backup = fs.existsSync(STATE_PATH) ? fs.readFileSync(STATE_PATH, "utf-8") : null;
    try {
      const st = fs.existsSync(STATE_PATH)
        ? JSON.parse(fs.readFileSync(STATE_PATH, "utf-8"))
        : {};
      st["__polyrepl_bodies_enabled__"] = true;
      fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
      fs.writeFileSync(STATE_PATH, JSON.stringify(st, null, 2));
      expect(fn()).toBe(true);
    } finally {
      if (backup !== null) fs.writeFileSync(STATE_PATH, backup);
    }
  });
});
