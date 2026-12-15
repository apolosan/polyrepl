// RF-SEAM-12 / RF-SEAM-10 — Stage 1 characterization of luarepl and pyrepl (5_STAGE_PLAN).
// Goldens were captured from the UNMODIFIED sources under these exact mocks. They are the byte-level
// contract Stage 5 must reproduce: the envelope text AND whether the failure rejects or resolves.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureTurn, expectGolden } from "../../helpers/legacy-turn-golden.js";
const S = vi.hoisted(() => ({ learner: "none", mode: "ok" }));
vi.mock("../../../src/mcp/runtime.js", () => ({
    mcpSectionForTurn: () => undefined,
    isMcpEnabled: () => false,
    getMcpManager: () => ({}),
}));
vi.mock("../../../src/repl/rlm-wiring.js", () => ({ buildSessionRlm: () => null }));
vi.mock("../../../src/repl/learner-pipeline.js", async (importActual) => ({
    ...(await importActual()),
    runLearnerPipeline: async (a) => {
        S.learner = JSON.stringify({ language: a.language, code: a.code, ok: a.ok, error: a.error, rawOutput: a.rawOutput, returns: a.returns, stateKeys: a.stateKeys, prevStateKeys: a.prevStateKeys, dumpOk: a.dumpOk, actionKind: a.actionKind });
        return {
            turnOutput: "<LEARNER-OUTPUT>",
            learningSections: { learning: undefined, situation: undefined, recommendedActions: undefined },
            contextSection: undefined, reflection: undefined, contextGeneral: undefined,
            situationFresh: undefined, learningActive: false, learnerPython: {},
        };
    },
    recordLearnerTurn: async () => undefined,
}));
vi.mock("../../../src/repl/session.js", async (importActual) => {
    class FakeSession {
        root;
        runtimeVersion = "9.9.9";
        interpreterBin = "fakebin";
        interpreterArgv = ["fakebin", "-x"];
        agentVersion = 1;
        constructor(root) {
            this.root = root;
        }
        async execute() {
            if (S.mode === "infra")
                throw new Error("interpreter crashed");
            return S.mode === "ok"
                ? { ok: true, output: "42", returns: [] }
                : { ok: false, output: "", error: "boom-xyz", returns: [] };
        }
        async execWithHostCalls() { return this.execute(); }
        async refreshSharedState() { }
        async getHelpersCatalog() { return "<HELPERS-CATALOG>"; }
        async persistSnapshot() { return { path: "snap.json", bytes: 12, keys: ["alpha"] }; }
        kill() { }
    }
    class FakePool {
        o;
        constructor(o) {
            this.o = o;
        }
        async getSession(root) {
            if (S.mode === "boot")
                throw new Error("failed to initialise REPL");
            return this.o.createSession(root);
        }
        async rollover() { }
        async reset() { }
    }
    return { ...(await importActual()), ReplSession: FakeSession, TurnSessionPool: FakePool };
});
const { luareplTool } = await import("../../../src/tools/luarepl.js");
const { pyreplTool } = await import("../../../src/tools/pyrepl.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
let root = "";
beforeEach(() => {
    S.learner = "none";
    root = mkdtempSync(join(tmpdir(), "legacy-golden-"));
    setHelpersSectionVisible(false);
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});
const CASES = [
    { name: "lua", tool: luareplTool },
    { name: "python", tool: pyreplTool },
];
describe("RF-SEAM-12: luarepl/pyrepl turn output is pinned byte for byte before the migration", () => {
    for (const { name, tool } of CASES) {
        for (const mode of ["ok", "error", "infra", "boot"]) {
            it(`RF-SEAM-12: ${name} ${mode} turn matches its golden`, async () => {
                S.mode = mode;
                const { expected, actual } = expectGolden(`${name}-${mode}`, await captureTurn(tool, { code: "1 + 1" }, root, () => S.learner));
                expect(actual).toBe(expected);
            }, 30_000);
        }
    }
});
describe("RF-SEAM-10: Lua and Python reject on failure; success resolves", () => {
    for (const { name, tool } of CASES) {
        it(`RF-SEAM-10: ${name} resolves on success and rejects on error, infrastructure failure and boot failure`, async () => {
            const out = {};
            for (const mode of ["ok", "error", "infra", "boot"]) {
                S.mode = mode;
                out[mode] = (await captureTurn(tool, { code: "1 + 1" }, root, () => S.learner)).contract;
            }
            expect(out).toEqual({ ok: "resolved", error: "rejected", infra: "rejected", boot: "rejected" });
        }, 30_000);
        it(`RF-SEAM-10: ${name} rejection text for a failed script is the capped envelope, not a bare message`, async () => {
            S.mode = "error";
            const c = await captureTurn(tool, { code: "1 + 1" }, root, () => S.learner);
            expect(c.body).toContain("## [ENV]");
            expect(c.body).toContain("boom-xyz");
        }, 30_000);
    }
});
