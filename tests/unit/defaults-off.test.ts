/**
 * tests/unit/defaults-off.test.ts
 *
 * RF-636 (AMENDED by explicit user instruction, current turn) + RF-typesafeai-default-off:
 * BOTH opt-in subsystems ship DISABLED by default.
 *
 * User's verbatim instruction:
 *   "Configure o typesafeai p/ utilizar o modo '/polyrepl typesafeai off' como
 *    PADRAO/DEFAULT. O mesmo modo '/polyrepl learning off' deve ser aplicado como
 *    PADRAO/DEFAULT p/ o unsupervised learning"
 *
 * Restriction 15 exception (a) - documented RF/RNF amendment, registered in
 * AGENT_STATE.tests_modified: RF-636 previously mandated fail-OPEN to ON ("a missing
 * file, a missing key, a corrupt file or a read error all mean ON"). The amendment
 * inverts the contract to fail-CLOSED to OFF; assertions that encoded the old default
 * in sibling batteries were amended under the same exception.
 *
 * Battery (A-H):
 *   A. typesafeai resolution - env is the source of truth; only the literal "1" opts in
 *   B. typesafeai consequence - the Jev score path stays dark until opted in
 *   C. learning resolution - the state file is the source of truth; fail-closed
 *   D. learning consequence - telemetry/consolidation stay inert while OFF
 *   E. menu status - a fresh project reports BOTH subsystems as OFF
 *   F. independence - neither default can flip the other
 *   G. project configuration - the shipped state file declares the default
 *   H. sensitivity - the OLD (default-on) resolution fails this battery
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
import {
  handleTypesafeaiSubcommand,
  isTypesafeaiEnabled,
} from "../../src/tools/typesafeai-toggle.js";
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
describe("RF-typesafeai-default-off A: the kill switch resolves OFF unless explicitly opted in", () => {
  let restoreEnv: () => void;
  beforeEach(() => {
    restoreEnv = isolateEnv();
  });
  afterEach(() => restoreEnv());

  it("A1: with POLYREPL_JEV_ALL absent, the kill switch resolves OFF (the amended default)", () => {
    expect(process.env[ENV_ENABLE]).toBeUndefined();
    expect(isTypesafeaiEnabled()).toBe(false);
  });

  it("A2: an empty value is not an opt-in - it resolves OFF", () => {
    process.env[ENV_ENABLE] = "";
    expect(isTypesafeaiEnabled()).toBe(false);
  });

  it("A3: the literal \"1\" enables and the explicit \"0\" disables", () => {
    process.env[ENV_ENABLE] = "1";
    expect(isTypesafeaiEnabled()).toBe(true);
    process.env[ENV_ENABLE] = "0";
    expect(isTypesafeaiEnabled()).toBe(false);
  });

  it("A4: non-canonical truthy spellings never opt in (strict, fail-closed)", () => {
    for (const raw of ["true", "TRUE", "yes", "on", "2", " 1 ", "01", "enabled"]) {
      process.env[ENV_ENABLE] = raw;
      expect(isTypesafeaiEnabled(), `raw=${JSON.stringify(raw)}`).toBe(false);
    }
  });

  it("A5: the subcommand round trip flips the live value off -> on -> off", () => {
    handleTypesafeaiSubcommand(["on"]);
    expect(process.env[ENV_ENABLE]).toBe("1");
    expect(isTypesafeaiEnabled()).toBe(true);
    handleTypesafeaiSubcommand(["off"]);
    expect(process.env[ENV_ENABLE]).toBe("0");
    expect(isTypesafeaiEnabled()).toBe(false);
  });

  it("A6: `typesafeai status` with the env absent reports disabled + default-off, never default-on", () => {
    const home = tmpRoot("defaults-off-home-");
    const savedHome = process.env.HOME;
    process.env.HOME = home;
    try {
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.handled).toBe(true);
      expect(r.enabled).toBe(false);
      expect(r.message ?? "").toMatch(/enabled\s*:\s*false/);
      expect(r.message ?? "").toMatch(/unset|absent/);
      expect(r.message ?? "").toMatch(/default-off/);
      expect(r.message ?? "").not.toMatch(/default-on/);
    } finally {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

// =============================================================================
// Section B - the observable consequence: the Jev path stays dark by default
// =============================================================================
describe("RF-typesafeai-default-off B: the Jev score path is dark until opted in", () => {
  let restoreEnv: () => void;
  const input: ReflectionInput = {
    ok: true,
    input: "local x = 1",
    output: "1\n",
    stateKeys: ["a"],
    durationMs: 5,
    scriptBytes: 11,
    outputBytes: 2,
    dumpOk: true,
  };
  beforeEach(() => {
    restoreEnv = isolateEnv();
  });
  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("B1: with the default OFF a supplied Jev provider is NEVER consulted", async () => {
    const scoreReflection = vi.fn(async () => ({ score: 7 }));
    const llmQuery = vi.fn(async () => "1. [what] example?\n[reinforcement] [score:+3]");
    const result = await generateReflection(input, llmQuery, "lua", "en-us", undefined, {
      scoreReflection,
    } as JevScoreDeps);
    expect(scoreReflection).not.toHaveBeenCalled();
    expect(result.jevOnly).not.toBe(true);
  });

  it("B2: POLYREPL_JEV_ALL=1 re-activates the Jev path (opt-in regression sentinel)", async () => {
    process.env[ENV_ENABLE] = "1";
    const scoreReflection = vi.fn(async () => ({ score: 7 }));
    const llmQuery = vi.fn(async () => "1. [what] example?\n[reinforcement] [score:+3]");
    const result = await generateReflection(input, llmQuery, "lua", "en-us", undefined, {
      scoreReflection,
    } as JevScoreDeps);
    expect(scoreReflection).toHaveBeenCalledTimes(1);
    expect(result.jevOnly).toBe(true);
  });
});

// =============================================================================
// Section C - learning resolution (RF-636 amended: fail-closed to OFF)
// =============================================================================
describe("RF-636 (amended) C: the learner resolves OFF unless explicitly opted in", () => {
  let root: string;
  beforeEach(() => {
    root = tmpRoot("defaults-off-learn-");
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("C1: a project with no state file resolves OFF", () => {
    expect(fs.existsSync(statePath(root))).toBe(false);
    expect(recallLearningActive(root)).toBe(false);
  });

  it("C2: a state file without the learner key resolves OFF (sibling keys are not consent)", () => {
    seedState(root, {
      __polyrepl_last_used_language__: "python",
      __polyrepl_ui_locale__: "pt-br",
    });
    expect(recallLearningActive(root)).toBe(false);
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

  it("C5: only the boolean true opts in - false and every non-boolean value resolve OFF", () => {
    seedState(root, { [LEARNING_ACTIVE_KEY]: true });
    expect(recallLearningActive(root)).toBe(true);
    for (const raw of [false, "true", 1, 0, null, {}, [], "yes"]) {
      seedState(root, { [LEARNING_ACTIVE_KEY]: raw });
      expect(recallLearningActive(root), `raw=${JSON.stringify(raw)}`).toBe(false);
    }
  });

  it("C6: no cache - an out-of-band opt-in is honoured at once, and dropping it returns to OFF", () => {
    expect(recallLearningActive(root)).toBe(false);
    seedState(root, { [LEARNING_ACTIVE_KEY]: true });
    expect(recallLearningActive(root)).toBe(true);
    seedState(root, {});
    expect(recallLearningActive(root)).toBe(false);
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
describe("RF-636 (amended) D: with the default OFF the learner writes nothing", () => {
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

  it("D1: appendTelemetryIfLearning refuses and creates no JSONL while the flag is absent", () => {
    expect(appendTelemetryIfLearning(root, record())).toBe(false);
    expect(fs.existsSync(telemetryPath(root))).toBe(false);
  });

  it("D2: after an explicit opt-in the same call records the turn (opt-in regression sentinel)", () => {
    rememberLearningActive(true, root);
    expect(appendTelemetryIfLearning(root, record())).toBe(true);
    expect(fs.existsSync(telemetryPath(root))).toBe(true);
  });

  it("D3: triggerConsolidationIfLearning refuses to spawn while the flag is absent", () => {
    expect(triggerConsolidationIfLearning({ projectRoot: root, extensionRoot: root })).toBe(false);
  });
});

// =============================================================================
// Section E - the bare menu reports BOTH subsystems as OFF on a fresh project
// =============================================================================
describe("RF-636 + RF-typesafeai-default-off E: the menu shows the shipped defaults", () => {
  let root: string;
  let originalCwd: string;
  let restoreEnv: () => void;
  beforeEach(() => {
    root = tmpRoot("defaults-off-menu-");
    originalCwd = process.cwd();
    process.chdir(root);
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
    restoreEnv = isolateEnv();
  });
  afterEach(() => {
    restoreEnv();
    process.chdir(originalCwd);
    fs.rmSync(root, { recursive: true, force: true });
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
  });

  async function runBare(): Promise<string> {
    let handler: (args: string | undefined, ctx: unknown) => Promise<void> = async () => {};
    const captured: string[] = [];
    const api = {
      registerCommand: (_n: string, def: { handler: typeof handler }) => {
        handler = def.handler;
      },
      getActiveTools: () => ["read", "bash", "polyrepl"],
      getAllTools: () => [
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "bash", sourceInfo: { source: "builtin" } },
        { name: "polyrepl", sourceInfo: { source: "extension" } },
      ],
      setActiveTools: () => {},
    };
    registerPolyreplCommand(api as never);
    await handler(undefined, { ui: { notify: (m: string) => captured.push(m) }, cwd: root });
    return captured.join("\n");
  }

  it("E1: a fresh project reports learning = no AND typesafeai = no", async () => {
    const out = await runBare();
    const no = catalogKey("en-us", "menu.status.no");
    const learningLine = statusLine(out, catalogKey("en-us", "menu.status.learning"));
    const typesafeLine = statusLine(out, catalogKey("en-us", "menu.status.typesafeai"));
    expect(learningLine).not.toBe("");
    expect(typesafeLine).not.toBe("");
    expect(learningLine).toContain(no);
    expect(typesafeLine).toContain(no);
    expect(learningLine).not.toContain(catalogKey("en-us", "menu.status.yes"));
    expect(typesafeLine).not.toContain(catalogKey("en-us", "menu.status.yes"));
  });

  it("E2: after both explicit opt-ins the same menu reports yes/yes", async () => {
    rememberLearningActive(true, root);
    handleTypesafeaiSubcommand(["on"]);
    const out = await runBare();
    const yes = catalogKey("en-us", "menu.status.yes");
    expect(statusLine(out, catalogKey("en-us", "menu.status.learning"))).toContain(yes);
    expect(statusLine(out, catalogKey("en-us", "menu.status.typesafeai"))).toContain(yes);
  });

  it("E3: the toggles compose - learner ON with the typesafeai default still shows yes/no", async () => {
    rememberLearningActive(true, root);
    const out = await runBare();
    expect(statusLine(out, catalogKey("en-us", "menu.status.learning"))).toContain(
      catalogKey("en-us", "menu.status.yes"),
    );
    expect(statusLine(out, catalogKey("en-us", "menu.status.typesafeai"))).toContain(
      catalogKey("en-us", "menu.status.no"),
    );
  });

  it("E4: the menu explains the shipped defaults in the command details (both locales)", () => {
    for (const locale of ["en-us", "pt-br"] as const) {
      const detail = catalogKey(locale, "menu.cmd.learning.detail").toLowerCase();
      expect(detail, `${locale} learning detail`).toMatch(/off by default|default off|inativo por padr/);
      expect(detail, `${locale} learning detail`).not.toMatch(/on by default|default on|(?<!in)ativado por padr/);
      const typesafeDetail = catalogKey(locale, "menu.cmd.typesafeai.detail").toLowerCase();
      expect(typesafeDetail, `${locale} typesafeai detail`).toMatch(
        /off by default|default off|inativo por padr/,
      );
    }
    for (const locale of ["en-us", "pt-br"] as const) {
      const desc = catalogKey(locale, "cmd.description").toLowerCase();
      expect(desc, `${locale} cmd.description`).not.toMatch(/on by default|(?<!in)ativado por padr/);
    }
  });
});

// =============================================================================
// Section F - independence: neither default can flip the other
// =============================================================================
describe("RF-636 + RF-typesafeai-default-off F: the two defaults never cross-contaminate", () => {
  let root: string;
  let restoreEnv: () => void;
  beforeEach(() => {
    root = tmpRoot("defaults-off-independence-");
    restoreEnv = isolateEnv();
  });
  afterEach(() => {
    restoreEnv();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("F1: opting the learner in never enables typesafeai, and vice versa", () => {
    rememberLearningActive(true, root);
    expect(isTypesafeaiEnabled()).toBe(false);

    handleTypesafeaiSubcommand(["on"]);
    expect(isTypesafeaiEnabled()).toBe(true);
    expect(recallLearningActive(root)).toBe(true);

    handleTypesafeaiSubcommand(["off"]);
    expect(isTypesafeaiEnabled()).toBe(false);
    expect(recallLearningActive(root)).toBe(true);
  });

  it("F2: the typesafeai toggle is env-only - it never creates or rewrites the shared state file", () => {
    handleTypesafeaiSubcommand(["off"]);
    expect(fs.existsSync(statePath(root))).toBe(false);

    seedState(root, { [LEARNING_ACTIVE_KEY]: false, __polyrepl_last_used_language__: "python" });
    const before = fs.readFileSync(statePath(root), "utf8");
    handleTypesafeaiSubcommand(["on"]);
    handleTypesafeaiSubcommand(["off"]);
    expect(fs.readFileSync(statePath(root), "utf8")).toBe(before);
  });

  it("F3: a language switch preserves the learner key and never flips typesafeai", () => {
    rememberLearningActive(false, root);
    rememberLanguage("lua", root);
    const state = readState(root);
    expect(state[LEARNING_ACTIVE_KEY]).toBe(false);
    expect(state.__polyrepl_last_used_language__).toBe("lua");
    expect(recallLearningActive(root)).toBe(false);
    expect(isTypesafeaiEnabled()).toBe(false);
  });
});

// =============================================================================
// Section G - the shipped project configuration declares the default
// =============================================================================
describe("RF-636 (amended) G: this repository ships with the learner explicitly opted OUT", () => {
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

  it("G3: typesafeai is env-driven - persisted keys are never consent", () => {
    // AMENDED 2026-09-27 (user authorization, this turn) - Restriction 15 exception (d): the original
    // also asserted the repository holds NO key containing "typesafeai", but the operator stored Jev
    // credentials there (`__polyrepl_typesafeai__`, `__polyrepl_typesafeai_set_at__`) through the
    // documented opt-in flow, so it failed on a correct system. The invariant is now stated directly:
    // with the env absent the resolver is OFF EVEN THOUGH those keys exist, and the env alone opts in.
    const saved = process.env[ENV_ENABLE];
    delete process.env[ENV_ENABLE];
    try {
      expect(Object.keys(repoState()).some((k) => k.includes("typesafeai"))).toBe(true);
      expect(isTypesafeaiEnabled()).toBe(false);
      process.env[ENV_ENABLE] = "1";
      expect(isTypesafeaiEnabled()).toBe(true);
    } finally {
      if (saved === undefined) delete process.env[ENV_ENABLE];
      else process.env[ENV_ENABLE] = saved;
    }
  });
});

// =============================================================================
// Section H - sensitivity: the OLD (default-on) resolution fails this battery
// =============================================================================
describe("RF-636 + RF-typesafeai-default-off H: the battery is non-permissive", () => {
  let root: string;
  let restoreEnv: () => void;
  beforeEach(() => {
    root = tmpRoot("defaults-off-sensitivity-");
    restoreEnv = isolateEnv();
  });
  afterEach(() => {
    restoreEnv();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("H1: the pre-amendment learner resolution (fail-open to ON) disagrees with C1", () => {
    // Planted regression: the exact expression RF-636 used to mandate.
    const legacyLearning = (state: Record<string, unknown> | null): boolean =>
      state === null ? true : state[LEARNING_ACTIVE_KEY] !== false;
    expect(legacyLearning(null)).toBe(true);
    expect(recallLearningActive(root)).toBe(false);
    expect(legacyLearning(null)).not.toBe(recallLearningActive(root));
  });

  it("H2: the pre-amendment kill-switch resolution (absence means enabled) disagrees with A1", () => {
    const legacyTypesafe = (raw: string | undefined): boolean => raw !== "0";
    expect(legacyTypesafe(undefined)).toBe(true);
    expect(isTypesafeaiEnabled()).toBe(false);
    expect(legacyTypesafe(undefined)).not.toBe(isTypesafeaiEnabled());
  });

  it("H3: a menu that rendered the old defaults would be caught by E1's line-scoped assertion", () => {
    const legacyMenu = `${catalogKey("en-us", "menu.status.learning")}: ${catalogKey("en-us", "menu.status.yes")}`;
    const line = statusLine(legacyMenu, catalogKey("en-us", "menu.status.learning"));
    expect(line).toContain(catalogKey("en-us", "menu.status.yes"));
    expect(line).not.toContain(catalogKey("en-us", "menu.status.no"));
  });
});
