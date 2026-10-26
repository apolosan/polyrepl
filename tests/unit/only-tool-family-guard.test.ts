// RF-ONLYTOOL-ANY-02 (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P2): when the onlyTool flag
// is ON, applyToolActivationGuard must keep the TARGET FAMILIES (builtins + extensions)
// active at every boundary — otherwise the mode promises dispatches it cannot perform
// (RC-1/RC-2 root cause). Activation is SESSION-ONLY: persisted user prefs are never
// rewritten. Kill-switch: POLYREPL_ONLYTOOL_AUTOACTIVATE=0 disables the override.
//
// RED-first (AGENTS.md Restriction 2): written before the guard change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { applyToolActivationGuard, type BuiltinToggleApi } from "../../src/tools/builtin-toggle.js";

function makeApi(initialActive: string[]): BuiltinToggleApi & {
  setActiveTools: ReturnType<typeof vi.fn>;
} {
  let active = [...initialActive];
  const setActiveTools = vi.fn((names: string[]) => {
    active = [...names];
  });
  return {
    getActiveTools: () => active,
    getAllTools: () => [
      { name: "polyrepl", sourceInfo: { source: "extension" } },
      { name: "read", sourceInfo: { source: "builtin" } },
      { name: "edit", sourceInfo: { source: "builtin" } },
      { name: "bash", sourceInfo: { source: "builtin" } },
      { name: "some-ext-tool", sourceInfo: { source: "extension" } },
    ],
    setActiveTools,
  };
}

function writeState(root: string, data: Record<string, unknown>): void {
  fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
  fs.writeFileSync(path.join(root, ".agent", "polyrepl-state.json"), JSON.stringify(data));
}

function readState(root: string): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.join(root, ".agent", "polyrepl-state.json"), "utf8"),
  ) as Record<string, unknown>;
}

describe("RF-ONLYTOOL-ANY-02: onlyTool ON forces the target families active (session-only)", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-onlytool-guard-"));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it("RF-ANY-02a: flag ON with prefs off/absent → both families activated at the boundary", () => {
    writeState(root, { __polyrepl_only_tool__: true, __polyrepl_extension_user_pref__: false });
    const api = makeApi(["polyrepl"]);
    applyToolActivationGuard(api, root);
    const active = api.getActiveTools();
    expect(active).toContain("read"); // builtin family
    expect(active).toContain("some-ext-tool"); // extension family
  });

  it("RF-ANY-02b: the override also applies at a session reset (ignoreBuiltinOptIn boundary)", () => {
    writeState(root, { __polyrepl_only_tool__: true, __polyrepl_builtin_user_pref__: false });
    const api = makeApi(["polyrepl"]);
    applyToolActivationGuard(api, root, { ignoreBuiltinOptIn: true });
    expect(api.getActiveTools()).toContain("read");
  });

  it("RF-ANY-02c: prefs on disk are NEVER rewritten by the activation (session-only)", () => {
    writeState(root, {
      __polyrepl_only_tool__: true,
      __polyrepl_builtin_user_pref__: false,
      __polyrepl_extension_user_pref__: false,
    });
    const api = makeApi(["polyrepl"]);
    applyToolActivationGuard(api, root);
    expect(api.getActiveTools()).toContain("read");
    const state = readState(root);
    expect(state.__polyrepl_builtin_user_pref__).toBe(false);
    expect(state.__polyrepl_extension_user_pref__).toBe(false);
  });

  it("RF-ANY-02d: kill-switch POLYREPL_ONLYTOOL_AUTOACTIVATE=0 restores the pref-driven behavior", () => {
    vi.stubEnv("POLYREPL_ONLYTOOL_AUTOACTIVATE", "0");
    writeState(root, {
      __polyrepl_only_tool__: true,
      __polyrepl_extension_user_pref__: false,
    });
    const api = makeApi(["polyrepl"]);
    applyToolActivationGuard(api, root);
    const active = api.getActiveTools();
    expect(active).not.toContain("some-ext-tool"); // pref honoured again
    expect(active).not.toContain("read"); // no auto-activation without pref
  });

  it("RF-ANY-02e: flag OFF keeps the pre-existing pref-driven behavior (regression guard)", () => {
    writeState(root, {
      __polyrepl_only_tool__: false,
      __polyrepl_extension_user_pref__: false,
    });
    const api = makeApi(["polyrepl", "some-ext-tool"]);
    applyToolActivationGuard(api, root);
    const active = api.getActiveTools();
    expect(active).not.toContain("some-ext-tool"); // pref false → deactivated
    expect(active).not.toContain("read"); // pref absent → no-op for builtins
  });
});
