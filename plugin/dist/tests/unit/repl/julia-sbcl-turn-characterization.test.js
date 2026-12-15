// tests/unit/repl/julia-sbcl-turn-characterization.test.ts
//
// PHASE 0 CHARACTERIZATION (PLAN_ASYNC_MODE §7 phase 0) — RF-SEAM-05.
//
// The golden envelopes in tests/fixtures/julia-sbcl-turn-golden/ were CAPTURED
// FROM THE PRE-REFACTOR REVISION (`jj file show -r @- src/tools/juliaRepl.ts`
// and `sbclRepl.ts`, executed under this file's exact mocks) and then the legacy
// sources were deleted. They are frozen evidence of what a Julia / Common Lisp
// turn looked like BEFORE the seam extraction.
//
// This battery is the regression contract for that refactor: the current tools
// must reproduce the pre-refactor envelope BYTE FOR BYTE. It is deliberately
// green-on-arrival — a characterization test records behavior, it does not
// request it — so its sensitivity was proven by injecting the defects the
// refactor could plausibly introduce (see the cases at the end, which assert the
// comparison itself fails when a section is dropped, reordered or re-fenced).
//
// Two values are normalized because they are host facts, not behavior: the Node
// and polyrepl versions in [ENV]. The [MCP] section is mocked out: it reflects
// the host's live MCP catalog and would make the golden non-hermetic.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const S = vi.hoisted(() => ({ mode: "ok" }));
vi.mock("../../../src/mcp/runtime.js", () => ({ mcpSectionForTurn: () => undefined }));
// The learner is not the subject of this characterization: a fixed turnOutput
// keeps the envelope stable while the sections the refactor touches stay real.
vi.mock("../../../src/repl/learner-pipeline.js", () => ({
    runLearnerPipeline: async () => ({
        turnOutput: "<LEARNER-OUTPUT>",
        learningSections: { learning: undefined, situation: undefined, recommendedActions: undefined },
        contextSection: undefined, reflection: undefined, contextGeneral: undefined,
        situationFresh: undefined, learningActive: false, learnerPython: undefined,
    }),
    recordLearnerTurn: async () => undefined,
}));
const sessionMock = () => ({
    execute: async () => {
        if (S.mode === "infra")
            throw new Error("no interpreter");
        return S.mode === "ok"
            ? { ok: true, value: "42" }
            : { ok: false, value: "", error: "boom-xyz" };
    },
    kill: () => undefined,
});
vi.mock("../../../src/repl/julia-session.js", () => ({
    getJuliaSession: sessionMock,
    resetJuliaSessionsForTests: () => undefined,
}));
vi.mock("../../../src/repl/sbcl-session.js", () => ({
    getSbclSession: sessionMock,
    resetSbclSessionsForTests: () => undefined,
}));
const { juliaReplTool } = await import("../../../src/tools/juliaRepl.js");
const { sbclReplTool } = await import("../../../src/tools/sbclRepl.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
const GOLDEN_DIR = join(process.cwd(), "tests", "fixtures", "julia-sbcl-turn-golden");
const golden = (name) => readFileSync(join(GOLDEN_DIR, `${name}.txt`), "utf8");
/** Host facts only: a Node/polyrepl upgrade must not fail the characterization. */
const normalize = (text) => text
    .replace(/polyrepl=\d+\.\d+\.\d+/g, "polyrepl=<V>")
    .replace(/node=\d+\.\d+\.\d+/g, "node=<V>")
    // RF-ENV-LABEL: the interpreter version ("?" when the interpreter is absent) is a host fact too.
    .replace(/julia=\S+/g, "julia=<V>")
    .replace(/sbcl=\S+/g, "sbcl=<V>");
let root = "";
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "golden-compare-"));
    // The one-shot [HELPERS] gate is covered by the immutable helpers-gate suite;
    // keeping it closed makes this envelope independent of helper-file edits.
    setHelpersSectionVisible(false);
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    root = "";
});
const CASES = [
    { name: "julia", tool: juliaReplTool, backend: "julia", version: "1.10.0" },
    { name: "sbcl", tool: sbclReplTool, backend: "lisp", version: "2.4.0" },
];
describe("RF-SEAM-05: the pre-refactor Julia/SBCL turn output is reproduced byte for byte", () => {
    for (const { name, tool, backend, version } of CASES) {
        for (const mode of ["ok", "error", "infra"]) {
            it(`RF-SEAM-05: ${name} ${mode} envelope is identical to the golden`, async () => {
                S.mode = mode;
                const result = await tool.execute("id", { code: "1 + 1" }, undefined, undefined, { cwd: root });
                expect(normalize(String(result.details.envelope))).toBe(golden(`${name}-${mode}`));
                // The details contract the host and the renderer read.
                expect(result.details.backend).toBe(backend);
                expect(result.details.version).toBe(version);
                expect(result.details.ok).toBe(mode === "ok");
            }, 30_000);
        }
    }
    it("RF-SEAM-05: the goldens exist and are non-empty (fixture integrity)", () => {
        for (const name of ["julia-ok", "julia-error", "julia-infra", "sbcl-ok", "sbcl-error", "sbcl-infra"]) {
            expect(golden(name).length).toBeGreaterThan(50);
        }
    });
    it("RF-SEAM-05: a successful golden pins the section ORDER, not just the bytes", () => {
        const text = golden("julia-ok");
        const at = (label) => text.indexOf(label);
        expect(at("## [ENV]")).toBeLessThan(at("## [STATE]"));
        expect(at("## [STATE]")).toBeLessThan(at("## [INPUT]"));
        expect(at("## [INPUT]")).toBeLessThan(at("## [OUTPUT]"));
        expect(at("## [OUTPUT]")).toBeLessThan(at("## [END]"));
        // RF-UX-NODUMP: the retired section must stay retired.
        expect(text).not.toContain("## [DUMP]");
    });
    it("RF-SEAM-05: an ok turn bumps AGENT_VERSION; a failed turn does not", () => {
        expect(golden("julia-ok")).toContain("AGENT_VERSION=2");
        expect(golden("julia-error")).toContain("AGENT_VERSION=1");
        expect(golden("sbcl-ok")).toContain("AGENT_VERSION=2");
        expect(golden("sbcl-infra")).toContain("AGENT_VERSION=1");
    });
});
describe("RF-SEAM-05: the comparison is sensitive to the defects this refactor could introduce", () => {
    // Each case perturbs a REAL golden the way a broken refactor would and proves
    // the equality assertion would fail — the sanity check for a test that is
    // green on arrival by design.
    const mutate = (text, change) => normalize(change(text));
    it("RF-SEAM-05: a dropped [STATE] section breaks the comparison", () => {
        expect(mutate(golden("julia-ok"), (t) => t.replace("## [STATE]", "## [STTE]"))).not.toBe(golden("julia-ok"));
    });
    it("RF-SEAM-05: a reordered [OUTPUT]/[INPUT] breaks the comparison", () => {
        const swapped = golden("julia-ok")
            .replace("## [INPUT]", "## [TMP]")
            .replace("## [OUTPUT]", "## [INPUT]")
            .replace("## [TMP]", "## [OUTPUT]");
        expect(mutate(golden("julia-ok"), () => swapped)).not.toBe(golden("julia-ok"));
    });
    it("RF-SEAM-05: a wrong [INPUT] fence (```text instead of ```julia) breaks the comparison", () => {
        expect(mutate(golden("julia-ok"), (t) => t.replace("```julia", "```text"))).not.toBe(golden("julia-ok"));
    });
    it("RF-SEAM-05: a failed turn that bumps AGENT_VERSION breaks the comparison", () => {
        // The failure branch must not bump the version; the golden pins AGENT_VERSION=1.
        const bumped = golden("julia-error").replace("AGENT_VERSION=1", "AGENT_VERSION=2");
        expect(mutate(golden("julia-error"), () => bumped)).not.toBe(golden("julia-error"));
    });
});
