import { describe, expect, it, vi } from "vitest";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
// RF-120/RF-121/RF-122/RNF-07: /polyrepl extension activate|on|deactivate|off.
// Handler tested against the real pi API surface (getActiveTools/getAllTools/setActiveTools).
function makeFakePi() {
    const active = ["read", "bash", "edit", "write", "grep", "polyrepl", "polyrepl", "mcp_outro"];
    const all = [...active.map((name) => ({ name, sourceInfo: { source: (name === "polyrepl" || name === "polyrepl") ? "extension" : name === "mcp_outro" ? "mcp" : "builtin" } }))];
    return {
        active,
        all,
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools: vi.fn((names) => {
            active.splice(0, active.length, ...names);
        }),
        notify: vi.fn(),
    };
}
function run(pi, args) {
    let handler = async () => { };
    const api = {
        registerCommand: (_name, def) => {
            handler = def.handler;
        },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    return handler(args, { ui: { notify: pi.notify } });
}
describe("/polyrepl extension toggle (RF-120, RF-121, RF-122)", () => {
    it("RF-120: deactivate removes other-extension tools, keeps polyrepl tools + built-ins", async () => {
        const pi = makeFakePi();
        await run(pi, "extension deactivate");
        const next = pi.setActiveTools.mock.calls[0][0];
        expect(next).not.toContain("mcp_outro");
        for (const keep of ["polyrepl", "polyrepl", "read", "bash"])
            expect(next).toContain(keep);
    });
    it("RF-120: 'extension off' is an alias of 'extension deactivate'", async () => {
        const pi = makeFakePi();
        await run(pi, "extension off");
        expect(pi.setActiveTools.mock.calls[0][0]).not.toContain("mcp_outro");
    });
    it("RF-121: activate restores other-extension tools", async () => {
        const pi = makeFakePi();
        await run(pi, "extension deactivate");
        pi.setActiveTools(["polyrepl", "polyrepl", "read", "bash", "edit", "write", "grep"]);
        await run(pi, "extension activate");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(next).toContain("mcp_outro");
    });
    it("RF-121: 'extension on' is an alias of 'extension activate'", async () => {
        const pi = makeFakePi();
        await run(pi, "extension deactivate");
        pi.setActiveTools(["polyrepl", "polyrepl", "read", "bash", "edit", "write", "grep"]);
        await run(pi, "extension on");
        expect(pi.setActiveTools.mock.calls.at(-1)[0]).toContain("mcp_outro");
    });
    it("RNF-07: deactivate is idempotent (2x == 1x)", async () => {
        const pi = makeFakePi();
        await run(pi, "extension deactivate");
        await run(pi, "extension deactivate");
        expect(pi.setActiveTools).toHaveBeenCalledTimes(1);
    });
    it("RF-122: invalid action notifies usage and does not touch setActiveTools", async () => {
        const pi = makeFakePi();
        await run(pi, "extension explode");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
        expect(pi.notify.mock.calls[0][0]).toMatch(/usage/i);
    });
});
