// RF-330-PANEL-8..11 / RNF-330-PANEL-1,7 — gate, command wiring and panel mutations.
//
// The panel is an ADDITIVE surface: every non-TUI path keeps the RF-330 text menu
// exactly as before, and every mutation reuses the existing persisted writers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import {
  createPolyreplPanelController,
  shouldOpenPolyreplPanel,
} from "../../src/tools/polyrepl-panel.js";
import { POLYREPL_VERSION, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
import { DEFAULT_REPL } from "../../src/tools/repl-toggle.js";

function makeApi(opts?: { active?: string[] }) {
  const active = opts?.active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
  const all = active.map((name) => ({
    name,
    sourceInfo: {
      source:
        name === "polyrepl" || name === "ext_other" || name.startsWith("ext_")
          ? "extension"
          : name.startsWith("mcp")
            ? "mcp"
            : "builtin",
    },
  }));
  const state = { active: [...active] };
  return {
    state,
    getActiveTools: vi.fn(() => [...state.active]),
    getAllTools: vi.fn(() => all),
    setActiveTools: vi.fn((names: string[]) => {
      state.active = [...names];
    }),
  };
}

let tmpDir: string;
let originalCwd: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-panel-gate-"));
  originalCwd = process.cwd();
  process.chdir(tmpDir);
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
  delete process.env.POLYREPL_JEV_ALL;
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
  delete process.env.POLYREPL_JEV_ALL;
});

function statePath(): string {
  return path.join(tmpDir, ".agent", "polyrepl-state.json");
}

function readState(): Record<string, unknown> {
  if (!fs.existsSync(statePath())) return {};
  return JSON.parse(fs.readFileSync(statePath(), "utf8")) as Record<string, unknown>;
}

type Captured = { factory?: (...args: unknown[]) => unknown; options?: Record<string, unknown> };

function makeTuiCtx(captured: Captured, opts?: { customThrows?: boolean }) {
  const notify = vi.fn();
  const custom = vi.fn(async (factory: unknown, options: unknown) => {
    captured.factory = factory as Captured["factory"];
    captured.options = options as Record<string, unknown>;
    if (opts?.customThrows) throw new Error("overlay unavailable");
  });
  return { ctx: { mode: "tui", cwd: tmpDir, ui: { notify, custom } }, notify, custom };
}

function makeHeadlessCtx() {
  const notify = vi.fn();
  return { ctx: { ui: { notify }, cwd: tmpDir }, notify };
}

/**
 * Registers the command against a full tool-registry stub (registerPolyreplCommand
 * receives the ExtensionAPI, so the handler needs getActiveTools/getAllTools too).
 */
function commandHandler(api: ReturnType<typeof makeApi> = makeApi()) {
  let handler: (args: string | undefined, ctx: unknown) => Promise<void> = async () => {};
  registerPolyreplCommand({
    registerCommand: (_name: string, def: { handler: typeof handler }) => {
      handler = def.handler;
    },
    getActiveTools: api.getActiveTools,
    getAllTools: api.getAllTools,
    setActiveTools: api.setActiveTools,
  } as never);
  return { handler, api };
}

describe("RF-330-PANEL-8: TUI gate", () => {
  it("RF-330-PANEL-8: opens only with TUI mode AND a callable ui.custom", () => {
    expect(shouldOpenPolyreplPanel(undefined)).toBe(false);
    expect(shouldOpenPolyreplPanel({})).toBe(false);
    expect(shouldOpenPolyreplPanel({ mode: "tui" })).toBe(false);
    expect(shouldOpenPolyreplPanel({ mode: "tui", ui: {} })).toBe(false);
    expect(shouldOpenPolyreplPanel({ mode: "tui", ui: { custom: 42 } })).toBe(false);
    expect(shouldOpenPolyreplPanel({ mode: "print", ui: { custom: () => {} } })).toBe(false);
    expect(shouldOpenPolyreplPanel({ mode: "tui", ui: { custom: () => {} } })).toBe(true);
  });

  it("RF-330-PANEL-8: bare /polyrepl in TUI mode opens the panel and does NOT notify", async () => {
    const captured: Captured = {};
    const { ctx, notify, custom } = makeTuiCtx(captured);
    const { handler } = commandHandler();
    await handler(undefined, ctx);
    expect(custom).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
    expect(typeof captured.factory).toBe("function");
  });

  it("RNF-330-PANEL-7: the overlay options match the /clm panel contract", async () => {
    const captured: Captured = {};
    const { ctx } = makeTuiCtx(captured);
    const { handler } = commandHandler();
    await handler(undefined, ctx);
    expect(captured.options).toMatchObject({
      overlay: true,
      overlayOptions: { anchor: "center", width: "90%", minWidth: 52, maxHeight: "85%", margin: 1 },
    });
  });

  it("RF-330-PANEL-8: a headless ctx keeps the single-notify text menu (RF-330 regression guard)", async () => {
    const { ctx, notify } = makeHeadlessCtx();
    const { handler } = commandHandler();
    await handler(undefined, ctx);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toContain(POLYREPL_VERSION);
  });

  it("RNF-330-PANEL-1: opening the panel never touches the active tool set", async () => {
    const captured: Captured = {};
    const { ctx } = makeTuiCtx(captured);
    const { handler, api } = commandHandler();
    await handler(undefined, ctx);
    expect(api.setActiveTools).not.toHaveBeenCalled();
  });
});

