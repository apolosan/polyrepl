// tests/unit/polyrepl-tool-toggle.test.ts
//
// RF-189: `/polyrepl on|off|activate|deactivate` (bare, no language prefix) is
// the FIFTH subdomain of `/polyrepl`. It toggles whether the consolidated
// `polyrepl` tool itself is present in `getActiveTools()`. State persists in
// `.agent/polyrepl-state.json` under `__polyrepl_tool_active__` (default true).
// Aliases: `on`↔`activate`, `off`↔`deactivate`. The command is idempotent.
// The L3 lockout-prevention guard in `src/index.ts:before_agent_start` MUST
// auto-activate builtins + extensions when the tool is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { handleToolActivationSubcommand, } from "../../src/tools/builtin-toggle.js";
import { rememberToolActive, recallToolActive, } from "../../src/tools/polyrepl.js";
import { applyToolActivationGuard } from "../../src/index.js";
function makeMockApi(initialActive) {
    let active = [...initialActive];
    const setActiveTools = vi.fn((names) => {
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
describe("RF-189: /polyrepl on|off bare toggle", () => {
    let tmpDir;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-rf189-"));
    });
    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });
    // RF-189.1: /polyrepl off removes polyrepl from getActiveTools()
    it("RF-189.1: /polyrepl off removes polyrepl from getActiveTools()", () => {
        const api = makeMockApi(["polyrepl"]);
        const r = handleToolActivationSubcommand(["off"], api, tmpDir);
        expect(r).not.toBeNull();
        expect(r.changed).toBe(true);
        expect(api.setActiveTools).toHaveBeenCalledWith([]);
        expect(recallToolActive(tmpDir)).toBe(false);
    });
    // RF-189.2: /polyrepl on re-adds polyrepl
    it("RF-189.2: /polyrepl on re-adds polyrepl to getActiveTools()", () => {
        const api = makeMockApi([]);
        const r = handleToolActivationSubcommand(["on"], api, tmpDir);
        expect(r).not.toBeNull();
        expect(r.changed).toBe(true);
        expect(api.setActiveTools).toHaveBeenCalledWith(["polyrepl"]);
        expect(recallToolActive(tmpDir)).toBe(true);
    });
    // RF-189.3 (3A — minimal): when polyrepl is toggled, builtins and extensions
    // are NOT touched. The L3 lockout guard handles them in before_agent_start,
    // not here.
    it("RF-189.3: /polyrepl on does NOT touch builtins or extensions (3A minimal)", () => {
        const api = makeMockApi([]);
        handleToolActivationSubcommand(["on"], api, tmpDir);
        expect(api.setActiveTools).toHaveBeenCalledTimes(1);
        expect(api.setActiveTools).toHaveBeenCalledWith(["polyrepl"]);
        const allCalls = api.setActiveTools.mock.calls.flat();
        expect(allCalls).not.toContain("read");
        expect(allCalls).not.toContain("edit");
        expect(allCalls).not.toContain("bash");
        expect(allCalls).not.toContain("some-ext-tool");
    });
    // RF-189.4: L3 lockout-prevention guard — when __polyrepl_tool_active__=false,
    // before_agent_start MUST activate builtins + extensions.
    it("RF-189.4: applyToolActivationGuard with active=false activates builtins + extensions", () => {
        rememberToolActive(false, tmpDir);
        let active = [];
        const setActiveTools = vi.fn((names) => {
            active = [...names];
        });
        const api = {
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
        applyToolActivationGuard(api, tmpDir);
        const allCalls = setActiveTools.mock.calls.map((a) => a[0]);
        expect(allCalls.length).toBeGreaterThan(0);
        const lastCall = allCalls[allCalls.length - 1];
        expect(lastCall).toContain("read");
        expect(lastCall).toContain("edit");
        expect(lastCall).toContain("bash");
        expect(lastCall).toContain("some-ext-tool");
    });
    it("RF-189.4b: applyToolActivationGuard with active=true is a no-op", () => {
        rememberToolActive(true, tmpDir);
        const setActiveTools = vi.fn();
        const api = {
            getActiveTools: () => ["polyrepl"],
            getAllTools: () => [],
            setActiveTools,
        };
        applyToolActivationGuard(api, tmpDir);
        expect(setActiveTools).not.toHaveBeenCalled();
    });
    // RF-189.5: aliases
    it("RF-189.5: activate/deactivate are aliases for on/off", () => {
        const api1 = makeMockApi(["polyrepl"]);
        const r1 = handleToolActivationSubcommand(["deactivate"], api1, tmpDir);
        expect(r1).not.toBeNull();
        expect(r1.changed).toBe(true);
        expect(api1.setActiveTools).toHaveBeenCalledWith([]);
        const api2 = makeMockApi([]);
        const r2 = handleToolActivationSubcommand(["activate"], api2, tmpDir);
        expect(r2).not.toBeNull();
        expect(r2.changed).toBe(true);
        expect(api2.setActiveTools).toHaveBeenCalledWith(["polyrepl"]);
    });
    // RF-189.6: idempotency
    it("RF-189.6: /polyrepl off when already off is a no-op", () => {
        rememberToolActive(false, tmpDir);
        const setActiveTools = vi.fn();
        const api = {
            getActiveTools: () => [],
            getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "extension" } }],
            setActiveTools,
        };
        const r = handleToolActivationSubcommand(["off"], api, tmpDir);
        expect(r).not.toBeNull();
        expect(r.changed).toBe(false);
        expect(setActiveTools).not.toHaveBeenCalled();
    });
    it("RF-189.6b: /polyrepl on when already on is a no-op", () => {
        rememberToolActive(true, tmpDir);
        const setActiveTools = vi.fn();
        const api = {
            getActiveTools: () => ["polyrepl"],
            getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "extension" } }],
            setActiveTools,
        };
        const r = handleToolActivationSubcommand(["on"], api, tmpDir);
        expect(r).not.toBeNull();
        expect(r.changed).toBe(false);
        expect(setActiveTools).not.toHaveBeenCalled();
    });
});
