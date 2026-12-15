// RF-OC-SHIM-01..02: the ExtensionAPI shim is host-neutral; each host declares its own
// built-in tool family (OpenCode ids measured on 2.4.2), so `/polyrepl builtin` toggles the
// tools the running host really has.
import { describe, expect, it } from "vitest";
import { createPiShim, CC_BUILTIN_TOOLS } from "../../../src/claude/pi-shim.js";
import { OPENCODE_BUILTIN_TOOLS } from "../../../src/opencode/plugin.js";
const base = { projectRoot: "/nonexistent", sessionId: () => "s", registry: null, model: undefined };
const sourceOf = (shim, name) => shim.api.getAllTools().find((t) => t.name === name)?.sourceInfo.source;
describe("RF-OC-SHIM: host-declared built-in family", () => {
    it("RF-OC-SHIM-01: with OpenCode built-ins, `read`/`shell`/`edit` are the builtin family and Claude Code names are absent", () => {
        const shim = createPiShim({ ...base, builtinTools: OPENCODE_BUILTIN_TOOLS });
        for (const n of ["read", "shell", "edit", "write", "grep", "glob", "webfetch"])
            expect(sourceOf(shim, n), n).toBe("builtin");
        for (const n of CC_BUILTIN_TOOLS)
            expect(sourceOf(shim, n), n).toBeUndefined();
    });
    it("RF-OC-SHIM-01b: deactivating the builtin family makes an OpenCode built-in inactive while unknown host tools stay active", () => {
        const shim = createPiShim({ ...base, builtinTools: OPENCODE_BUILTIN_TOOLS });
        shim.api.registerTool({ name: "polyrepl", execute: async () => ({}) });
        shim.api.setActiveTools(["polyrepl"]);
        expect(shim.isActive("read")).toBe(false);
        expect(shim.isActive("shell")).toBe(false);
        expect(shim.isActive("polyrepl")).toBe(true);
        expect(shim.isActive("some_host_infra_tool")).toBe(true);
    });
    it("RF-OC-SHIM-02: without the option the Claude Code family is kept (Claude host unchanged)", () => {
        const shim = createPiShim(base);
        for (const n of CC_BUILTIN_TOOLS)
            expect(sourceOf(shim, n), n).toBe("builtin");
        expect(sourceOf(shim, "read")).toBeUndefined();
    });
    it("RF-OC-SHIM-02b: the OpenCode family excludes the host's infrastructure tools (subagent, question, skill) like Claude Code's Task/Skill", () => {
        for (const n of ["subagent", "question", "skill"])
            expect(OPENCODE_BUILTIN_TOOLS, n).not.toContain(n);
    });
});
