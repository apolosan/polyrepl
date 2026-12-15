// RF-SEAM-12 — Stage 4 of 5_STAGE_PLAN: content[0].text and `details` of jsrepl, captured from the
// UNMODIFIED source (the Stage 1 goldens pin the envelope only).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { GOLDEN_DIR, normalize } from "../../helpers/legacy-turn-golden.js";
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
    root = mkdtempSync(join(tmpdir(), "legacy-golden-js-content-"));
    setHelpersSectionVisible(false);
    killAllJsReplForTests();
});
afterEach(() => {
    killAllJsReplForTests();
    rmSync(root, { recursive: true, force: true });
});
async function contentAndDetails() {
    const r = await jsreplTool.execute.call(jsreplTool, "id", { code: "1 + 1" }, undefined, undefined, { cwd: root });
    const { envelope: _e, durationMs: _d, ...rest } = r.details;
    return normalize(`${r.content[0].text}\n--DETAILS--\n${JSON.stringify(rest, Object.keys(rest).sort())}`, root);
}
function goldenText(name, actual) {
    const file = join(GOLDEN_DIR, `${name}.txt`);
    if (process.env.UPDATE_GOLDEN === "1") {
        mkdirSync(GOLDEN_DIR, { recursive: true });
        writeFileSync(file, actual, "utf8");
    }
    if (!existsSync(file))
        throw new Error(`missing golden ${name}.txt — capture with UPDATE_GOLDEN=1 on the unmodified source`);
    return readFileSync(file, "utf8");
}
describe("RF-SEAM-12: jsrepl model-facing text and details are pinned before the migration", () => {
    for (const mode of ["ok", "error", "infra", "boot"]) {
        it(`RF-SEAM-12: js ${mode} content text and details match their golden`, async () => {
            S.mode = mode;
            const actual = await contentAndDetails();
            expect(actual).toBe(goldenText(`js-content-${mode}`, actual));
        }, 30_000);
    }
    it("RF-SEAM-12: a failed script reports status=error and error=true in details", async () => {
        S.mode = "error";
        const text = await contentAndDetails();
        expect(text).toContain('"status":"error"');
        expect(text).toContain('"error":true');
    }, 30_000);
    it("RF-SEAM-12: a successful script carries no error flag", async () => {
        S.mode = "ok";
        const text = await contentAndDetails();
        expect(text).toContain('"status":"ok"');
        expect(text).not.toContain('"error":true');
    }, 30_000);
});
