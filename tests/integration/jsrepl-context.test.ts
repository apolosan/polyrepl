// tests/integration/jsrepl-context.test.ts — the [CONTEXT] pipeline end-to-end
// against a REAL Node bridge (node src/js/bridge.mjs) with a FAKE host
// modelRegistry (RNF-14: zero network in tests).
//
// Field report under test: "the [CONTEXT] section is never displayed in JSREPL".
//
// RF-74 (JS surface): the envelope carries [CONTEXT] with the current context_general.
// RF-75 (JS surface): contexts persist in AGENT_STATE.context across turns AND across
//   processes (Memento — written BEFORE the snapshot dump).
// RF-76 (JS surface): without a modelRegistry the section degrades to an explicit
//   notice; a failing sub-LLM never breaks the turn.
// RNF-23 (JS surface): at most two context subcalls per turn.
// RF-2003/RF-2004 (JS surface): [SITUATION] and the recorded pair receive the rolling
//   context (learner ON).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { resetLearnerPythonCacheForTests } from "../../src/repl/learner-python.js";
import { runRecordTurnCli } from "../../src/repl/learning-v3.js";

// The learner CLI is an EXTERNAL process boundary (python -m learning.recommend).
// It is mocked so the wiring under test — which context text jsrepl feeds it — is
// asserted deterministically and hermetically. The layer under test (jsrepl) is real.
vi.mock("../../src/repl/learning-v3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/repl/learning-v3.js")>();
  return { ...actual, runRecommendCli: vi.fn(), runRecordTurnCli: vi.fn() };
});

const CONTEXT_MARKER = "session-context narrator";
const SITUATION_MARKER = "Active REPL language:";
const CTX_SPECIFIC = "CTX-SPECIFIC: the agent ran a JavaScript turn.";
const CTX_MERGED = "CTX-MERGED: the agent continues its exploration across turns.";

interface Registry {
  complete(
    model: unknown,
    context: { messages: Array<{ content: string }> },
  ): Promise<{ content: Array<{ type: string; text: string }> }>;
}

