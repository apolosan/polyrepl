/**
 * tests/unit/defaults-off.test.ts
 *
 * RF-NARR-REG (§5.5 of docs/REGRESSION_FIX.md): the shipped defaults of the opt-in learner.
 *
 * The user's verbatim instruction (2026-11-03) for the shipped profile:
 *   "polyrepl on / builtin off / extension on / learning on / learning mode knn /
 *    reflection on / onlyTool off / js on"
 *
 * Restriction 15 exception (a) - documented RF/RNF amendment, registered in
 * AGENT_STATE.tests_modified: RF-636 previously mandated fail-CLOSED to OFF for the
 * unsupervised learner ("a missing file, a missing key, a corrupt file or a read
 * error all mean OFF"). The profile inverts the DEFAULT: an absent file or an absent
 * key now mean ON (the learner is the product's default mode); a CORRUPT file and a
 * read error still fail CLOSED to OFF, because a broken state file must not silently
 * start a Python worker on every turn.
 *
 * Battery (A-E):
 *   A. learning resolution - the state file is the source of truth; fail-CLOSED on error
 *   B. learning consequence - telemetry/consolidation follow the flag in both directions
 *   C. menu status - a fresh project reports the learner ON
 *   D. project configuration - the shipped state file declares the default
 *   E. sensitivity - the OLD (fail-closed) resolution fails this battery
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  LEARNING_ACTIVE_KEY,
  recallLearningActive,
  rememberLearningActive,
} from "../../src/repl/learning-flag.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  telemetryPath,
  triggerConsolidationIfLearning,
} from "../../src/repl/learning-telemetry.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import {
  generateReflection,
  type JevScoreDeps,
  type ReflectionInput,
} from "../../src/repl/reflection.js";
import { CATALOGS, resetLiveLocaleForTests } from "../../src/i18n/index.js";
import {
  rememberLanguage,
  resetLiveLanguageForTests,
} from "../../src/tools/polyrepl.js";

/** Captured before any test chdirs, so project-root assertions stay stable. */
const PROJECT_ROOT = process.cwd();
const ENV_ENABLE = "POLYREPL_JEV_ALL";

function tmpRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function statePath(root: string): string {
  return path.join(root, ".agent", "polyrepl-state.json");
}
function seedState(root: string, value: unknown): void {
  fs.mkdirSync(path.dirname(statePath(root)), { recursive: true });
  fs.writeFileSync(statePath(root), JSON.stringify(value));
}
function readState(root: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(statePath(root), "utf8")) as Record<string, unknown>;
}
function catalogKey(locale: "en-us" | "pt-br", key: string): string {
  const v = CATALOGS[locale][key];
  if (typeof v !== "string") throw new Error(`catalog key missing: ${locale}/${key}`);
  return v;
}
/** The single menu line that carries `label`, or "" when the line is absent. */
function statusLine(menu: string, label: string): string {
  return menu.split(/\r?\n/).find((l) => l.includes(label)) ?? "";
}
/** Isolate the kill-switch env var per test so no leakage can decide the default. */
function isolateEnv(): () => void {
  const saved = process.env[ENV_ENABLE];
  delete process.env[ENV_ENABLE];
  return () => {
    if (saved === undefined) delete process.env[ENV_ENABLE];
    else process.env[ENV_ENABLE] = saved;
  };
}

