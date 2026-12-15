// tests/integration/clm/extension-wiring.test.ts
// RF-W-CLM-* + RNF-W-CLM-*: verify the pi-clm port is actually wired into the
// polyrepl extension at runtime — not only exercised by isolated unit tests.
//
// RED-first. After this test is added, the implementation in src/index.ts must
// call installClmExtension(pi) (gated on isClmEnabled()) so that the three
// CLM tools and the /polyrepl clm command are registered with pi.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import polyreplExtension from "../../../src/index.js";
import { resetClmProviderCacheForTests } from "../../../src/clm/provider.js";
import { assumePiClmAbsent, cleanupPiClmAbsent } from "../../helpers/clm-absent.js";
afterEach(() => {
    delete process.env.POLYREPL_CLM;
    delete process.env.POLYREPL_CLM_PROVIDER;
    resetClmProviderCacheForTests();
});
// -----------------------------------------------------------------------------
// Mock that tracks every registerTool / registerCommand / on call so the test
// can assert what polyreplExtension actually wired in. Unlike makeFakePi in
// runtime-wiring.test.ts, this one records the command names so we can prove
// the /polyrepl clm command is registered.
// -----------------------------------------------------------------------------
function makeSpyPi() {
    const tools = [];
    const commands = [];
    const hooks = new Map();
    const pi = {
        registerTool: (t) => { tools.push({ name: t.name }); },
        registerCommand: (name) => { commands.push(name); },
        on: (event, handler) => {
            const arr = hooks.get(event) ?? [];
            arr.push(handler);
            hooks.set(event, arr);
        },
        // Minimal session_start surface for the inline CLM rehydration hook.
        sessionManager: { getBranch: () => [] },
        // The session_start hook in src/index.ts calls deactivateBuiltins(pi);
        // provide the minimum surface it needs.
        getActiveTools: () => tools.map((t) => t.name),
        getAllTools: () => tools.map((name) => ({ name, sourceInfo: { source: "extension" } })),
        setActiveTools: (_names) => undefined,
    };
    return { pi, tools, commands, hooks };
}
describe("RF-W-CLM: installClmExtension is wired into polyreplExtension", () => {
    // RF-CLMP-01/D2: these cases assert the "polyrepl owns the CLM domain" path, so
    // the machine is made to look like a pi WITHOUT pi-clm installed (the agent
    // directory points at an empty temp dir) and the provider is pinned explicitly.
    beforeEach(() => {
        assumePiClmAbsent();
        process.env.POLYREPL_CLM_PROVIDER = "polyrepl";
        resetClmProviderCacheForTests();
    });
    afterEach(() => cleanupPiClmAbsent());
    it("RF-W-CLM-1: registers live_context_annotate tool when CLM is ON", () => {
        const spy = makeSpyPi();
        polyreplExtension(spy.pi);
        expect(spy.tools.map((t) => t.name)).toContain("live_context_annotate");
    });
    it("RF-W-CLM-2: registers live_context_recall tool when CLM is ON", () => {
        const spy = makeSpyPi();
        polyreplExtension(spy.pi);
        expect(spy.tools.map((t) => t.name)).toContain("live_context_recall");
    });
    it("RF-W-CLM-3: registers the /polyrepl clm command when CLM is ON", () => {
        const spy = makeSpyPi();
        polyreplExtension(spy.pi);
        expect(spy.commands).toContain("clm");
    });
    it("RNF-W-CLM-1: live_context tool is registered exactly once (no double-registration)", () => {
        const spy = makeSpyPi();
        polyreplExtension(spy.pi);
        const lcRegistrations = spy.tools.filter((t) => t.name === "live_context");
        expect(lcRegistrations.length).toBe(1);
    });
    it("RNF-W-CLM-2: all three CLM tools + the clm command are present when CLM is ON", () => {
        const spy = makeSpyPi();
        polyreplExtension(spy.pi);
        const toolNames = spy.tools.map((t) => t.name);
        expect(toolNames).toEqual(expect.arrayContaining([
            "live_context",
            "live_context_annotate",
            "live_context_recall",
        ]));
        expect(spy.commands).toContain("clm");
    });
});
describe("RF-W-CLM: installClmExtension is gated on isClmEnabled()", () => {
    it("does NOT register live_context_annotate / live_context_recall / clm when POLYREPL_CLM=off", () => {
        process.env.POLYREPL_CLM = "off";
        const spy = makeSpyPi();
        polyreplExtension(spy.pi);
        const toolNames = spy.tools.map((t) => t.name);
        expect(toolNames).not.toContain("live_context_annotate");
        expect(toolNames).not.toContain("live_context_recall");
        expect(spy.commands).not.toContain("clm");
    });
    it("does NOT register live_context when POLYREPL_CLM=off (existing RF-W1 contract preserved)", () => {
        process.env.POLYREPL_CLM = "off";
        const spy = makeSpyPi();
        polyreplExtension(spy.pi);
        const toolNames = spy.tools.map((t) => t.name);
        expect(toolNames).not.toContain("live_context");
    });
});
// -----------------------------------------------------------------------------
// RF-CLMP-I: the CLM domain has a single owner. When the external pi-clm
// extension owns it, polyrepl registers NOTHING CLM-related (its live_context*
// tools would collide with pi-clm's and the pi loader would exit 1).
// -----------------------------------------------------------------------------
describe("RF-CLMP-I: pi-clm owns the CLM domain", () => {
    let cwd;
    let originalCwd;
    beforeEach(() => {
        cwd = fs.mkdtempSync(path.join(os.tmpdir(), "clm-provider-"));
        originalCwd = process.cwd();
        process.chdir(cwd);
        assumePiClmAbsent();
    });
    afterEach(() => {
        process.chdir(originalCwd);
        fs.rmSync(cwd, { recursive: true, force: true });
        cleanupPiClmAbsent();
        delete process.env.POLYREPL_CLM_PROVIDER;
        resetClmProviderCacheForTests();
    });
    function makeHandlerPi() {
        const tools = [];
        const commands = [];
        const handlers = new Map();
        const hooks = new Map();
        const pi = {
            registerTool: (t) => { tools.push({ name: t.name }); },
            registerCommand: (name, def) => {
                commands.push(name);
                handlers.set(name, def.handler);
            },
            on: (event, handler) => {
                const arr = hooks.get(event) ?? [];
                arr.push(handler);
                hooks.set(event, arr);
            },
            sessionManager: { getBranch: () => [] },
            getActiveTools: () => tools.map((t) => t.name),
            getAllTools: () => tools.map((t) => ({ name: t.name, sourceInfo: { source: "extension" } })),
            setActiveTools: (_names) => undefined,
        };
        return { pi, tools, commands, hooks, handlers };
    }
    it("RF-CLMP-I.1: no live_context* tool is registered when pi-clm owns the domain", () => {
        process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
        resetClmProviderCacheForTests();
        const { pi, tools } = makeHandlerPi();
        polyreplExtension(pi);
        expect(tools.map((t) => t.name).filter((n) => n.startsWith("live_context"))).toEqual([]);
    });
    it("RF-CLMP-I.2: the CLM command is not registered when pi-clm owns the domain", () => {
        process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
        resetClmProviderCacheForTests();
        const { pi, commands } = makeHandlerPi();
        polyreplExtension(pi);
        expect(commands).not.toContain("clm");
        expect(commands).toContain("polyrepl");
    });
    it("RF-CLMP-I.3: the CLM hooks are not installed when pi-clm owns the domain", () => {
        process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
        resetClmProviderCacheForTests();
        const { pi, hooks } = makeHandlerPi();
        polyreplExtension(pi);
        // "context", "session_before_compact" and "session_end" are CLM-exclusive.
        expect(hooks.get("context")).toBeUndefined();
        expect(hooks.get("session_before_compact")).toBeUndefined();
        expect(hooks.get("session_end")).toBeUndefined();
    });
    it("RF-CLMP-I.4: /polyrepl clm stays registered and reports the delegation", async () => {
        process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
        resetClmProviderCacheForTests();
        const { pi, handlers } = makeHandlerPi();
        polyreplExtension(pi);
        const notifications = [];
        const handler = handlers.get("polyrepl");
        expect(handler, "the /polyrepl command must stay registered").toBeDefined();
        await handler("clm status", { ui: { notify: (m) => notifications.push(m) } });
        expect(notifications.join("\n")).toMatch(/pi-clm/);
        expect(notifications.join("\n")).toMatch(/delegat/i);
    });
    it("RF-CLMP-I.5: with polyrepl owning the domain the CLM tools, command and hooks ARE registered", () => {
        process.env.POLYREPL_CLM_PROVIDER = "polyrepl";
        resetClmProviderCacheForTests();
        const { pi, tools, commands, hooks } = makeHandlerPi();
        polyreplExtension(pi);
        const names = tools.map((t) => t.name);
        expect(names).toContain("live_context");
        expect(names).toContain("live_context_annotate");
        expect(names).toContain("live_context_recall");
        expect(commands).toContain("clm");
        expect(hooks.get("context")).toBeDefined();
        expect(hooks.get("session_before_compact")).toBeDefined();
        expect(hooks.get("session_end")).toBeDefined();
    });
});
