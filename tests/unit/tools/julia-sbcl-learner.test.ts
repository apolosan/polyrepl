// tests/unit/tools/julia-sbcl-learner.test.ts
//
// RF-JR-93 / RF-LP-93: the Julia and SBCL backends are wired into the
// unsupervised-learner + typesafeai/JEV pipeline exactly like the JS surface.
// Before this fix both tools had ZERO occurrences of learning/JEV, so
// `/polyrepl learning on` and `/polyrepl typesafeai on` were inert on those
// turns: no [LEARNING]/[SITUATION]/[RECOMMENDED_ACTIONS]/[REFLECTION], no
// telemetry, no (environment, action, score) pair and no JEV score.
//
// The real binaries are not required: the session modules are mocked, the RLM
// sub-LLM is stubbed, the learner CLIs and the JEV channel are mocked so the
// battery is hermetic and fast.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// --- Hoisted spies (vi.mock factories are hoisted above imports). ----------
const { juliaExecCalls, sbclExecCalls } = vi.hoisted(() => ({
  juliaExecCalls: [] as string[],
  sbclExecCalls: [] as string[],
}));
const { llmStub } = vi.hoisted(() => ({
  llmStub: vi.fn(async (_prompt: string) => "[reinforcement]\nStub analysis of the turn.\n[score: +7]"),
}));
const { jevExecute } = vi.hoisted(() => ({ jevExecute: vi.fn(async () => "") }));
const { recommendSpy, recordSpy } = vi.hoisted(() => ({
  recommendSpy: vi.fn(),
  recordSpy: vi.fn(),
}));
const { consolidationSpy } = vi.hoisted(() => ({ consolidationSpy: vi.fn() }));
const { credentialSpy } = vi.hoisted(() => ({ credentialSpy: vi.fn() }));

vi.mock("../../../src/repl/julia-session.js", () => ({
  getJuliaSession: () => ({
    execute: async (code: string) => {
      juliaExecCalls.push(code);
      return { ok: true, value: "42" };
    },
  }),
  resetJuliaSessionsForTests: () => undefined,
}));
vi.mock("../../../src/repl/sbcl-session.js", () => ({
  getSbclSession: () => ({
    execute: async (code: string) => {
      sbclExecCalls.push(code);
      return { ok: true, value: "42" };
    },
  }),
  resetSbclSessionsForTests: () => undefined,
}));
vi.mock("../../../src/repl/rlm-wiring.js", () => ({
  buildSessionRlm: () => ({ llmQuery: (prompt: string) => llmStub(prompt) }),
  // RF-NMCP-024: infrastructure-only mock addition — the production module
  // gained this export; the assertion surface of this file is unchanged.
  narrativeQueryFor: (rlm: { llmQuery: (prompt: string, opts?: unknown) => Promise<string> } | null | undefined) =>
    rlm ? (prompt: string) => rlm.llmQuery(prompt, { useTools: false }) : undefined,
}));
vi.mock("../../../src/repl/jev_python_channel.js", () => ({
  createJevPythonChannel: () => ({ execute: jevExecute }),
}));
vi.mock("../../../src/repl/learner-python.js", () => ({
  learnerCliOptionsFor: async () => ({}),
}));
vi.mock("../../../src/repl/credential_env.js", () => ({
  loadIntoEnv: credentialSpy,
  resetCredentialEnvForTests: () => undefined,
}));
vi.mock("../../../src/repl/learning-v3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/repl/learning-v3.js")>();
  return { ...actual, runRecommendCli: recommendSpy, runRecordTurnCli: recordSpy };
});
vi.mock("../../../src/repl/learning-telemetry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/repl/learning-telemetry.js")>();
  return { ...actual, triggerConsolidationIfLearning: consolidationSpy };
});

const { juliaReplTool } = await import("../../../src/tools/juliaRepl.js");
const { sbclReplTool } = await import("../../../src/tools/sbclRepl.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
const { resetLearnerPipelineForTests } = await import("../../../src/repl/learner-pipeline.js");

function writeLearningState(root: string, active: boolean): void {
  const dir = join(root, ".agent");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "polyrepl-state.json"), JSON.stringify({ __polyrepl_learning_active__: active }), "utf8");
}

function writeLearningCard(root: string): void {
  const dir = join(root, ".agent", "learning");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "status.json"),
    JSON.stringify({ v: 1, turns: 25, min_samples: 20, candidates: 2 }),
    "utf8",
  );
}

