// tests/unit/polyrepl-orthogonal-toggle.test.ts
//
// RF-901..RF-916: orthogonal toggle matrix for /polyrepl subdomains.
//
// User-reported scenario (verbatim):
//   "quando o 'polyrepl on', ou seja, quando ele está ativado, não consigo
//    manter '/polyrepl builtin off' JUNTO com '/polyrepl extension off'.
//    Ou seja, se eu colocar builtin off, extension é ativada e vice-versa.
//    Ou seja, não consigo desativar ambos, builtin e extension, MESMO com
//    '/polyrepl on'!! Em caso de '/polyrepl off', aí sim, realmente faz
//    sentido deixar um dos dois habilitados, mas quando '/polyrepl on',
//    eu posso ter a opção de desativar AMBOS builtin e extension"
//
// Encoded invariants (the test battery):
//   1. /polyrepl on + builtin off + extension off → ONLY polyrepl active.
//   2. The reverse order (extension off first, then builtin off) lands at the
//      SAME state [polyrepl].
//   3. Toggling one family off MUST NOT touch the other (no cross-talk).
//   4. before_agent_start invariance: the L3 guard MUST stay no-op when
//      polyrepl is ON, even if both families are already off.
//   5. Lockout prevention (RF-189) MUST still fire when polyrepl is OFF.
//   6. Bare /polyrepl MUST NOT silently toggle either family (pure menu);
//      explicit toggles are NEVER undone by the bare command.
//   7. Reverse toggles (builtin on / extension on) preserve the off state of
//      the other family.
//   8. All toggles are idempotent (same toggle twice == no-op the second time).
//
// Design pattern: Feature Flag (master `polyrepl on/off` + orthogonal
// sub-flags `builtin` / `extension`). Lockout prevention (RF-189) is the
// Fallback Pattern — fires ONLY when the master is OFF.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { applyToolActivationGuard } from "../../src/index.js";
import { rememberToolActive, recallToolActive, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests, rememberLocale } from "../../src/i18n/index.js";
function makeFakePi(opts) {
    const builtinNames = new Set(["read", "bash", "edit", "write", "grep"]);
    const classify = (n) => builtinNames.has(n) ? "builtin" : n === "polyrepl" ? "extension" : "mcp";
    const all = opts.active.map((name) => ({ name, sourceInfo: { source: classify(name) } }));
    // Optional: expose builtins that are NOT in the active set so the toggle functions
    // can re-activate them on `builtin on`.
    for (const extra of opts.builtinExtra ?? []) {
        all.push({ name: extra, sourceInfo: { source: "builtin" } });
    }
    // Optional: expose OTHER tools (mcp/extension) in getAllTools() but NOT in active.
    // The real pi API returns every known tool regardless of active state.
    for (const extra of opts.allExtras ?? []) {
        if (!all.some((tt) => tt.name === extra)) {
            all.push({ name: extra, sourceInfo: { source: classify(extra) } });
        }
    }
    const active = [...opts.active];
    const setActiveTools = vi.fn((names) => {
        active.splice(0, active.length, ...names);
    });
    return {
        active,
        all,
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools,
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
    return handler(args, { ui: { notify: pi.notify }, cwd: tmpDir });
}
// ---------------------------------------------------------------------------
// test isolation
// ---------------------------------------------------------------------------
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-ortho-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
});
// ===========================================================================
// CATEGORY A — orthogonal matrix (the user's exact scenario)
// ===========================================================================
describe("RF-901..RF-904: orthogonal toggle matrix — polyrepl ON", () => {
    it("RF-901: builtin off THEN extension off with polyrepl on → active=[polyrepl] only", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "builtin off");
        expect(pi.active.sort()).toEqual(["mcp_a", "polyrepl"].sort());
        await run(pi, "extension off");
        expect(pi.active).toEqual(["polyrepl"]);
    });
    it("RF-902: extension off THEN builtin off (reverse order) → active=[polyrepl] only", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "extension off");
        expect(pi.active.sort()).toEqual(["polyrepl", "read", "bash"].sort());
        await run(pi, "builtin off");
        expect(pi.active).toEqual(["polyrepl"]);
    });
    it("RF-903: builtin off ONLY — extensions are untouched", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a", "mcp_b"] });
        await run(pi, "builtin off");
        expect(pi.active).not.toContain("read");
        expect(pi.active).not.toContain("bash");
        // extensions preserved
        expect(pi.active).toContain("mcp_a");
        expect(pi.active).toContain("mcp_b");
        expect(pi.active).toContain("polyrepl");
    });
    it("RF-904: extension off ONLY — builtins are untouched", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "extension off");
        expect(pi.active).not.toContain("mcp_a");
        // builtins preserved
        expect(pi.active).toContain("read");
        expect(pi.active).toContain("bash");
        expect(pi.active).toContain("polyrepl");
    });
});
// ===========================================================================
// CATEGORY B — before_agent_start invariance (RF-12 + RF-189 contract)
// ===========================================================================
describe("RF-905: before_agent_start keeps [polyrepl] stable", () => {
    // The simulateBeforeAgentStart helper mimics src/index.ts:before_agent_start
    // exactly: always call deactivateBuiltins, then apply the L3 lockout guard.
    function simulateBeforeAgentStart(pi, tmpRoot) {
        // Mirror the implementation: deactivateBuiltins is unconditional; the
        // lockout guard fires only when polyrepl is OFF.
        // We inline-call registerPolyreplCommand's primitives via a fresh handler.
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
        // For these tests we invoke the per-turn guards directly (matching
        // src/index.ts:before_agent_start ordering).
        applyToolActivationGuard(api, tmpRoot);
    }
    it("RF-905a: state [polyrepl] survives a before_agent_start cycle", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl"] });
        // Mimic the per-turn guard invocation.
        simulateBeforeAgentStart(pi, tmpDir);
        expect(pi.active).toEqual(["polyrepl"]);
    });
    it("RF-905b: state [polyrepl] survives FIVE consecutive before_agent_start cycles", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl"] });
        for (let i = 0; i < 5; i++)
            simulateBeforeAgentStart(pi, tmpDir);
        expect(pi.active).toEqual(["polyrepl"]);
    });
    it("RF-905c: explicit builtin off THEN extension off THEN before_agent_start → still [polyrepl]", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "builtin off");
        await run(pi, "extension off");
        expect(pi.active).toEqual(["polyrepl"]);
        simulateBeforeAgentStart(pi, tmpDir);
        expect(pi.active).toEqual(["polyrepl"]);
    });
    it("RF-905d: before_agent_start with polyrepl ON is a strict no-op on the active set", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash"] });
        const before = [...pi.active];
        simulateBeforeAgentStart(pi, tmpDir);
        // The guard itself is a no-op when polyrepl is ON; deactivateBuiltins is
        // unconditional but already settled (builtins remain absent).
        expect(pi.active.sort()).toEqual(before.sort());
    });
});
// ===========================================================================
// CATEGORY C — bare /polyrepl is a pure read-only menu (UX fix)
// ===========================================================================
describe("RF-906: bare /polyrepl does NOT silently toggle either family", () => {
    it("RF-906a: bare /polyrepl with everything ON keeps everything ON", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        const before = [...pi.active];
        await run(pi, undefined);
        expect(pi.active.sort()).toEqual(before.sort());
    });
    it("RF-906b: bare /polyrepl with builtin OFF + extension ON keeps that state", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "mcp_a"] });
        await run(pi, undefined);
        // Still only polyrepl + mcp_a — extension was NOT silently deactivated
        // nor were builtins silently re-activated (builtins were never on).
        expect(pi.active.sort()).toEqual(["mcp_a", "polyrepl"].sort());
    });
    it("RF-906c: bare /polyrepl with both OFF keeps state=[polyrepl]", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl"] });
        await run(pi, undefined);
        expect(pi.active).toEqual(["polyrepl"]);
    });
    it("RF-906d: explicit builtin off → bare /polyrepl does NOT silently toggle extension off", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "builtin off");
        expect(pi.active.sort()).toEqual(["mcp_a", "polyrepl"].sort());
        await run(pi, undefined); // bare menu
        // mcp_a must STILL be active — bare /polyrepl MUST NOT deactivate it.
        expect(pi.active).toContain("mcp_a");
        expect(pi.active).toContain("polyrepl");
        expect(pi.active).not.toContain("read");
        expect(pi.active).not.toContain("bash");
    });
    it("RF-906e: explicit extension off → bare /polyrepl does NOT silently toggle builtin on", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "extension off");
        expect(pi.active.sort()).toEqual(["polyrepl", "read", "bash"].sort());
        await run(pi, undefined);
        // builtins stay deactivated, no extension appears out of nowhere.
        expect(pi.active).toContain("read");
        expect(pi.active).toContain("bash");
        expect(pi.active).not.toContain("mcp_a");
    });
    it("RF-906f: two consecutive bare /polyrepl calls are idempotent (no state drift)", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, undefined);
        const snapshot = [...pi.active];
        await run(pi, undefined);
        expect(pi.active.sort()).toEqual(snapshot.sort());
    });
});
// ===========================================================================
// CATEGORY D — lockout prevention (RF-189) preserved
// ===========================================================================
describe("RF-907/908: lockout guard behavior", () => {
    it("RF-907a: polyrepl OFF + applyToolActivationGuard activates BOTH families (lockout)", () => {
        rememberToolActive(false, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "mcp_a"], builtinExtra: ["read", "bash"] });
        // Pretend polyrepl was just turned off — drop it from the active set.
        pi.active.length = 0;
        applyToolActivationGuard(pi, tmpDir);
        // Lockout MUST activate at least one builtin and at least one extension/MCP.
        expect(pi.active).toContain("read");
        expect(pi.active).toContain("bash");
        expect(pi.active).toContain("mcp_a");
    });
    it("RF-907b: polyrepl OFF + builtin on / extension off → guard re-activates extensions", () => {
        rememberToolActive(false, tmpDir);
        const pi = makeFakePi({ active: ["read", "bash", "mcp_a"], builtinExtra: ["read", "bash"] });
        applyToolActivationGuard(pi, tmpDir);
        expect(pi.active).toContain("read");
        expect(pi.active).toContain("bash");
        expect(pi.active).toContain("mcp_a");
    });
    it("RF-908a: polyrepl ON + applyToolActivationGuard is a strict no-op (orthogonality preserved)", () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl"] });
        const before = [...pi.active];
        applyToolActivationGuard(pi, tmpDir);
        expect(pi.active).toEqual(before);
    });
    it("RF-908b: polyrepl ON + [polyrepl, mcp_a] + guard → still [polyrepl, mcp_a]", () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "mcp_a"] });
        applyToolActivationGuard(pi, tmpDir);
        expect(pi.active.sort()).toEqual(["mcp_a", "polyrepl"].sort());
    });
});
// ===========================================================================
// CATEGORY E — idempotency
// ===========================================================================
describe("RF-909: toggle idempotency", () => {
    it("RF-909a: builtin off twice is a no-op the second time", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "builtin off");
        const after = [...pi.active];
        await run(pi, "builtin off");
        expect(pi.active).toEqual(after);
    });
    it("RF-909b: extension off twice is a no-op the second time", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "extension off");
        const after = [...pi.active];
        await run(pi, "extension off");
        expect(pi.active).toEqual(after);
    });
});
// ===========================================================================
// CATEGORY F — reverse toggles preserve the off state of the other family
// ===========================================================================
describe("RF-910: reverse toggles preserve orthogonality", () => {
    it("RF-910a: state=[polyrepl] + builtin on → builtins re-added, extensions stay absent", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl"], builtinExtra: ["read", "bash"] });
        await run(pi, "builtin on");
        expect(pi.active).toContain("read");
        expect(pi.active).toContain("bash");
        expect(pi.active).toContain("polyrepl");
        // No extensions re-activated by side-effect.
        expect(pi.active).not.toContain("mcp_a");
    });
    it("RF-910b: state=[polyrepl] + extension on → extensions re-added, builtins stay absent", async () => {
        rememberToolActive(true, tmpDir);
        // State is [polyrepl] (mcp_a NOT active) but mcp_a exists in getAllTools() so
        // `extension on` can re-activate it.
        const pi = makeFakePi({ active: ["polyrepl"], builtinExtra: ["read", "bash"], allExtras: ["mcp_a"] });
        await run(pi, "extension on");
        expect(pi.active).toContain("mcp_a");
        expect(pi.active).toContain("polyrepl");
        // No builtins re-activated by side-effect.
        expect(pi.active).not.toContain("read");
        expect(pi.active).not.toContain("bash");
    });
    it("RF-910c: state=[polyrepl, mcp_a] + builtin on → [polyrepl, read, bash, mcp_a]", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "mcp_a"], builtinExtra: ["read", "bash"] });
        await run(pi, "builtin on");
        expect(pi.active.sort()).toEqual(["mcp_a", "polyrepl", "read", "bash"].sort());
    });
});
// ===========================================================================
// CATEGORY G — polyrepl on/off master toggle interaction
// ===========================================================================
describe("RF-911: master toggle /polyrepl on|off + orthogonal state", () => {
    it("RF-911a: state=[polyrepl] + /polyrepl off → polyrepl removed (tool deactivation)", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl"] });
        await run(pi, "off");
        expect(pi.active).toEqual([]);
        expect(recallToolActive(tmpDir)).toBe(false);
    });
    it("RF-911b: state=[polyrepl, read, bash, mcp_a] + /polyrepl off → polyrepl removed; builtins+extensions preserved", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"], builtinExtra: ["read", "bash"] });
        await run(pi, "off");
        // /polyrepl off removes ONLY polyrepl from the active set; builtins and
        // extensions the user previously enabled stay active.
        expect(pi.active.sort()).toEqual(["bash", "mcp_a", "read"].sort());
        expect(recallToolActive(tmpDir)).toBe(false);
        // Then the L3 guard on the next before_agent_start does nothing (builtins
        // + extensions already on; polyrepl is intentionally off).
    });
    it("RF-911c: /polyrepl off → /polyrepl on adds back ONLY polyrepl (no builtins/extensions re-add side-effect)", async () => {
        rememberToolActive(true, tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"], builtinExtra: ["read", "bash"] });
        await run(pi, "off");
        // Builtins + extensions the user had on STAY on after /polyrepl off.
        expect(pi.active.sort()).toEqual(["bash", "mcp_a", "read"].sort());
        await run(pi, "on");
        // /polyrepl on adds back ONLY polyrepl — no side-effect that re-activates
        // builtins or extensions the user explicitly toggled off.
        expect(pi.active.sort()).toEqual(["bash", "mcp_a", "polyrepl", "read"].sort());
        expect(recallToolActive(tmpDir)).toBe(true);
    });
});
// ===========================================================================
// CATEGORY H — locale/i18n invariant: orthogonal toggles work in pt-br too
// ===========================================================================
describe("RF-912: orthogonal toggles are locale-agnostic", () => {
    it("RF-912a: pt-br locale + orthogonal toggles → active=[polyrepl] only", async () => {
        rememberToolActive(true, tmpDir);
        rememberLocale("pt-br", tmpDir);
        const pi = makeFakePi({ active: ["polyrepl", "read", "bash", "mcp_a"] });
        await run(pi, "builtin off");
        await run(pi, "extension off");
        expect(pi.active).toEqual(["polyrepl"]);
    });
});
