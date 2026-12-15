// RF-SEAM-12 — Stage 5 of 5_STAGE_PLAN: content[0].text and `details` of luarepl/pyrepl, captured from the
// UNMODIFIED sources. Failures reject (their text is pinned by the Stage 1 goldens), so only the
// resolved success path carries content text and details.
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
    root = mkdtempSync(join(tmpdir(), "legacy-golden-content-"));
    setHelpersSectionVisible(false);
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});
const CASES = [
    { name: "lua", tool: luareplTool },
    { name: "python", tool: pyreplTool },
];
async function contentAndDetails(tool) {
    const r = await tool.execute.call(tool, "id", { code: "1 + 1" }, undefined, undefined, { cwd: root });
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
describe("RF-SEAM-12: luarepl/pyrepl model-facing text and details are pinned before the migration", () => {
    for (const { name, tool } of CASES) {
        it(`RF-SEAM-12: ${name} success content text and details match their golden`, async () => {
            S.mode = "ok";
            const actual = await contentAndDetails(tool);
            expect(actual).toBe(goldenText(`${name}-content-ok`, actual));
        }, 30_000);
        it(`RF-SEAM-12: ${name} success details keep the legacy keys the host and renderer read`, async () => {
            S.mode = "ok";
            const text = await contentAndDetails(tool);
            for (const key of ['"returns"', '"stateKeys"', '"status":"ok"', '"truncated":false'])
                expect(text).toContain(key);
        }, 30_000);
    }
});
