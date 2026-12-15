// tests/unit/tools/turn-pipeline-lua-hooks.test.ts
//
// RF-SEAM-11 / RF-SEAM-17 — Stage 5 of 5_STAGE_PLAN: what the Lua and Python migration needs on top of
// the Stage 4 hooks — learner argument overrides, a helpers hook that sees every turn, the session in
// outputFor, and recorder extras.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const L = vi.hoisted(() => ({ calls: [], args: [], record: [] }));
vi.mock("../../../src/repl/learner-pipeline.js", () => ({
    runLearnerPipeline: async (args) => {
        L.calls.push("learner");
        L.args.push(args);
        return {
            turnOutput: "[OUTPUT-FROM-LEARNER]",
            learningSections: { learning: undefined, situation: undefined, recommendedActions: undefined },
            contextSection: undefined, reflection: undefined, contextGeneral: undefined,
            situationFresh: undefined, learningActive: false, learnerPython: undefined,
        };
    },
    recordLearnerTurn: async (a) => { L.record.push(a); },
}));
const { backendTurnTool } = await import("../../../src/tools/turn-pipeline.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
const { journalPathFor } = await import("../../../src/repl/journal.js");
const { buildEnvelope } = await import("../../../src/repl/envelope.js");
const { SESSION_PORT_MARKER } = await import("../../../src/repl/session-port.js");
const { runLearnerPipeline } = await import("../../../src/repl/learner-pipeline.js");
const { appendEvent } = await import("../../../src/repl/journal.js");
const { capModelText } = await import("../../../src/tools/model-text-cap.js");
const rejectCapped = (envelope, projectRoot) => { throw new Error(capModelText(envelope, projectRoot).text); };
import { readFileSync, existsSync } from "node:fs";
let root = "";
const sessionOf = (ok = true) => ({
    [SESSION_PORT_MARKER]: true,
    language: "lua",
    projectRoot: root,
    start: () => undefined,
    execute: async () => {
        L.calls.push("execute");
        return ok ? { ok: true, value: "42" } : { ok: false, value: "", error: "boom" };
    },
    kill: () => undefined,
});
function adapter(overrides = {}) {
    return {
        language: "lua", toolName: "t", toolLabel: "T", description: "d", promptSnippet: "p", promptGuidelines: [],
        versionHint: "1", providerName: "Lua", installHint: "", renderCallLabel: "lua script",
        env: () => ({ lang: "lua", lua: "5.4", rep: "lua -i", polyrepl: "1.0.0" }),
        openSession: async () => { L.calls.push("open"); return sessionOf(); },
        contextReadSnippet: () => "", contextWriteSnippet: () => "", helpersCatalog: () => "HELPERS-A",
        prepare: async () => undefined, resolveTimeout: (raw) => raw ?? 120_000, timeoutHint: "",
        abortGuard: () => undefined,
        toolTurn: (payload) => ({ ok: !payload.tool.isError, value: payload.tool.outputText }),
        journalSessionError: () => undefined,
        envelope: (sections, ctx) => { L.calls.push("envelope"); return buildEnvelope(sections, ctx); },
        infraFailure: (projectRoot, input, error) => {
            appendEvent(journalPathFor(projectRoot), { event: "session_error", error: String(error) });
            return { content: [{ type: "text", text: `INFRA ${String(error)}` }], details: { ok: false } };
        },
        runLearner: (args) => runLearnerPipeline(args),
        ...overrides,
    };
}
const run = async (spec, params = { code: "1 + 1" }) => backendTurnTool(spec).execute("id", params, undefined, undefined, { cwd: root });
const journal = () => (existsSync(journalPathFor(root)) ? readFileSync(journalPathFor(root), "utf8") : "");
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pipe-hooks-"));
    L.calls = [];
    L.args = [];
    L.record = [];
    setHelpersSectionVisible(false);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const { resetTurnPipelineForTests } = await import("../../../src/tools/turn-pipeline.js");
beforeEach(() => {
    resetTurnPipelineForTests();
});
describe("RF-SEAM-11: learnerArgs overrides what the learner pipeline receives", () => {
    it("RF-SEAM-11: the hook gets the session and the previous keys, and its fields win over the defaults", async () => {
        let seen = {};
        await run(adapter({
            learnerArgs: (session, c) => { seen = { language: session.language, prev: c.prevStateKeys }; return { prevStateKeys: c.prevStateKeys ?? [], learnerPython: { pythonBin: "py" } }; },
        }));
        expect(seen).toEqual({ language: "lua", prev: undefined });
        expect(L.args[0].prevStateKeys).toEqual([]);
        expect(L.args[0].learnerPython).toEqual({ pythonBin: "py" });
    });
    it("RF-SEAM-11: without the hook an absent previous-keys list stays absent (the JS/shell shape)", async () => {
        await run(adapter());
        expect("prevStateKeys" in L.args[0]).toBe(false);
    });
});
describe("RF-SEAM-11: helpersAlways sees every turn and the gate state", () => {
    it("RF-SEAM-11: it is called on every script turn with gateOpen true once, then false", async () => {
        setHelpersSectionVisible(true);
        const seen = [];
        const helpersAlways = async (_s, c) => { seen.push(c.gateOpen); return c.gateOpen ? "CATALOG" : undefined; };
        const first = await run(adapter({ helpersAlways }));
        const second = await run(adapter({ helpersAlways }));
        expect(seen).toEqual([true, false]);
        expect(first.details.envelope).toContain("CATALOG");
        expect(second.details.envelope).not.toContain("CATALOG");
    });
    it("RF-SEAM-11: a tool-call turn reports gateOpen=false and does NOT consume the one-shot gate", async () => {
        setHelpersSectionVisible(true);
        const seen = [];
        const helpersAlways = async (_s, c) => { seen.push({ gateOpen: c.gateOpen, kind: c.payloadKind }); return undefined; };
        await run(adapter({ helpersAlways }), { code: "", __toolTurn: { tool: "x", inputText: "x()", outputText: "o", isError: false } });
        await run(adapter({ helpersAlways }));
        expect(seen).toEqual([{ gateOpen: false, kind: "tool" }, { gateOpen: true, kind: "script" }]);
    });
    it("RF-SEAM-11: a throwing helpersAlways omits [HELPERS] and never fails the turn", async () => {
        const r = await run(adapter({ helpersAlways: async () => { throw new Error("down"); } }));
        expect(r.details.ok).toBe(true);
        expect(r.details.envelope).not.toContain("[HELPERS]");
    });
});
describe("RF-SEAM-11: outputFor receives the live session", () => {
    it("RF-SEAM-11: the third argument is the session the turn ran on", async () => {
        let language = "";
        await run(adapter({ outputFor: (_r, _l, session) => { language = session.language; return "x"; } }));
        expect(language).toBe("lua");
    });
});
describe("RF-SEAM-17: recordExtras feeds the shared turn recorder", () => {
    it("RF-SEAM-17: indexRendered and turnEvent reach recordLearnerTurn", async () => {
        await run(adapter({ recordExtras: () => ({ indexRendered: true, turnEvent: { caps: ["a"] } }) }));
        expect(L.record[0]).toMatchObject({ indexRendered: true, turnEvent: { caps: ["a"] } });
    });
    it("RF-SEAM-17: without the hook the recorder gets neither field", async () => {
        await run(adapter());
        expect("indexRendered" in L.record[0]).toBe(false);
        expect("turnEvent" in L.record[0]).toBe(false);
    });
    it("RF-SEAM-17: a throwing recordExtras never fails the turn and the record is still written", async () => {
        const r = await run(adapter({ recordExtras: () => { throw new Error("caps down"); } }));
        expect(r.details.ok).toBe(true);
        expect(L.record).toHaveLength(1);
    });
});
describe("RF-SEAM-11: parseContextRead and a tolerant readContext", () => {
    const withRead = (spec, exec) => {
        let result = "unset";
        const session = { ...sessionOf(), execute: async (code) => (code === "" ? exec() : { ok: true, value: "42" }) };
        return run(adapter({
            openSession: async () => session,
            runLearner: async (args) => { result = await args.readContext(); return runLearnerPipeline(args); },
            ...spec,
        })).then(() => result);
    };
    it("RF-SEAM-11: the adapter's parser decodes the read-back (Lua/Python base64 form)", async () => {
        const parsed = await withRead({ parseContextRead: (out) => ({ general: `decoded:${out}`, turn: 3 }) }, async () => ({ ok: true, value: "RAW" }));
        expect(parsed).toEqual({ general: "decoded:RAW", turn: 3 });
    });
    it("RF-SEAM-11: the default parser keeps the JSON form of the other backends", async () => {
        const parsed = await withRead({}, async () => ({ ok: true, value: '{"general":"g","turn":2}' }));
        expect(parsed).toMatchObject({ general: "g", turn: 2 });
    });
    it("RF-SEAM-11: a read that throws degrades to null instead of failing the learner step", async () => {
        const parsed = await withRead({}, async () => { throw new Error("session died"); });
        expect(parsed).toBeNull();
    });
});
describe("RF-SEAM-11: renderMarkdown lets a backend keep its own Markdown options", () => {
    const render = (spec, expanded) => {
        const tool = backendTurnTool(spec);
        const envelope = "## [ENV]\n" + "line\n".repeat(30);
        return tool.renderResult({ content: [{ type: "text", text: envelope }], details: { envelope } }, { expanded }, {});
    };
    it("RF-SEAM-11: the hook receives the expanded envelope or the collapsed preview and its component is returned", () => {
        const seen = [];
        const marker = { marker: true };
        const spec = adapter({ renderMarkdown: (text) => { seen.push(text); return marker; } });
        expect(render(spec, true)).toBe(marker);
        expect(render(spec, false)).toBe(marker);
        expect(seen[0]).toContain("line\nline");
        expect(seen[1].length).toBeLessThan(seen[0].length);
    });
    it("RF-SEAM-11: without the hook the default Markdown component is built", () => {
        expect(render(adapter(), true)).toBeDefined();
    });
});
describe("RF-SEAM-17: recordExtras receives the tool-call context", () => {
    it("RF-SEAM-17: the third argument carries the host context (session manager, cwd) of the turn", async () => {
        let seen;
        await backendTurnTool(adapter({
            recordExtras: (_s, _r, ctx) => { seen = { cwd: ctx?.cwd, hasSessionManager: ctx?.sessionManager !== undefined }; return {}; },
        }))
            .execute("id", { code: "1" }, undefined, undefined, { cwd: root, sessionManager: { getSessionId: () => "s-1" } });
        expect(seen).toEqual({ cwd: root, hasSessionManager: true });
    });
});
