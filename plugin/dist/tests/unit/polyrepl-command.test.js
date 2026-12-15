import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { recallLanguage } from "../../src/tools/polyrepl.js";
// RF-1xx: /polyrepl meta-command — four subdomains (lua/python/extension/builtin)
// with on/off aliases and auto-exclusive REPL switching.
function makeFakePi(opts) {
    const active = opts?.active ?? ["read", "bash", "edit", "write", "grep", "polyrepl", "polyrepl", "mcp_outro"];
    const all = active.map((name) => ({
        name,
        sourceInfo: {
            source: name === "polyrepl" || name === "polyrepl" ? "extension" :
                name === "mcp_outro" ? "mcp" :
                    "builtin",
        },
    }));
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
// RF-185 tests write the persisted hint — keep them away from the real repo
// .agent/polyrepl-state.json by running every test in this file from a tmpDir.
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cmd-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
function run(pi, args) {
    let handler = async () => { };
    const api = {
        registerCommand: (_name, def) => { handler = def.handler; },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    return handler(args, { ui: { notify: pi.notify } });
}
describe("/polyrepl — lua subdomain (RF-100, RF-101, RF-102)", () => {
    it("RF-100 (RF-99): 'lua activate' adds polyrepl to active set if missing", async () => {
        const pi = makeFakePi({ active: ["read", "bash", "mcp_outro"] }); // polyrepl NOT in active
        await run(pi, "lua activate");
        const last = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(last).toContain("polyrepl");
        expect(pi.notify.mock.calls.at(-1)[0]).toBe("LUAREPL selected");
    });
    it("RF-100 (RF-99): 'lua on' is an alias of 'lua activate'", async () => {
        const pi = makeFakePi({ active: ["read", "bash", "mcp_outro"] }); // polyrepl NOT in active
        await run(pi, "lua on");
        expect(pi.setActiveTools.mock.calls.at(-1)[0]).toContain("polyrepl");
    });
    it("RF-185 (supersedes RF-101): 'lua deactivate' auto-switches to python — polyrepl stays active", async () => {
        const pi = makeFakePi();
        await run(pi, "lua deactivate");
        // auto-exclusive: off = complement ON; the shared tool is NEVER deactivated.
        expect(pi.getActiveTools()).toContain("polyrepl");
        expect(recallLanguage()).toBe("python");
        expect(pi.notify.mock.calls.at(-1)[0]).toBe("PYREPL selected");
    });
    it("RF-185 (supersedes RF-101): 'lua off' is an alias of 'lua deactivate'", async () => {
        const pi = makeFakePi();
        await run(pi, "lua off");
        expect(pi.getActiveTools()).toContain("polyrepl");
        expect(recallLanguage()).toBe("python");
    });
    it("RF-102 (RF-99): 'lua activate' is a no-op when polyrepl is already active", async () => {
        // RF-99: when polyrepl is already in the active set, "lua activate" must be a
        // pure no-op on the active-tools SET (polyrepl stays, no other tool removed)
        // and a changed=false notify. RF-LIVE-SWITCH: setActiveTools IS still called
        // once with the SAME list as a cache-flush signal so any internal pi state
        // (e.g. model toolset view) is invalidated and live routing picks up the
        // new hint on the next execute().
        const pi = makeFakePi({ active: ["read", "bash", "polyrepl"] });
        await run(pi, "lua activate");
        expect(pi.setActiveTools.mock.calls.length, "cache-flush must call setActiveTools once").toBe(1);
        const reApplied = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(reApplied, "active set must be unchanged (cache-flush only)").toEqual(["read", "bash", "polyrepl"]);
    });
});
describe("/polyrepl — python subdomain (RF-103, RF-104, RF-105)", () => {
    it("RF-103 (RF-99): 'python activate' adds polyrepl to active set if missing", async () => {
        // RF-99 consolidation: "python activate" primes the auto-detect default to python
        // and ensures polyrepl is in the active set.
        const pi = makeFakePi({ active: ["read", "bash", "mcp_outro"] }); // polyrepl NOT in active
        await run(pi, "python activate");
        const last = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(last).toContain("polyrepl");
    });
    it("RF-103 (RF-99): 'python on' is an alias of 'python activate'", async () => {
        const pi = makeFakePi({ active: ["read", "bash", "mcp_outro"] }); // polyrepl NOT in active
        await run(pi, "python on");
        expect(pi.setActiveTools.mock.calls.at(-1)[0]).toContain("polyrepl");
    });
    it("RF-185 (supersedes RF-104): 'python deactivate' auto-switches to lua — polyrepl stays active", async () => {
        const pi = makeFakePi();
        await run(pi, "python deactivate");
        expect(pi.getActiveTools()).toContain("polyrepl");
        expect(recallLanguage()).toBe("lua");
        expect(pi.notify.mock.calls.at(-1)[0]).toBe("LUAREPL selected");
    });
    it("RF-185 (supersedes RF-104): 'python off' is an alias of 'python deactivate'", async () => {
        const pi = makeFakePi();
        await run(pi, "python off");
        expect(pi.getActiveTools()).toContain("polyrepl");
        expect(recallLanguage()).toBe("lua");
    });
    it("RF-105 (RF-99): 'python activate' is a no-op when polyrepl is already active", async () => {
        // RF-99: same as RF-102 but for python — pure no-op on the active-tools SET.
        // RF-LIVE-SWITCH: setActiveTools IS still called once with the SAME list as
        // a cache-flush signal so the new persisted hint is reflected on the next
        // execute() call without requiring pi to restart.
        const pi = makeFakePi({ active: ["read", "bash", "polyrepl"] });
        await run(pi, "python activate");
        expect(pi.setActiveTools.mock.calls.length, "cache-flush must call setActiveTools once").toBe(1);
        const reApplied = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(reApplied, "active set must be unchanged (cache-flush only)").toEqual(["read", "bash", "polyrepl"]);
    });
});
describe("/polyrepl — builtin subdomain (RF-110, RF-111, RF-112)", () => {
    it("RF-110: 'builtin deactivate' removes builtins, keeps polyrepl+mcp", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin deactivate");
        const next = pi.setActiveTools.mock.calls[0][0];
        expect(next.sort()).toEqual(["polyrepl", "mcp_outro", "polyrepl"].sort());
    });
    it("RF-110: 'builtin off' is an alias of 'builtin deactivate'", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin off");
        const next = pi.setActiveTools.mock.calls[0][0];
        expect(next.sort()).toEqual(["polyrepl", "mcp_outro", "polyrepl"].sort());
    });
    it("RF-111: 'builtin activate' restores builtins preserving current selection", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin deactivate");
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
});
describe("/polyrepl — extension subdomain (RF-120, RF-121, RF-122)", () => {
    it("RF-120: 'extension deactivate' removes other-extension tools, keeps polyrepl+builtins", async () => {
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
    it("RF-121: 'extension activate' restores other-extension tools", async () => {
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
});
describe("/polyrepl — default + invalid (RF-130, RF-131)", () => {
    it("RF-906 + RF-330: empty args renders the pure MENU (no setActiveTools side-effect)", async () => {
        // RF-130 legacy behavior REMOVED 2026-09-05: bare /polyrepl used to apply
        // a "deactivate everything except polyrepl" side-effect. The user's
        // verbatim request (this turn) explicitly contradicts that legacy:
        //   "não consigo manter /polyrepl builtin off JUNTO com /polyrepl extension
        //    off... quando /polyrepl on, eu posso ter a opção de desativar AMBOS
        //    builtin e extension"
        // The bare command is now a pure status display (RF-906). The RF-12
        // invariant (builtins off by default at every agent turn) is enforced by
        // session_start + before_agent_start hooks in src/index.ts, NOT by the
        // bare command.
        const pi = makeFakePi();
        const before = [...pi.getActiveTools()];
        await run(pi, undefined);
        // Exactly ONE notify call carrying the menu (no side-effects toast).
        expect(pi.notify).toHaveBeenCalledTimes(1);
        const first = pi.notify.mock.calls[0][0];
        expect(first).toMatch(/polyrepl/i);
        // The active set MUST NOT have been touched by the bare command.
        expect(pi.setActiveTools).not.toHaveBeenCalled();
        expect(pi.getActiveTools()).toEqual(before);
    });
    it("RF-131: unknown subcommand notifies usage and does not touch setActiveTools", async () => {
        const pi = makeFakePi();
        await run(pi, "explode activate");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
        expect(pi.notify.mock.calls[0][0]).toMatch(/usage/i);
    });
    it("RF-131: 'lua' without action notifies usage", async () => {
        const pi = makeFakePi();
        await run(pi, "lua");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
        expect(pi.notify.mock.calls[0][0]).toMatch(/usage/i);
    });
});