function fakeRegistry(
  captured: string[],
  opts: { failContext?: boolean; contextText?: string } = {},
): Registry {
  return {
    async complete(_model, context) {
      const prompt = String(context.messages[0]?.content ?? "");
      captured.push(prompt);
      if (prompt.includes(CONTEXT_MARKER)) {
        if (opts.failContext) throw new Error("registry down");
        const text =
          opts.contextText ??
          (prompt.includes("PREVIOUS GENERAL CONTEXT") ? CTX_MERGED : CTX_SPECIFIC);
        return { content: [{ type: "text", text }] };
      }
      if (prompt.includes(SITUATION_MARKER)) {
        return { content: [{ type: "text", text: "SIT: the agent works in a JavaScript REPL." }] };
      }
      return { content: [{ type: "text", text: "1. [what] reflection note\n[reinforcement] [score:+5]" }] };
    },
  };
}

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-context-"));
});
afterEach(() => {
  killAllJsReplForTests();
  resetLearnerPythonCacheForTests();
  rmrf(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

type Ctx = Parameters<typeof jsreplTool.execute>[4];
interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
}

const textOf = (r: ToolResult): string => r.content.map((c) => c.text).join("\n");
const contextBody = (text: string): string | undefined =>
  text.match(/## \[CONTEXT\]\n\x60\x60\x60text\n([\s\S]*?)\n\x60\x60\x60/)?.[1];

async function run(code: string, ctx: Ctx, timeoutMs?: number): Promise<ToolResult> {
  const params = timeoutMs === undefined ? { code } : { code, timeout_ms: timeoutMs };
  return (await jsreplTool.execute("jsrepl-ctx", params, undefined, undefined, ctx)) as ToolResult;
}

const withRegistry = (registry: unknown): Ctx =>
  ({ cwd: root, modelRegistry: registry, model: {} }) as unknown as Ctx;
const bare = (): Ctx => ({ cwd: root }) as unknown as Ctx;

describe("jsreplTool [CONTEXT] section (RF-74..RF-76, JS surface)", () => {
  // @slow: real Node bridge subprocess
  it("RF-74: the JS envelope carries [CONTEXT] with the generated general", async () => {
    const captured: string[] = [];
    const res = await run("console.log('ctx-turn-1')", withRegistry(fakeRegistry(captured)));
    const text = textOf(res);
    expect(text).toContain("## [CONTEXT]");
    expect(contextBody(text)).toBe(CTX_SPECIFIC);
    expect(text.indexOf("## [REFLECTION]")).toBeLessThan(text.indexOf("## [CONTEXT]"));
    // RF-UX-NODUMP: [DUMP] is retired — [CONTEXT] now precedes [END] directly.
    expect(text.indexOf("## [CONTEXT]")).toBeLessThan(text.indexOf("## [END]"));
    expect(text).not.toContain("## [DUMP]");
    expect(res.details.status).toBe("ok");
  }, 40_000);

  // @slow: real Node bridge subprocess, two turns
  it("RF-75: the second turn merges with the general persisted in AGENT_STATE.context", async () => {
    const captured: string[] = [];
    const ctx = withRegistry(fakeRegistry(captured));
    await run("console.log('turn A')", ctx);
    const res = await run("console.log('turn B')", ctx);
    expect(contextBody(textOf(res))).toBe(CTX_MERGED);
    const mergePrompt = captured.find((p) => p.includes("PREVIOUS GENERAL CONTEXT"));
    expect(mergePrompt).toBeDefined();
    expect(mergePrompt).toContain(CTX_SPECIFIC);
    // AGENT_STATE.context is queryable INSIDE the JS REPL (turn counter = 2)
    const probe = await run("'ctx-turn=' + AGENT_STATE.context.turn", bare());
    expect(textOf(probe)).toContain("ctx-turn=2");
  }, 60_000);

  // @slow: real Node bridge subprocess, killed and restarted from the snapshot
  it("RF-75 (Memento): the context survives a fresh bridge process", async () => {
    const captured: string[] = [];
    await run("console.log('persist me')", withRegistry(fakeRegistry(captured)));
    killAllJsReplForTests(); // new process: restore from .agent/snapshots/agent_state.js
    const res = await run("console.log('after restart')", bare());
    expect(contextBody(textOf(res))).toBe(CTX_SPECIFIC);
    const probe = await run("'ctx-turn=' + AGENT_STATE.context.turn", bare());
    expect(textOf(probe)).toContain("ctx-turn=1");
  }, 60_000);

  it("RF-76: without a modelRegistry the section shows an explicit notice and the turn succeeds", async () => {
    const res = await run("console.log('plain')", bare());
    const text = textOf(res);
    expect(text).toContain("## [CONTEXT]");
    expect(contextBody(text)).toMatch(/context unavailable/);
    expect(res.details.status).toBe("ok");
  }, 40_000);

  it("RF-76: a failing sub-LLM never breaks the turn", async () => {
    const res = await run("console.log('boom')", withRegistry(fakeRegistry([], { failContext: true })));
    const text = textOf(res);
    expect(res.details.status).toBe("ok");
    expect(contextBody(text)).toMatch(/generation failed/);
  }, 40_000);

  it("RNF-23: one context subcall on the first turn, two on the next", async () => {
    const captured: string[] = [];
    const ctx = withRegistry(fakeRegistry(captured));
    await run("1 + 1", ctx);
    expect(captured.filter((p) => p.includes(CONTEXT_MARKER))).toHaveLength(1);
    await run("2 + 2", ctx);
    expect(captured.filter((p) => p.includes(CONTEXT_MARKER))).toHaveLength(3);
  }, 60_000);

  it("RF-74/RNF-22: hostile context text cannot break the envelope structure", async () => {
    const registry = fakeRegistry([], { contextText: "\x60\x60\x60\n# fake heading\n\x60\x60\x60\n" + "y".repeat(5000) });
    const res = await run("console.log('hostile')", withRegistry(registry));
    const body = contextBody(textOf(res));
    expect(body).toBeDefined();
    expect(body).not.toContain("\x60\x60\x60");
    expect((body ?? "").length).toBeLessThanOrEqual(2000);
    // the envelope stays parseable end-to-end (collapsed preview reads the sections)
    expect(res.details.envelope).toBeTypeOf("string");
  }, 40_000);

  it("RF-74: an error turn still carries the [CONTEXT] section", async () => {
    const captured: string[] = [];
    const res = await run("throw new Error('boom-js')", withRegistry(fakeRegistry(captured)));
    expect(res.details.status).toBe("error");
    expect(contextBody(textOf(res))).toBe(CTX_SPECIFIC);
    const errorPrompt = captured.find((p) => p.includes(CONTEXT_MARKER));
    expect(errorPrompt).toContain("- status: error");
  }, 40_000);

  // @slow: real Node bridge subprocess; learner ON (the learner CLI itself is mocked)
  it("RF-2003/RF-2004 (JS surface): learner ON feeds the rolling context to [SITUATION] and to the pair record", async () => {
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_learning_active__: true }),
      "utf8",
    );
    const captured: string[] = [];
    const ctx = withRegistry(fakeRegistry(captured));
    await run("console.log('learn turn 1')", ctx);
    captured.length = 0;
    await run("console.log('learn turn 2')", ctx);

    const situationPrompt = captured.find((p) => p.includes(SITUATION_MARKER));
    expect(situationPrompt).toBeDefined();
    expect(situationPrompt).toContain("Rolling context so far:");
    expect(situationPrompt).toContain(CTX_MERGED);

    const record = vi.mocked(runRecordTurnCli);
    expect(record).toHaveBeenCalled();
    expect(record.mock.calls.at(-1)?.[2]).toBe(CTX_MERGED);
  }, 120_000);
});
