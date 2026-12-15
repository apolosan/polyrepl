// RF-SEAM-12 / RF-SEAM-10 — Stage 1 characterization of jsrepl (5_STAGE_PLAN).
// Goldens were captured from the UNMODIFIED source under these exact mocks. jsrepl keeps ONE pooled
// session per root and RETURNS a structured result for a failed script (RF-797); Stage 4 must keep both.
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
        interpreterBin = "fakenode";
        interpreterArgv = ["fakenode", "-x"];
        agentVersion = 1;
        constructor(root) {
            this.root = root;
        }
        async start() { if (S.mode === "boot")
            throw new Error("failed to initialise REPL"); }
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
        async persistSnapshot() { return { path: "snap.json", bytes: 12, keys: ["alpha"], keyCount: 1 }; }
        kill() { }
    }
    return { ...(await importActual()), ReplSession: FakeSession };
});
const { jsreplTool, killAllJsReplForTests } = await import("../../../src/tools/jsrepl.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
let root = "";
beforeEach(() => {
    S.learner = "none";
    root = mkdtempSync(join(tmpdir(), "legacy-golden-js-"));
    setHelpersSectionVisible(false);
    killAllJsReplForTests();
});
afterEach(() => {
    killAllJsReplForTests();
    rmSync(root, { recursive: true, force: true });
});
describe("RF-SEAM-12: jsrepl turn output is pinned byte for byte before the migration", () => {
    for (const mode of ["ok", "error", "infra", "boot"]) {
        it(`RF-SEAM-12: js ${mode} turn matches its golden`, async () => {
            S.mode = mode;
            const { expected, actual } = expectGolden(`js-${mode}`, await captureTurn(jsreplTool, { code: "1 + 1" }, root, () => S.learner));
            expect(actual).toBe(expected);
        }, 30_000);
    }
});
describe("RF-SEAM-10: jsrepl returns the structured failure instead of throwing for a failed script", () => {
    it("RF-SEAM-10: a failed script RESOLVES with ok=false and the envelope in details", async () => {
        S.mode = "error";
        const c = await captureTurn(jsreplTool, { code: "1 + 1" }, root, () => S.learner);
        expect(c.contract).toBe("resolved");
        expect(c.details?.ok).toBe(false);
        expect(c.body).toContain("boom-xyz");
    }, 30_000);
    it("RF-SEAM-10: a successful script resolves with ok=true and polyreplLanguage=js", async () => {
        S.mode = "ok";
        const c = await captureTurn(jsreplTool, { code: "1 + 1" }, root, () => S.learner);
        expect(c.details).toMatchObject({ ok: true, polyreplLanguage: "js", status: "ok" });
    }, 30_000);
});
