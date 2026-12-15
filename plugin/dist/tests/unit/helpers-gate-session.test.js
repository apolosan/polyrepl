// tests/unit/helpers-gate-session.test.ts
//
// RF-67 / RF-HELPERS-ONCE: the [HELPERS] catalog is offered EXACTLY ONCE per
// SESSION across every backend, and re-armed on session_start /
// session_compact. The field regression this battery pins:
//
//   - src/tools/juliaRepl.ts and src/tools/sbclRepl.ts rendered the FULL
//     catalog on EVERY call (no gate at all);
//   - src/tools/luarepl.ts, src/tools/pyrepl.ts and src/tools/jsrepl.ts kept
//     private per-process flags, so a new session (or /compact) in the same
//     pi process never re-offered the catalog;
//   - src/tools/polyrepl.ts held the flag that src/index.ts re-armed, but
//     nothing ever consumed it (dead code).
//
// The fix is one shared session-scoped gate (src/repl/helpers-gate.ts). This
// file verifies the shared instance AND the Julia/Lisp turn-level behavior
// (their session modules are mocked so the battery needs no binaries).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// --- Isolated project root: the learner pipeline reads/writes `.agent/` there,
// and the repository's own `.agent/polyrepl-state.json` has learning enabled.
let isolatedRoot = "";
// --- Mock the binary-backed sessions BEFORE importing the tools. -----------
vi.mock("../../src/repl/julia-session.js", () => ({
    getJuliaSession: () => ({
        execute: async () => ({ ok: true, value: "42" }),
    }),
    resetJuliaSessionsForTests: () => undefined,
}));
vi.mock("../../src/repl/sbcl-session.js", () => ({
    getSbclSession: () => ({
        execute: async () => ({ ok: true, value: "42" }),
    }),
    resetSbclSessionsForTests: () => undefined,
}));
const { juliaReplTool, } = await import("../../src/tools/juliaRepl.js");
const { sbclReplTool, } = await import("../../src/tools/sbclRepl.js");
const { setHelpersSectionVisible, consumeHelpersSection, } = await import("../../src/repl/helpers-gate.js");
const { consumeHelpersSection: consumeViaPolyrepl, } = await import("../../src/tools/polyrepl.js");
const { consumeHelpersSection: consumeViaLuarepl, } = await import("../../src/tools/luarepl.js");
const { consumeHelpersSection: consumeViaPyrepl, } = await import("../../src/tools/pyrepl.js");
async function envelopeOf(tool, code = "1 + 1") {
    const result = await tool.execute("call-id", { code }, undefined, undefined, { cwd: isolatedRoot });
    return String(result.details?.envelope ?? "");
}
describe("RF-67 / RF-HELPERS-ONCE: shared session-scoped [HELPERS] gate", () => {
    beforeEach(() => {
        isolatedRoot = mkdtempSync(join(tmpdir(), "polyrepl-helpers-gate-"));
        setHelpersSectionVisible(true);
    });
    afterEach(() => {
        rmSync(isolatedRoot, { recursive: true, force: true });
        isolatedRoot = "";
    });
    it("RF-67-SHARED: every surface observes the SAME gate instance", () => {
        // Consume through the shared module; the re-exports of polyrepl/luarepl/pyrepl
        // must observe the same closed state (they are the same binding).
        expect(consumeHelpersSection()).toBe(true);
        expect(consumeViaPolyrepl()).toBe(false);
        expect(consumeViaLuarepl()).toBe(false);
        expect(consumeViaPyrepl()).toBe(false);
        // Re-arm (session_start / session_compact) via ANY surface re-arms for all.
        setHelpersSectionVisible(true);
        expect(consumeViaLuarepl()).toBe(true);
        expect(consumeHelpersSection()).toBe(false);
    });
    it("RF-JR-92: Julia shows [HELPERS] on the first call of the session and omits it on later calls", async () => {
        const first = await envelopeOf(juliaReplTool);
        const second = await envelopeOf(juliaReplTool);
        expect(first).toContain("## [HELPERS]");
        expect(second).not.toContain("## [HELPERS]");
        // A session boundary re-arms the gate for the next Julia call.
        setHelpersSectionVisible(true);
        const afterNewSession = await envelopeOf(juliaReplTool);
        expect(afterNewSession).toContain("## [HELPERS]");
    });
    it("RF-LP-92: Lisp shows [HELPERS] on the first call of the session and omits it on later calls", async () => {
        const first = await envelopeOf(sbclReplTool);
        const second = await envelopeOf(sbclReplTool);
        expect(first).toContain("## [HELPERS]");
        expect(second).not.toContain("## [HELPERS]");
    });
    it("RF-67-CROSS: a backend switch does NOT re-offer the catalog in the same session", async () => {
        // Julia consumes the session's one-shot...
        const julia = await envelopeOf(juliaReplTool);
        expect(julia).toContain("## [HELPERS]");
        // ...and the next Lisp call (same session) must not render it.
        const lisp = await envelopeOf(sbclReplTool);
        expect(lisp).not.toContain("## [HELPERS]");
    });
});