describe("RF-330-PANEL-9: /polyrepl panel [page]", () => {
  it("RF-330-PANEL-9: `/polyrepl panel` opens on the first page", async () => {
    const captured: Captured = {};
    const { ctx, notify, custom } = makeTuiCtx(captured);
    const { handler } = commandHandler();
    await handler("panel", ctx);
    expect(custom).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it("RF-330-PANEL-9: `/polyrepl panel settings` opens directly on that page", async () => {
    const captured: Captured = {};
    const { ctx } = makeTuiCtx(captured);
    const { handler } = commandHandler();
    await handler("panel settings", ctx);
    const factory = captured.factory as (
      tui: unknown,
      theme: unknown,
      kb: unknown,
      done: unknown,
    ) => { currentTab(): string };
    const component = factory(
      { terminal: { rows: 40, columns: 100 }, requestRender: () => {} },
      { fg: (_c: string, t: string) => t, bold: (t: string) => t },
      {},
      () => {},
    );
    expect(component.currentTab()).toBe("settings");
  });

  it("RF-330-PANEL-9: an unknown page warns with the usage line and opens nothing", async () => {
    const captured: Captured = {};
    const { ctx, notify, custom } = makeTuiCtx(captured);
    const { handler } = commandHandler();
    await handler("panel bogus", ctx);
    expect(custom).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toMatch(/panel/);
  });

  it("RF-330-PANEL-9: a headless ctx with `panel settings` falls back to the text menu", async () => {
    const { ctx, notify } = makeHeadlessCtx();
    const { handler } = commandHandler();
    await handler("panel settings", ctx);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toContain(POLYREPL_VERSION);
  });
});

describe("RF-330-PANEL-10: degradation", () => {
  it("RF-330-PANEL-10: when ui.custom throws, the text menu is notified instead", async () => {
    const captured: Captured = {};
    const { ctx, notify } = makeTuiCtx(captured, { customThrows: true });
    const { handler } = commandHandler();
    await handler(undefined, ctx);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toContain(POLYREPL_VERSION);
  });
});

describe("RF-330-PANEL-11: panel mutations persist through the existing writers", () => {
  it("RF-330-PANEL-11: toggling the learner flips __polyrepl_learning_active__ and back", () => {
    const api = makeApi();
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    expect(readState()["__polyrepl_learning_active__"]).toBeUndefined();
    controller.apply("toggle.learning", 0);
    expect(readState()["__polyrepl_learning_active__"]).toBe(true);
    controller.apply("toggle.learning", 0);
    expect(readState()["__polyrepl_learning_active__"]).toBe(false);
  });

  it("RF-330-PANEL-11: the top-k knob steps by ±1 and clamps to [1, 7]", () => {
    const api = makeApi();
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    controller.apply("knob.learning.topk", 1);
    expect(readState()["__polyrepl_learning_top_k__"]).toBe(4);
    for (let i = 0; i < 10; i += 1) controller.apply("knob.learning.topk", 1);
    expect(readState()["__polyrepl_learning_top_k__"]).toBe(7);
    for (let i = 0; i < 20; i += 1) controller.apply("knob.learning.topk", -1);
    expect(readState()["__polyrepl_learning_top_k__"]).toBe(1);
  });

  it("RF-330-PANEL-11: the min-samples knob clamps to [5, 500]", () => {
    const api = makeApi();
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    for (let i = 0; i < 30; i += 1) controller.apply("knob.learning.minsamples", -1);
    expect(readState()["__polyrepl_learning_min_samples__"]).toBe(5);
    for (let i = 0; i < 40; i += 1) controller.apply("knob.learning.minsamples", 1);
    expect(readState()["__polyrepl_learning_min_samples__"]).toBe(45);
  });

  it("RF-330-PANEL-11: the ranking-mode cycle alternates knn ↔ xmeans", () => {
    const api = makeApi();
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    controller.apply("knob.learning.mode", 0);
    expect(readState()["__polyrepl_learning_mode__"]).toBe("knn");
    controller.apply("knob.learning.mode", 0);
    expect(readState()["__polyrepl_learning_mode__"]).toBe("xmeans");
  });

  it("RF-330-PANEL-11: the locale cycle persists __polyrepl_ui_locale__", () => {
    const api = makeApi();
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    controller.apply("toggle.locale", 0);
    expect(readState()["__polyrepl_ui_locale__"]).toBe("pt-br");
    controller.apply("toggle.locale", 0);
    expect(readState()["__polyrepl_ui_locale__"]).toBe("en-us");
  });

  it("RF-330-PANEL-11: the REPL cycle persists the language hint and keeps polyrepl active", () => {
    const api = makeApi();
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    // RF-REPL-5 / RF-SH-025: the panel cycle covers every supported backend,
    // including Julia, Lisp and the POSIX shell backend (SHELL added 2026-10-15).
    // RF-140 (amended): the cycle starts from DEFAULT_REPL (SHREPL on Linux),
    // so the expected sequence is a rotation from it.
    const CHOICES = ["lua", "python", "js", "julia", "lisp", "shell"] as const;
    const start = CHOICES.indexOf(DEFAULT_REPL as (typeof CHOICES)[number]);
    const expected: readonly string[] = Array.from(
      { length: CHOICES.length },
      (_, i) => CHOICES[(start + 1 + i) % CHOICES.length]!,
    );
    for (const language of expected) {
      controller.apply("toggle.repl", 0);
      expect(readState()["__polyrepl_last_used_language__"]).toBe(language);
    }
    expect(api.state.active).toContain("polyrepl");
  });

  it("RF-330-PANEL-11: the builtin toggle removes and restores ONLY builtins", () => {
    const api = makeApi({ active: ["read", "bash", "polyrepl", "ext_a"] });
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    controller.apply("toggle.builtin", 0);
    expect(api.state.active).not.toContain("read");
    expect(api.state.active).toContain("polyrepl");
    expect(api.state.active).toContain("ext_a");
    controller.apply("toggle.builtin", 0);
    expect(api.state.active).toContain("read");
    expect(api.state.active).toContain("bash");
  });

  it("RF-330-PANEL-11: the extension toggle never removes the polyrepl tool (lockout guard)", () => {
    const api = makeApi({ active: ["read", "polyrepl", "ext_a", "mcp_x"] });
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    controller.apply("toggle.extension", 0);
    expect(api.state.active).toContain("polyrepl");
    expect(api.state.active).not.toContain("ext_a");
    controller.apply("toggle.extension", 0);
    expect(api.state.active).toContain("ext_a");
    expect(api.state.active).toContain("mcp_x");
  });

  it("RF-330-PANEL-11: the typesafeai toggle flips the kill-switch environment flag", () => {
    const api = makeApi();
    const env: NodeJS.ProcessEnv = {};
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir, env });
    controller.apply("toggle.typesafeai", 0);
    expect(env.POLYREPL_JEV_ALL).toBe("1");
    controller.apply("toggle.typesafeai", 0);
    expect(env.POLYREPL_JEV_ALL).toBeUndefined();
  });

  it("RF-330-PANEL-11: readout/command/unknown row ids are inert (no state written)", () => {
    const api = makeApi();
    const controller = createPolyreplPanelController({ api, projectRoot: tmpDir });
    for (const id of ["status.repl", "cmd.lua", "nope", ""]) {
      expect(() => controller.apply(id, 0)).not.toThrow();
    }
    expect(fs.existsSync(statePath())).toBe(false);
    expect(api.setActiveTools).not.toHaveBeenCalled();
  });
});