async function runTool(
  tool: { execute: (...args: any[]) => Promise<{ details?: Record<string, unknown> }> },
  root: string,
): Promise<string> {
  const result = await tool.execute("call-id", { code: "x = 1" }, undefined, undefined, { cwd: root });
  return String((result.details as { envelope?: string } | undefined)?.envelope ?? "");
}

let root = "";
const originalJev = process.env.POLYREPL_JEV_ALL;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "polyrepl-julia-lisp-learner-"));
  setHelpersSectionVisible(true);
  resetLearnerPipelineForTests();
  vi.clearAllMocks();
  juliaExecCalls.length = 0;
  sbclExecCalls.length = 0;
  delete process.env.POLYREPL_JEV_ALL;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (originalJev === undefined) delete process.env.POLYREPL_JEV_ALL;
  else process.env.POLYREPL_JEV_ALL = originalJev;
});

describe("RF-JR-93: Julia learner + JEV wiring", () => {
  it("learning ON renders [LEARNING]/[SITUATION]/[CONTEXT]/[REFLECTION], records the pair and writes telemetry", async () => {
    writeLearningState(root, true);
    writeLearningCard(root);

    const envelope = await runTool(juliaReplTool, root);

    expect(envelope).toContain("## [LEARNING]");
    expect(envelope).toContain("## [SITUATION]");
    expect(envelope).toContain("## [CONTEXT]");
    expect(envelope).toContain("## [REFLECTION]");
    // Recommendations refresh + (env, action, score) pair are wired.
    expect(recommendSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);
    // runRecordTurnCli(projectRoot, envText, actionText, score, turn, opts)
    expect(recordSpy.mock.calls[0]?.[3]).toBe(7);
    // Telemetry row produced for the turn.
    expect(existsSync(join(root, ".agent", "learning", "telemetry.jsonl"))).toBe(true);
    expect(readFileSync(join(root, ".agent", "learning", "telemetry.jsonl"), "utf8").trim().split("\n").length).toBe(1);
    // [CONTEXT] write-back went through the Julia snippet (base64 JSON frame).
    expect(juliaExecCalls.some((code) => code.includes("base64decode") && code.includes("context"))).toBe(true);
    // RF-typesafeai-credential-ts parity: the credential loader runs before the
    // JEV channel so a Julia-only process still sees TYPESAFE_API_KEY.
    expect(credentialSpy).toHaveBeenCalledTimes(1);
  });

  it("learning OFF omits [LEARNING]/[SITUATION] and never calls the learner CLI, but still reflects", async () => {
    writeLearningState(root, false);

    const envelope = await runTool(juliaReplTool, root);

    expect(envelope).not.toContain("## [LEARNING]");
    expect(envelope).not.toContain("## [SITUATION]");
    expect(envelope).toContain("## [CONTEXT]");
    expect(envelope).toContain("## [REFLECTION]");
    expect(recommendSpy).not.toHaveBeenCalled();
    expect(recordSpy).not.toHaveBeenCalled();
  });

  it("RF-typesafeai-toggle-reflect: typesafeai ON reaches the JEV channel for the [reinforcement] score", async () => {
    writeLearningState(root, false);
    process.env.POLYREPL_JEV_ALL = "1";

    const envelope = await runTool(juliaReplTool, root);

    expect(envelope).toContain("## [REFLECTION]");
    expect(jevExecute).toHaveBeenCalled();
  });
});

describe("RF-LP-93: SBCL learner + JEV wiring", () => {
  it("learning ON renders the learner sections and writes the Lisp context frame", async () => {
    writeLearningState(root, true);
    writeLearningCard(root);

    const envelope = await runTool(sbclReplTool, root);

    expect(envelope).toContain("## [LEARNING]");
    expect(envelope).toContain("## [SITUATION]");
    expect(envelope).toContain("## [CONTEXT]");
    expect(envelope).toContain("## [REFLECTION]");
    expect(recommendSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy.mock.calls[0]?.[3]).toBe(7);
    expect(existsSync(join(root, ".agent", "learning", "telemetry.jsonl"))).toBe(true);
    // [CONTEXT] write-back went through the SBCL snippet (base64 JSON frame).
    expect(sbclExecCalls.some((code) => code.includes("base64-decode-string") && code.includes("context"))).toBe(true);
    expect(credentialSpy).toHaveBeenCalledTimes(1);
  });
});
