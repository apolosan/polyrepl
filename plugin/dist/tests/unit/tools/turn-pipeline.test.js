// tests/unit/tools/turn-pipeline.test.ts
//
// RF-SEAM-04 (PLAN_ASYNC_MODE §5, §6 item 3): ONE turn pipeline replaces the
// per-backend copies. The pipeline is the Template Method: the adapter supplies
// the language facts (env line, session port, context snippets, helper catalog,
// UI strings) and the pipeline owns the invariant sequence — journal on
// infrastructure failure, learner pipeline, envelope, snapshot bookkeeping,
// one-shot [HELPERS] gate, learner record, 50KB/2000-line truncation.
//
// The learner is mocked here on purpose: the unit under test is the pipeline,
// not the sub-LLM pipeline. Everything the pipeline itself guarantees is
// asserted against a real envelope string.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const L = vi.hoisted(() => ({ ok: [] }));
vi.mock("../../../src/repl/learner-pipeline.js", () => ({
    runLearnerPipeline: async (args) => {
        L.ok.push(args.ok);
        return {
            turnOutput: "[OUTPUT-FROM-LEARNER]",
            learningSections: { learning: undefined, situation: undefined, recommendedActions: undefined },
            contextSection: undefined,
            reflection: undefined,
            contextGeneral: undefined,
            situationFresh: undefined,
            learningActive: false,
            learnerPython: undefined,
        };
    },
    recordLearnerTurn: async () => undefined,
}));
const { backendTurnTool, formatRenderCall, formatCollapsedPreview } = await import("../../../src/tools/turn-pipeline.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
const { journalPathFor } = await import("../../../src/repl/journal.js");
const { buildEnvelope } = await import("../../../src/repl/envelope.js");
const { getPolyreplVersion } = await import("../../../src/version.js");
const { SESSION_PORT_MARKER } = await import("../../../src/repl/session-port.js");
const { runLearnerPipeline } = await import("../../../src/repl/learner-pipeline.js");
const { buildEnvelope: buildEnv } = await import("../../../src/repl/envelope.js");
const { appendEvent, journalPathFor: journalPath } = await import("../../../src/repl/journal.js");
const { capModelText: capText } = await import("../../../src/tools/model-text-cap.js");
let root = "";
function port(value) {
    return {
        [SESSION_PORT_MARKER]: true,
        language: "julia",
        projectRoot: root,
        start: () => undefined,
        execute: async () => ({ ok: value.ok, value: value.value ?? "", ...(value.error ? { error: value.error } : {}) }),
        kill: () => undefined,
    };
}
function adapter(overrides = {}) {
    return {
        language: "julia",
        toolName: "juliaRepl",
        toolLabel: "Julia REPL",
        description: "Execute Julia code in a persistent Julia REPL.",
        promptSnippet: "Run Julia code in a persistent REPL.",
        promptGuidelines: [],
        versionHint: "1.10.0",
        providerName: "Julia",
        installHint: "Is julia on PATH?",
        renderCallLabel: "julia script",
        env: () => ({ lang: "julia", node: process.version.replace(/^v/, ""), rep: "julia", polyrepl: getPolyreplVersion() }),
        openSession: async () => port({ ok: true, value: "42" }),
        contextReadSnippet: () => "# read",
        contextWriteSnippet: () => "# write",
        helpersCatalog: () => "func_a\nfunc_b",
        prepare: async () => undefined,
        resolveTimeout: (raw) => raw ?? 120_000,
        timeoutHint: "Execution timeout in milliseconds (default 120000).",
        abortGuard: (signal) => {
            if (signal?.aborted)
                throw new Error("[CANCELLED] julia turn aborted before start");
        },
        toolTurn: (payload) => ({ ok: !payload.tool.isError, value: payload.tool.outputText }),
        journalSessionError: (projectRoot, error) => {
            appendEvent(journalPath(projectRoot), { event: "session_error", backend: "julia", error: String(error) });
        },
        envelope: (sections, ctx) => buildEnv(sections, ctx),
        infraFailure: (projectRoot, input, error) => {
            appendEvent(journalPath(projectRoot), { event: "session_error", backend: "julia", error: String(error) });
            const env = buildEnv({
                env: { lang: "julia", node: "x", rep: "julia", polyrepl: "x" },
                stateKeys: [], agentVersion: 1, input,
                output: `Julia session error: ${String(error)}. Is julia on PATH?`,
                dump: { ok: false, reason: "session error" },
            }, { projectRoot });
            const capped = capText(env, projectRoot);
            return { content: [{ type: "text", text: capped.text }], details: { ok: false, envelope: env } };
        },
        runLearner: (args) => runLearnerPipeline(args),
        ...overrides,
    };
}
const run = async (spec, params = { code: "1 + 1" }, signal) => {
    const tool = backendTurnTool(spec);
    return tool.execute("call-id", params, signal, undefined, { cwd: root });
};
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "polyrepl-turn-pipeline-"));
    setHelpersSectionVisible(true);
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    root = "";
});
describe("RF-SEAM-04: tool surface is produced from the adapter", () => {
    it("RF-SEAM-04: name/label/description/guidelines come from the adapter, not from a copy", () => {
        const tool = backendTurnTool(adapter({ toolName: "sbclRepl", toolLabel: "SBCL REPL", promptGuidelines: ["g1"] }));
        expect(tool.name).toBe("sbclRepl");
        expect(tool.label).toBe("SBCL REPL");
        expect(tool.promptGuidelines).toEqual(["g1"]);
    });
    it("RF-SEAM-04: renderCall reports the adapter language word and the exact byte count", () => {
        // "λ" is 2 UTF-8 bytes: a byte count, not a char count.
        expect(formatRenderCall("julia script", { code: "λ" })).toBe("julia script (2 bytes)\n");
        expect(formatRenderCall("lisp script", undefined)).toBe("lisp script (0 bytes)\n");
        // The label comes from the adapter, never from a hard-coded copy.
        expect(formatRenderCall(adapter({ renderCallLabel: "sbcl script" }).renderCallLabel, { code: "()" }))
            .toBe("sbcl script (2 bytes)\n");
    });
    it("RF-SEAM-04: a collapsed render keeps the per-language header (RF-JR-91 / RF-LP-91 net)", () => {
        const envelope = buildEnvelope({
            env: { lang: "julia", node: "1.10.0", rep: "julia", polyrepl: "0.30.0" },
            stateKeys: [],
            agentVersion: 1,
            input: "1 + 1",
            output: "2",
        });
        const out = formatCollapsedPreview(adapter(), envelope);
        expect(out).toContain("JULIAREPL");
        expect(out).not.toContain("LUAREPL");
    });
});
describe("RF-SEAM-04: turn invariants", () => {
    it("RF-SEAM-04: a successful turn renders every canonical section in order", async () => {
        const result = await run(adapter());
        const envelope = String(result.details.envelope);
        const order = ["## [ENV]", "## [STATE]", "## [INPUT]", "## [OUTPUT]", "## [END]"];
        let cursor = -1;
        for (const label of order) {
            const at = envelope.indexOf(label);
            expect(at, `${label} must be present`).toBeGreaterThan(-1);
            expect(at, `${label} must follow the previous section`).toBeGreaterThan(cursor);
            cursor = at;
        }
        expect(result.details.backend).toBe("julia");
        expect(result.details.ok).toBe(true);
        expect(result.details.version).toBe("1.10.0");
    });
    it("RF-SEAM-04: the input is fenced with the adapter language tag", async () => {
        const result = await run(adapter(), { code: "println(1)" });
        expect(String(result.details.envelope)).toContain("```julia");
    });
    it("RF-SEAM-04: a failed turn reports ok=false, passes the failure to the learner and renders no [DUMP]", async () => {
        L.ok.length = 0;
        const result = await run(adapter({ openSession: async () => port({ ok: false, error: "boom-xyz" }) }));
        expect(result.details.ok).toBe(false);
        // The learner is told the turn failed — that flag drives reflection and the
        // (environment, action, score) pair; a refactor that always passes true
        // silently degrades every failed turn into a "success".
        expect(L.ok).toEqual([false]);
        // RF-UX-NODUMP: the snapshot bookkeeping travels in `dump`, never rendered.
        expect(String(result.details.envelope)).not.toContain("## [DUMP]");
    }, 20_000);
    it("RF-SEAM-04: an infrastructure failure is journaled AND still renders a language-correct envelope", async () => {
        const result = await run(adapter({ openSession: async () => { throw new Error("no interpreter"); } }));
        expect(result.details.ok).toBe(false);
        const envelope = String(result.details.envelope);
        expect(envelope).toContain("Julia session error:");
        expect(envelope).toContain("Is julia on PATH?");
        // RF-CONF-07: the diagnosis path is the journal, not a comment in the source.
        const journal = readFileSync(journalPathFor(root), "utf8");
        expect(journal).toContain("session_error");
        expect(journal).toContain("no interpreter");
    });
    it("RF-SEAM-04: a pre-aborted signal stops the turn before any session work", async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(run(adapter(), { code: "1" }, controller.signal)).rejects.toThrow(/\[CANCELLED\] julia turn aborted before start/);
    });
    it("RF-SEAM-04: [HELPERS] is offered once per session, through the shared gate", async () => {
        const spec = adapter();
        const first = String((await run(spec)).details.envelope);
        const second = String((await run(spec)).details.envelope);
        expect(first).toContain("## [HELPERS]");
        expect(first).toContain("func_a");
        expect(second).not.toContain("## [HELPERS]");
    });
    it("RF-SEAM-04: an envelope past the 50KB/2000-line cap is truncated and recoverable from disk", async () => {
        // The [INPUT] fence carries the huge body: the cap is a function of the
        // ENVELOPE, so the pipeline must gate whatever made it large.
        const huge = Array.from({ length: 2_400 }, (_, i) => `line-${i}`).join("\n");
        const result = await run(adapter(), { code: huge });
        expect(result.details.truncated).toBe(true);
        expect(String(result.content[0].text).length).toBeLessThan(String(result.details.envelope).length);
        const written = readFileSync(join(root, ".agent", "last-full-output.log"), "utf8");
        expect(written).toContain("line-2399");
        // The recovery file is the COMPLETE envelope, not the truncated view.
        expect(written).toBe(String(result.details.envelope));
    });
});
describe("RF-SEAM-04: envelope parity across migrated backends", () => {
    it("RF-SEAM-04: two adapters render the identical section sequence", async () => {
        const julia = String((await run(adapter())).details.envelope);
        setHelpersSectionVisible(false);
        const lisp = String((await run(adapter({
            language: "lisp",
            toolName: "sbclRepl",
            versionHint: "2.4.0",
            providerName: "SBCL",
            installHint: "Is sbcl on PATH?",
            env: () => ({ lang: "lisp", node: process.version.replace(/^v/, ""), rep: "sbcl", polyrepl: getPolyreplVersion() }),
        }))).details.envelope);
        const labels = (text) => text.split("\n").filter((l) => l.startsWith("## [")).map((l) => l.replace(/## \[|\]/g, ""));
        const order = (labels) => labels.filter((l) => ["ENV", "STATE", "INPUT", "OUTPUT", "END"].includes(l));
        expect(order(labels(lisp))).toEqual(order(labels(julia)));
        expect(lisp).toContain("```lisp");
        expect(julia).toContain("```julia");
    });
});
