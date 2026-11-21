// tests/unit/tools/turn-pipeline-shell-hooks.test.ts
//
// RF-SEAM-11 — Stage 3 of 5_STAGE_PLAN: what the SHELL migration needs on top of the Stage 2 hooks —
// a result `meta` channel, a dump BEFORE the learner step, an after-record hook, the model-facing
// text hook, extra tool parameters, and a plumbing flag for the pipeline's own context turns.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const L = vi.hoisted(() => ({ calls: [] as string[], args: [] as Array<Record<string, unknown>> }));
vi.mock("../../../src/repl/learner-pipeline.js", () => ({
  runLearnerPipeline: async (args: Record<string, unknown>) => {
    L.calls.push("learner");
    L.args.push(args);
    return {
      turnOutput: "[OUTPUT-FROM-LEARNER]",
      learningSections: { learning: undefined, situation: undefined, recommendedActions: undefined },
      contextSection: undefined, reflection: undefined, contextGeneral: undefined,
      situationFresh: undefined, learningActive: false, learnerPython: undefined,
    };
  },
  recordLearnerTurn: async () => undefined,
}));

const { backendTurnTool } = await import("../../../src/tools/turn-pipeline.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
const { journalPathFor } = await import("../../../src/repl/journal.js");
const { buildEnvelope } = await import("../../../src/repl/envelope.js");
const { SESSION_PORT_MARKER } = await import("../../../src/repl/session-port.js");
const { runLearnerPipeline } = await import("../../../src/repl/learner-pipeline.js");
const { appendEvent } = await import("../../../src/repl/journal.js");
const { capModelText } = await import("../../../src/tools/model-text-cap.js");
const rejectCapped = (envelope: string, projectRoot: string): never => { throw new Error(capModelText(envelope, projectRoot).text); };
import { readFileSync, existsSync } from "node:fs";
import type { SessionPort } from "../../../src/repl/session-port.js";
import type { BackendTurnAdapter } from "../../../src/tools/turn-pipeline.js";

let root = "";
const sessionOf = (ok = true): SessionPort => ({
  [SESSION_PORT_MARKER]: true,
  language: "lua",
  projectRoot: root,
  start: () => undefined,
  execute: async () => {
    L.calls.push("execute");
    return ok ? { ok: true, value: "42" } : { ok: false, value: "", error: "boom" };
  },
  kill: () => undefined,
}) as unknown as SessionPort;

function adapter(overrides: Partial<BackendTurnAdapter> = {}): BackendTurnAdapter {
  return {
    language: "lua", toolName: "t", toolLabel: "T", description: "d", promptSnippet: "p", promptGuidelines: [],
    versionHint: "1", providerName: "Lua", installHint: "", renderCallLabel: "lua script",
    env: () => ({ lang: "lua", lua: "5.4", rep: "lua -i", polyrepl: "1.0.0" } as never),
    openSession: async () => { L.calls.push("open"); return sessionOf(); },
    contextReadSnippet: () => "", contextWriteSnippet: () => "", helpersCatalog: () => "HELPERS-A",
    prepare: async () => undefined, resolveTimeout: (raw) => raw ?? 120_000, timeoutHint: "",
    abortGuard: () => undefined,
    toolTurn: (payload) => ({ ok: !payload.tool.isError, value: payload.tool.outputText }),
    journalSessionError: () => undefined,
    envelope: (sections, ctx) => { L.calls.push("envelope"); return buildEnvelope(sections as never, ctx); },
    infraFailure: (projectRoot, input, error) => {
      appendEvent(journalPathFor(projectRoot), { event: "session_error", error: String(error) });
      return { content: [{ type: "text" as const, text: `INFRA ${String(error)}` }], details: { ok: false } };
    },
    runLearner: (args) => runLearnerPipeline(args as never) as never,
    ...overrides,
  };
}

const run = async (spec: BackendTurnAdapter, params: Record<string, unknown> = { code: "1 + 1" }): Promise<any> =>
  (backendTurnTool(spec) as unknown as { execute: (...a: unknown[]) => Promise<any> }).execute("id", params, undefined, undefined, { cwd: root });
const journal = (): string => (existsSync(journalPathFor(root)) ? readFileSync(journalPathFor(root), "utf8") : "");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pipe-hooks-"));
  L.calls = [];
  L.args = [];
  setHelpersSectionVisible(false);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const { resetTurnPipelineForTests } = await import("../../../src/tools/turn-pipeline.js");
import { Type } from "typebox";

beforeEach(() => {
  resetTurnPipelineForTests();
});

const ok = { ok: true, value: "42", meta: { exitCode: 0, tag: "T" } };

describe("RF-SEAM-11: result.meta travels from runScript to every later hook", () => {
  it("RF-SEAM-11: snapshotTurn, envFor, toolText and buildDetails all receive the meta runScript returned", async () => {
    const seen: Record<string, unknown> = {};
    await run(adapter({
      runScript: async () => ok,
      snapshotTurn: async (_s, c) => { seen.snapshot = c.result.meta; return { stateKeys: [], dump: { ok: false as const, reason: "x" }, agentVersion: 1 }; },
      envFor: (_s, result) => { seen.env = result?.meta; return { lang: "lua", lua: "5", rep: "lua -i", polyrepl: "1" } as never; },
      toolText: (c) => { seen.text = c.result.meta; return c.baseOutput; },
      buildDetails: (c) => { seen.details = c.result.meta; return { ok: c.ok }; },
    }));
    for (const key of ["snapshot", "env", "text", "details"]) expect(seen[key], key).toEqual(ok.meta);
  });
});

describe("RF-SEAM-11: snapshotBeforeLearner moves the dump ahead of the learner step", () => {
  it("RF-SEAM-11: the learner receives the REAL keys and dumpOk=dump.ok, and snapshotTurn ran first", async () => {
    await run(adapter({
      snapshotBeforeLearner: true,
      snapshotTurn: async () => { L.calls.push("snapshotTurn"); return { stateKeys: ["k1", "k2"], dump: { ok: false as const, reason: "no file" }, agentVersion: 3 }; },
    }));
    expect(L.calls.indexOf("snapshotTurn")).toBeLessThan(L.calls.indexOf("learner"));
    expect(L.args[0]!.stateKeys).toEqual(["k1", "k2"]);
    expect(L.args[0]!.dumpOk).toBe(false);
  });

  it("RF-SEAM-11: without the flag the dump stays AFTER the learner (legacy Lua/Python/JS order)", async () => {
    await run(adapter({
      snapshotTurn: async () => { L.calls.push("snapshotTurn"); return { stateKeys: ["k"], dump: { ok: true as const, path: "p", bytes: 1, keyCount: 1 }, agentVersion: 2 }; },
    }));
    expect(L.calls.indexOf("snapshotTurn")).toBeGreaterThan(L.calls.indexOf("learner"));
  });

  it("RF-SEAM-11: previous-turn keys still reach the learner as prevStateKeys under the flag", async () => {
    const snap = (keys: string[]) => async () => ({ stateKeys: keys, dump: { ok: true as const, path: "p", bytes: 1, keyCount: keys.length }, agentVersion: 2 });
    await run(adapter({ snapshotBeforeLearner: true, snapshotTurn: snap(["a"]) }));
    await run(adapter({ snapshotBeforeLearner: true, snapshotTurn: snap(["a", "b"]) }));
    expect(L.args[1]!.prevStateKeys).toEqual(["a"]);
    expect(L.args[1]!.stateKeys).toEqual(["a", "b"]);
  });
});

describe("RF-SEAM-11: afterEnvelope runs after the learner record and before the rejection", () => {
  it("RF-SEAM-11: it receives the envelope and result, and its failure is journaled, never fatal", async () => {
    let seen = "";
    const r = await run(adapter({ afterEnvelope: async (c) => { seen = c.envelope; throw new Error("marker down"); } }));
    expect(seen).toContain("## [END]");
    expect(r.details.ok).toBe(true);
    expect(journal()).toContain("after_envelope_failed");
  });

  it("RF-SEAM-11: it still runs when a failed script is about to be rejected", async () => {
    const after = vi.fn(async () => undefined);
    await expect(run(adapter({ afterEnvelope: after, rejectFailure: rejectCapped, openSession: async () => sessionOf(false) }))).rejects.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
  });
});

describe("RF-SEAM-11: toolText owns the model-facing text", () => {
  it("RF-SEAM-11: the hook output replaces content[0].text and receives the base output and truncation facts", async () => {
    let facts: Record<string, unknown> = {};
    const r = await run(adapter({
      toolText: (c) => { facts = { kind: c.payloadKind, truncated: c.truncation.truncated }; return `${c.baseOutput}\nTRAILER`; },
    }));
    expect(r.content[0].text.endsWith("TRAILER")).toBe(true);
    expect(facts).toEqual({ kind: "script", truncated: false });
  });
});

describe("RF-SEAM-11: extraParams extend the tool schema and reach runScript", () => {
  it("RF-SEAM-11: the schema exposes the extra property and params arrive in the script context", async () => {
    let got: unknown;
    const spec = adapter({
      extraParams: { unsafe_confirm: Type.Optional(Type.Boolean({ description: "x" })) },
      runScript: async (_s, c) => { got = c.params.unsafe_confirm; return { ok: true, value: "" }; },
    });
    const tool = backendTurnTool(spec) as unknown as { parameters: { properties: Record<string, unknown> } };
    expect(Object.keys(tool.parameters.properties).sort()).toEqual(["code", "timeout_ms", "unsafe_confirm"]);
    await run(spec, { code: "x", unsafe_confirm: true });
    expect(got).toBe(true);
  });

  it("RF-SEAM-11: without extraParams the schema stays code + timeout_ms", () => {
    const tool = backendTurnTool(adapter()) as unknown as { parameters: { properties: Record<string, unknown> } };
    expect(Object.keys(tool.parameters.properties).sort()).toEqual(["code", "timeout_ms"]);
  });
});

describe("RF-SEAM-11: the pipeline's own context turns are flagged as plumbing", () => {
  it("RF-SEAM-11: readContext/writeContext call execute with plumbing=true so a backend can skip shared-state churn", async () => {
    const calls: Array<{ code: string; plumbing?: boolean }> = [];
    const session = {
      ...sessionOf(),
      execute: async (code: string, o: { plumbing?: boolean }) => { calls.push({ code, plumbing: o.plumbing }); return { ok: true, value: "" }; },
    } as unknown as SessionPort;
    const spec = adapter({ openSession: async () => session, runLearner: async (args: any) => { await args.readContext(); await args.writeContext({}); return runLearnerPipeline(args) as never; } });
    await run(spec);
    const ctxCalls = calls.filter((c) => c.code === "");
    expect(ctxCalls.length).toBeGreaterThanOrEqual(2);
    expect(ctxCalls.every((c) => c.plumbing === true)).toBe(true);
  });
});

describe("RF-SEAM-11: toolTurn may be async and sees the session (tool-call payloads keep their prelude)", () => {
  it("RF-SEAM-11: an async toolTurn receives {session, projectRoot, params} and its meta reaches later hooks", async () => {
    let seen: { language?: string; root?: string; unsafe?: unknown } = {};
    let meta: unknown;
    await run(adapter({
      toolTurn: async (payload, c) => {
        seen = { language: c?.session.language, root: c?.projectRoot, unsafe: c?.params.unsafe_confirm };
        return { ok: !payload.tool.isError, value: payload.tool.outputText, meta: { from: "tool" } };
      },
      buildDetails: (c) => { meta = c.result.meta; return { ok: c.ok }; },
    }), { code: "", unsafe_confirm: true, __toolTurn: { tool: "x", inputText: "x()", outputText: "o", isError: false } });
    expect(seen).toEqual({ language: "lua", root, unsafe: true });
    expect(meta).toEqual({ from: "tool" });
  });
});

describe("RF-SEAM-11: TurnSnapshot.remember keeps the previous keys even when the dump failed", () => {
  const failedDump = (remember: boolean | undefined) => async () => ({
    stateKeys: ["k"], dump: { ok: false as const, reason: "no file" }, agentVersion: 1, ...(remember === undefined ? {} : { remember }),
  });
  it("RF-SEAM-11: remember=true stores the keys for the next turn's prevStateKeys", async () => {
    await run(adapter({ snapshotBeforeLearner: true, snapshotTurn: failedDump(true) }));
    await run(adapter({ snapshotBeforeLearner: true, snapshotTurn: failedDump(true) }));
    expect(L.args[1]!.prevStateKeys).toEqual(["k"]);
  });
  it("RF-SEAM-11: by default a failed dump does NOT update the remembered keys", async () => {
    await run(adapter({ snapshotBeforeLearner: true, snapshotTurn: failedDump(undefined) }));
    await run(adapter({ snapshotBeforeLearner: true, snapshotTurn: failedDump(undefined) }));
    expect(L.args[1]!.prevStateKeys).toBeUndefined();
  });
});
