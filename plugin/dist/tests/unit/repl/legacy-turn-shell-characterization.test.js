// RF-SEAM-12 / RF-SEAM-10 — Stage 1 characterization of shellrepl (5_STAGE_PLAN).
// Goldens were captured from the UNMODIFIED source under these exact mocks. shellrepl owns a session
// registry, the per-turn `unsafe_confirm` parameter and a degraded-failure classifier; Stage 3 keeps all three.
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
vi.mock("../../../src/repl/backend-shell.js", async (importActual) => {
    class FakeShellBackend {
        async discover() { return { bin: "bash", version: "5.2.0" }; }
    }
    return { ...(await importActual()), ShellBackend: FakeShellBackend };
});
vi.mock("../../../src/repl/shell-session-registry.js", async (importActual) => ({
    ...(await importActual()),
    getShellSession: async () => {
        if (S.mode === "infra")
            throw new Error("bash not found");
        return {
            async execute() {
                if (S.mode === "ok")
                    return { ok: true, output: "42", stderr: "", exitCode: 0, keys: ["alpha"] };
                if (S.mode === "degraded") {
                    return { ok: true, output: "bash: nope: command not found", stderr: "", exitCode: 127, keys: [] };
                }
                return { ok: false, output: "", stderr: "err-line", exitCode: 1, keys: [], error: "boom-xyz" };
            },
            kill() { },
        };
    },
    resetShellSessionsForTests: () => undefined,
}));
const { shellreplTool } = await import("../../../src/tools/shellrepl.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
let root = "";
beforeEach(() => {
    S.learner = "none";
    root = mkdtempSync(join(tmpdir(), "legacy-golden-shell-"));
    setHelpersSectionVisible(false);
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});
describe("RF-SEAM-12: shellrepl turn output is pinned byte for byte before the migration", () => {
    for (const mode of ["ok", "error", "degraded", "infra"]) {
        it(`RF-SEAM-12: shell ${mode} turn matches its golden`, async () => {
            S.mode = mode;
            const { expected, actual } = expectGolden(`shell-${mode}`, await captureTurn(shellreplTool, { code: "echo 42" }, root, () => S.learner));
            expect(actual).toBe(expected);
        }, 30_000);
    }
});
describe("RF-SEAM-10: shellrepl resolves on every failure shape and reports ok=false", () => {
    for (const mode of ["error", "degraded", "infra"]) {
        it(`RF-SEAM-10: shell ${mode} RESOLVES with ok=false and backend=shell`, async () => {
            S.mode = mode;
            const c = await captureTurn(shellreplTool, { code: "echo 42" }, root, () => S.learner);
            expect(c.contract).toBe("resolved");
            expect(c.details).toMatchObject({ backend: "shell", ok: false });
        }, 30_000);
    }
    it("RF-SEAM-10: a successful shell turn resolves with ok=true", async () => {
        S.mode = "ok";
        const c = await captureTurn(shellreplTool, { code: "echo 42" }, root, () => S.learner);
        expect(c.details).toMatchObject({ backend: "shell", ok: true });
    }, 30_000);
});
