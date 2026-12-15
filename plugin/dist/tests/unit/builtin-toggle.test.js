import { describe, expect, it, vi } from "vitest";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
// RF-110/RF-111/RF-112/RNF-07: /polyrepl builtin activate|on|deactivate|off.
// Handler tested against the real pi API (getActiveTools/getAllTools/setActiveTools
// simulated by capture — the contract under test is the TOGGLE LOGIC, not the stubs).
function makeFakePi(opts) {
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
describe("/polyrepl builtin toggle (RF-110, RF-111, RF-112)", () => {
    it("RF-110: deactivate disables ONLY builtins; extension and MCP remain (including polyrepl tools)", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin deactivate");
        expect(pi.setActiveTools).toHaveBeenCalledTimes(1);
        const next = pi.setActiveTools.mock.calls[0][0];
        expect(next.sort()).toEqual(["polyrepl", "mcp_outro", "polyrepl"].sort());
        expect(pi.notify.mock.calls[0][0]).toMatch(/deactivated/i);
    });
    it("RF-110: 'builtin off' is an alias of 'builtin deactivate'", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin off");
        const next = pi.setActiveTools.mock.calls[0][0];
        expect(next.sort()).toEqual(["polyrepl", "mcp_outro", "polyrepl"].sort());
    });
    it("RF-111: activate restores builtins preserving what was already active", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin deactivate");
        // user enables something own between deactivate/activate
        pi.setActiveTools(["polyrepl", "polyrepl", "mcp_outro", "mcp_extra"]);
        await run(pi, "builtin activate");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        for (const b of ["read", "bash", "edit", "write", "grep"])
            expect(next).toContain(b);
        for (const keep of ["polyrepl", "polyrepl", "mcp_outro", "mcp_extra"])
            expect(next).toContain(keep);
    });
    it("RF-111: 'builtin on' is an alias of 'builtin activate' (same result after deactivate)", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin deactivate");
        pi.setActiveTools(["polyrepl", "polyrepl", "mcp_outro", "mcp_extra"]);
        await run(pi, "builtin on");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        for (const b of ["read", "bash", "edit", "write", "grep"])
            expect(next).toContain(b);
        for (const keep of ["polyrepl", "polyrepl", "mcp_outro", "mcp_extra"])
            expect(next).toContain(keep);
    });
    it("RNF-07: deactivate is idempotent (2x == 1x)", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin deactivate");
        await run(pi, "builtin deactivate");
        const last = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(last.sort()).toEqual(["polyrepl", "mcp_outro", "polyrepl"].sort());
    });
    it("RNF-07: activate without prior deactivate is a safe no-op (notifies)", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin activate");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
        expect(pi.notify.mock.calls[0][0]).toMatch(/nothing to restore|already active/i);
    });
    it("RF-112: invalid args do not touch setActiveTools and report usage", async () => {
        const pi = makeFakePi();
        // NOTE: args undefined/empty are NOT invalid — they trigger the default (help + deactivate-all).
        // NOTE: bare `activate` is also valid under RF-189 (tool activation toggle), so we only test
        // the genuinely invalid `builtin explode` form here.
        await run(pi, "builtin explode");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
        expect(pi.notify.mock.calls[0][0]).toMatch(/usage/i);
    });
});
