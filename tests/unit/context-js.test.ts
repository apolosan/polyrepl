// RF-74/RF-75/RF-76/RF-94/RF-204 (JS surface) + RNF-22/RNF-24: the rolling
// session [CONTEXT] pipeline must exist for the JS backend exactly as it does for
// Lua and Python.
//
// Field report under test: "the [CONTEXT] section is never displayed in JSREPL".
// Root cause: src/tools/jsrepl.ts never ran the RF-72..RF-76 pipeline, so the
// envelope was built without `context` (section omitted) and generateSituation
// always received contextGeneral: "" (the [SITUATION] narrative was context-blind).
//
// The generated snippets are EXECUTED, not string-matched: the real bridge wraps
// user code as new AsyncFunction("AGENT_STATE", "helpers", body) (RF-798), which is
// exactly the contract this harness reproduces.
import { describe, expect, it } from "vitest";
import {
  CONTEXT_CAP,
  buildGeneralPrompt,
  buildJsContextReadSnippet,
  buildJsContextWriteSnippet,
  buildSpecificPrompt,
  generateContext,
  parseJsContextReadOutput,
  type ActionEvidence,
  type AgentContextState,
} from "../../src/repl/context.js";
import { buildCollapsedPreview, buildEnvelope, type EnvelopeInput } from "../../src/repl/envelope.js";

const AsyncFunctionCtor = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...callArgs: unknown[]) => Promise<unknown>;

const action: ActionEvidence = { input: "console.log(1)", output: "1", ok: true, durationMs: 7 };

/** Execute a generated snippet under the bridge evaluation contract (RF-798). */
async function runSnippet(snippet: string, state: Record<string, unknown>): Promise<{ output: string; returned: unknown }> {
  const logs: string[] = [];
  const orig = console.log;
  console.log = ((...args: unknown[]) => {
    logs.push(args.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(" "));
  }) as typeof console.log;
  try {
    const fn = new AsyncFunctionCtor("AGENT_STATE", "helpers", snippet);
    const returned = await fn(state, {});
    return { output: logs.join("\n"), returned };
  } finally {
    console.log = orig;
  }
}

const ctxState = (general: string, turn: number): AgentContextState => ({
  general,
  specific: general,
  turn,
  updated_at: "2026-10-06T00:00:00.000Z",
});

describe("RF-75 (JS surface): AGENT_STATE.context transfer snippets", () => {
  it("RF-75: the write snippet persists AGENT_STATE.context and the read snippet returns it", async () => {
    const state = ctxState("agent is auditing the JS context pipeline", 3);
    const agentState: Record<string, unknown> = {};
    const written = await runSnippet(buildJsContextWriteSnippet(state), agentState);
    expect(written.returned).toBeUndefined();
    expect(agentState.context).toEqual(state);
    const read = await runSnippet(buildJsContextReadSnippet(), agentState);
    expect(parseJsContextReadOutput(read.output)).toEqual({ general: state.general, turn: 3 });
  });

  const hostile = [
    "double \" quote",
    "single ' quote",
    "backslash \\ end",
    "backtick ` and template ${not_evaluated}",
    "line\nbreak",
    "crlf\r\nbreak",
    "lua long-string close ]] and html comment -->",
    "</script><script>alert(1)</script>",
    "emoji 🚀 accents ação çedilla",
    "line separator \u2028 and paragraph \u2029",
    "control char \u0007 bell",
  ];
  it.each(hostile)("RF-75: the write snippet is injection-safe (%#)", async (text) => {
    const state = ctxState(text, 1);
    const agentState: Record<string, unknown> = {};
    await runSnippet(buildJsContextWriteSnippet(state), agentState);
    const read = await runSnippet(buildJsContextReadSnippet(), agentState);
    expect(parseJsContextReadOutput(read.output)?.general).toBe(text);
  });

  it("RF-75: the write snippet leaves the bridge return-injection inert", async () => {
    const snippet = buildJsContextWriteSnippet(ctxState("g", 1));
    expect(snippet.trimEnd().endsWith(";")).toBe(true);
    expect(snippet.trimStart().startsWith("return")).toBe(false);
    const agentState: Record<string, unknown> = {};
    const run = await runSnippet(snippet, agentState);
    expect(run.returned).toBeUndefined();
    expect(run.output).toBe("");
  });

  const absent = [
    ["missing key", { other: 1 }],
    ["non-object context", { context: "not-an-object" }],
    ["general not a string", { context: { general: 42, turn: 2 } }],
    ["empty general", { context: { general: "", turn: 2 } }],
  ] as Array<[string, Record<string, unknown>]>;
  it.each(absent)("RF-75/RNF-24: the read snippet prints no frame for %s", async (_label, state) => {
    const read = await runSnippet(buildJsContextReadSnippet(), state);
    expect(read.output.trim()).toBe("");
    expect(parseJsContextReadOutput(read.output)).toBeNull();
  });
});

describe("RF-75 (JS surface): parseJsContextReadOutput", () => {
  const cases: Array<[string, string, { general: string; turn: number } | null]> = [
    ["empty output", "", null],
    ["whitespace only", "   \n  ", null],
    ["unrelated noise", "banner line\nanother line", null],
    ["json without general", "{\"turn\":2}", null],
    ["general not a string", "{\"general\":42,\"turn\":2}", null],
    ["empty general", "{\"general\":\"\",\"turn\":2}", null],
    ["missing turn", "{\"general\":\"G\"}", { general: "G", turn: 0 }],
    ["turn not a number", "{\"general\":\"G\",\"turn\":\"9\"}", { general: "G", turn: 0 }],
    ["decorated frame", "banner\n{\"general\":\"G\",\"turn\":4}\ntrailer", { general: "G", turn: 4 }],
    ["last valid frame wins", "{\"general\":\"OLD\",\"turn\":1}\n{\"general\":\"NEW\",\"turn\":2}", { general: "NEW", turn: 2 }],
  ];
  it.each(cases)("RF-75: %s", (_label, output, expected) => {
    expect(parseJsContextReadOutput(output)).toEqual(expected);
  });
});

