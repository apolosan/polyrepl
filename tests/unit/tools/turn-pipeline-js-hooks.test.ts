// tests/unit/tools/turn-pipeline-js-hooks.test.ts
//
// RF-SEAM-11 — Stage 4 of 5_STAGE_PLAN: what the JS migration needs on top of the Stage 3 hooks —
// the learner receives the script's `returns`, and the tool schema keeps the backend's own
// description for the `code` parameter.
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

beforeEach(() => {
  resetTurnPipelineForTests();
});

describe("RF-SEAM-11: result.returns reaches the learner pipeline", () => {
  it("RF-SEAM-11: a successful script's returns are forwarded, a failed one forwards none", async () => {
    await run(adapter({ runScript: async () => ({ ok: true, value: "x", returns: ["1", "2"] }) }));
    expect(L.args[0]!.returns).toEqual(["1", "2"]);
    await run(adapter({ runScript: async () => ({ ok: false, value: "", error: "boom", returns: ["9"] }) }));
    expect("returns" in L.args[1]!).toBe(false);
  });

  it("RF-SEAM-11: a backend that reports no returns passes the learner no returns key (Julia/SBCL shape)", async () => {
    await run(adapter());
    expect("returns" in L.args[0]!).toBe(false);
  });
});

describe("RF-SEAM-11: codeDescription keeps the backend's own schema text", () => {
  const desc = (spec: BackendTurnAdapter): string =>
    ((backendTurnTool(spec) as unknown as { parameters: { properties: { code: { description: string } } } }).parameters.properties.code.description);

  it("RF-SEAM-11: the adapter text replaces the generated one", () => {
    expect(desc(adapter({ codeDescription: "JavaScript source to execute. Last expression value is rendered." }))).toBe(
      "JavaScript source to execute. Last expression value is rendered.",
    );
  });

  it("RF-SEAM-11: without it the generated provider sentence stays", () => {
    expect(desc(adapter())).toBe("Lua source code to execute");
  });
});

describe("RF-SEAM-11: truncateEnvelope lets a backend own the 50KB / 2000-line gate call", () => {
  it("RF-SEAM-11: the adapter's truncation result is what toolText and details see", async () => {
    let seenEnvelope = "";
    let toolTextSaw: unknown;
    const r = await run(adapter({
      truncateEnvelope: (envelope) => {
        seenEnvelope = envelope;
        return { truncated: true, content: "CUT-CONTENT" } as never;
      },
      toolText: (c) => { toolTextSaw = c.truncation.content; return c.baseOutput; },
    }));
    expect(seenEnvelope).toContain("## [END]");
    expect(toolTextSaw).toBe("CUT-CONTENT");
    expect(r.details.truncated).toBe(true);
    expect(r.details.fullPath).toContain("last-full-output.log");
  });
});