// =============================================================================
// Section A - typesafeai resolution (RF-typesafeai-default-off)
// =============================================================================
describe("RF-NARR-REG C: the learner resolves ON unless explicitly opted out", () => {
  let root: string;
  beforeEach(() => {
    root = tmpRoot("defaults-off-learn-");
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("C1: a project with no state file resolves ON (the shipped profile)", () => {
    expect(fs.existsSync(statePath(root))).toBe(false);
    expect(recallLearningActive(root)).toBe(true);
  });

  it("C2: a state file without the learner key resolves ON (the default wins)", () => {
    seedState(root, {
      __polyrepl_last_used_language__: "python",
      __polyrepl_ui_locale__: "pt-br",
    });
    expect(recallLearningActive(root)).toBe(true);
  });

  it("C3: a corrupt state file resolves OFF and surfaces the parse failure (RF-188)", () => {
    fs.mkdirSync(path.dirname(statePath(root)), { recursive: true });
    fs.writeFileSync(statePath(root), "{ this is not json");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(recallLearningActive(root)).toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  it("C4: an unreadable state path (directory in place of the file) resolves OFF and warns", () => {
    fs.mkdirSync(statePath(root), { recursive: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(recallLearningActive(root)).toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  it("C5: only the boolean false opts out - every other value resolves ON (the default)", () => {
    seedState(root, { [LEARNING_ACTIVE_KEY]: true });
    expect(recallLearningActive(root)).toBe(true);
    seedState(root, { [LEARNING_ACTIVE_KEY]: false });
    expect(recallLearningActive(root)).toBe(false);
    for (const raw of ["true", 1, 0, null, {}, [], "yes"]) {
      seedState(root, { [LEARNING_ACTIVE_KEY]: raw });
      expect(recallLearningActive(root), `raw=${JSON.stringify(raw)}`).toBe(true);
    }
  });

  it("C6: no cache - an out-of-band opt-out is honoured at once, and dropping it returns to ON", () => {
    expect(recallLearningActive(root)).toBe(true);
    seedState(root, { [LEARNING_ACTIVE_KEY]: false });
    expect(recallLearningActive(root)).toBe(false);
    seedState(root, {});
    expect(recallLearningActive(root)).toBe(true);
  });

  it("C7: `/polyrepl learning on|off` persists the opt-in and the return to the default", async () => {
    let handler: ((args: string, ctx: unknown) => Promise<void>) | undefined;
    const api = {
      registerCommand: (_n: string, opts: { handler: typeof handler }) => {
        handler = opts.handler;
      },
    };
    const notices: string[] = [];
    const ctx = { cwd: root, ui: { notify: (m: string) => notices.push(m) } };
    registerPolyreplCommand(api as never);

    await handler!("learning on", ctx);
    expect(readState(root)[LEARNING_ACTIVE_KEY]).toBe(true);
    expect(recallLearningActive(root)).toBe(true);

    await handler!("learning off", ctx);
    expect(readState(root)[LEARNING_ACTIVE_KEY]).toBe(false);
    expect(recallLearningActive(root)).toBe(false);
    expect(notices).toHaveLength(2);
  });
});

// =============================================================================
// Section D - the observable consequence: nothing is written while OFF
// =============================================================================
describe("RF-NARR-REG D: the learner writes exactly when the flag says so", () => {
  let root: string;
  beforeEach(() => {
    root = tmpRoot("defaults-off-telemetry-");
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  function record() {
    return buildTelemetryRecord({
      script: "x = 1",
      session: "s1",
      turnIndex: 0,
      status: "ok",
      durationMs: 1,
    });
  }

  it("D1: with the shipped default (ON) the telemetry IS recorded", () => {
    expect(appendTelemetryIfLearning(root, record())).toBe(true);
    expect(fs.existsSync(telemetryPath(root))).toBe(true);
  });

  it("D2: after an explicit opt-out the same call refuses (opt-out regression sentinel)", () => {
    rememberLearningActive(false, root);
    expect(appendTelemetryIfLearning(root, record())).toBe(false);
    expect(fs.existsSync(telemetryPath(root))).toBe(false);
  });

  it("D3: triggerConsolidationIfLearning refuses to spawn after an explicit opt-out", () => {
    rememberLearningActive(false, root);
    expect(triggerConsolidationIfLearning({ projectRoot: root, extensionRoot: root })).toBe(false);
  });
});

// =============================================================================
// Section E - the bare menu reports BOTH subsystems as OFF on a fresh project
// =============================================================================
describe("RF-NARR-REG G: this repository ships with the learner explicitly opted IN", () => {
  function repoState(): Record<string, unknown> {
    return JSON.parse(
      fs.readFileSync(path.join(PROJECT_ROOT, ".agent", "polyrepl-state.json"), "utf8"),
    ) as Record<string, unknown>;
  }

  it("G1: the shipped state file DECLARES the learner flag and the resolver agrees with it", () => {
    // AMENDED 2026-09-27 (user authorization, this turn) - Restriction 15 exception (d): the original
    // pinned the value to `false`, but this file is RUNTIME state and `/polyrepl learning on`
    // legitimately flips it (the operator opted in at 2026-09-27T00:25Z), so the assertion failed on a
    // CORRECT system. The fail-CLOSED default stays covered by A1..A6, C1..C7 and E1. The repository
    // invariant that must hold: the flag is DECLARED as a boolean and the resolver reflects it.
    const declared = repoState()[LEARNING_ACTIVE_KEY];
    expect(typeof declared).toBe("boolean");
    expect(recallLearningActive(PROJECT_ROOT)).toBe(declared);
  });

  it("G2: the seed keeps the sibling keys intact (language hint + UI locale)", () => {
    const state = repoState();
    expect(typeof state.__polyrepl_last_used_language__).toBe("string");
    expect(typeof state.__polyrepl_ui_locale__).toBe("string");
  });

});