describe("RF-94/RF-204 (JS surface): prompt framing", () => {
  it("RF-94: the specific prompt is framed as JavaScript and fences the script as javascript", () => {
    const prompt = buildSpecificPrompt(action, "js");
    expect(prompt).toContain("JavaScript REPL");
    expect(prompt).toContain("INPUT (JavaScript script, may be truncated)");
    expect(prompt).toContain("\x60\x60\x60javascript");
    expect(prompt).toContain("console.log(1)");
    expect(prompt).not.toContain("Lua script");
    expect(prompt).not.toContain("Python script");
  });

  it("RF-94/RF-IO-15: the JS prompt language directive follows the requested UI locale", () => {
    expect(buildSpecificPrompt(action, "js")).toContain("Plain American English");
    expect(buildSpecificPrompt(action, "js", "pt-br")).toContain("Português brasileiro");
    expect(buildGeneralPrompt("S", "P", "js", "pt-br")).toContain("Português brasileiro");
  });

  it("RF-204: the merge prompt frames the narrator as JavaScript and embeds both texts", () => {
    const prompt = buildGeneralPrompt("SPECIFIC-TEXT", "PREVIOUS-GENERAL-TEXT", "js");
    expect(prompt).toContain("JavaScript REPL");
    expect(prompt).toContain("SPECIFIC-TEXT");
    expect(prompt).toContain("PREVIOUS-GENERAL-TEXT");
    expect(prompt).not.toContain("Lua REPL");
    expect(prompt).not.toContain("Python REPL");
  });
});

describe("RF-73/RF-76/RNF-22 (JS surface): generateContext", () => {
  it("RF-73/RNF-22: the JS pipeline caps the general and counts the turn", async () => {
    const calls: string[] = [];
    const llm = async (prompt: string): Promise<string> => {
      calls.push(prompt);
      return "y".repeat(CONTEXT_CAP * 3);
    };
    const first = await generateContext(action, null, llm, undefined, "js");
    expect(first.llmUsed).toBe(true);
    expect(first.merged).toBe(false);
    expect(calls).toHaveLength(1);
    expect(first.state?.general).toHaveLength(CONTEXT_CAP);
    expect(first.state?.turn).toBe(1);
    expect(calls[0]).toContain("JavaScript REPL");
    const second = await generateContext(
      action,
      { general: first.state?.general ?? "", turn: 1 },
      llm,
      undefined,
      "js",
    );
    expect(second.merged).toBe(true);
    expect(second.state?.turn).toBe(2);
    expect(calls).toHaveLength(3);
  });

  it("RF-76: a failed JS merge keeps the current specific and reports the notice", async () => {
    let call = 0;
    const llm = async (): Promise<string> => {
      call += 1;
      if (call === 2) throw new Error("merge boom");
      return "SPECIFIC-TEXT";
    };
    const res = await generateContext(action, { general: "OLD-GENERAL", turn: 4 }, llm, undefined, "js");
    expect(res.merged).toBe(false);
    expect(res.state?.general).toBe("SPECIFIC-TEXT");
    expect(res.notice).toMatch(/merge failed/);
  });

  it("RF-76: without a sub-LLM the JS pipeline degrades with the explicit notice", async () => {
    const res = await generateContext(action, null, undefined, undefined, "js");
    expect(res.state).toBeNull();
    expect(res.llmUsed).toBe(false);
    expect(res.notice).toMatch(/context unavailable/);
  });
});

describe("RF-74 (JS surface): envelope rendering", () => {
  const base: EnvelopeInput = {
    env: { lang: "js", node: "24.16.0", rep: "node bridge.mjs", polyrepl: "0.0.0" },
    stateKeys: [],
    agentVersion: 1,
    input: "1 + 1",
    output: "2",
    reflection: "1. [what] note",
    dump: { ok: true, path: ".agent/snapshots/agent_state.js", bytes: 10, keyCount: 0 },
  };

  it("RF-74: [CONTEXT] is omitted when undefined and ordered before [END] when present", () => {
    expect(buildEnvelope(base)).not.toContain("## [CONTEXT]");
    const text = buildEnvelope({ ...base, context: "CTX-BODY" });
    expect(text).toContain("## [CONTEXT]");
    expect(text).toMatch(/## \[CONTEXT\]\n\x60\x60\x60text\nCTX-BODY/);
    expect(text.indexOf("## [REFLECTION]")).toBeLessThan(text.indexOf("## [CONTEXT]"));
    // RF-UX-NODUMP: [DUMP] is retired — [CONTEXT] now precedes [END] directly.
    expect(text.indexOf("## [CONTEXT]")).toBeLessThan(text.indexOf("## [END]"));
    expect(text).not.toContain("## [DUMP]");
  });

  it("RF-74: the JS collapsed preview surfaces the [CONTEXT] narrative", () => {
    // RF-UX-CTX: the collapsed frame carries the narrative, not a line count.
    const text = buildEnvelope({ ...base, context: "line one\nline two" });
    const preview = buildCollapsedPreview(text, "js");
    expect(preview).toContain("line one");
    expect(preview).toContain("line two");
    expect(preview).not.toContain("CONTEXT: 2 ln");
  });
});
