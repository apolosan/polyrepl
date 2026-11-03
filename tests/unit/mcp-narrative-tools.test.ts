// tests/unit/mcp-narrative-tools.test.ts
//
// RF-NMCP-024 + RF-NMCP-025 — slowness field defect 2026-10-20.
//
// The three per-turn narrative generators ([CONTEXT], [SITUATION],
// [REFLECTION]) must call the sub-LLM WITHOUT the MCP tool surface, because
// declaring 48 tool schemas (~25 KB / ~6.5 K tokens) on every narrative call
// tripled sub-LLM latency while those calls used the surface in 1 of 43
// observed windows. The REPL host-call path keeps the tool-enabled default.
//
// The registry is scripted (no network); the executor is a real function so
// the loop's message plumbing is exercised, not mocked.

import { describe, expect, it } from "vitest";
import {
  createHostRegistryBackend,
  type CompleteOptions,
  type ToolLoopHooks,
} from "../../src/rlm/backend.js";
import { createRlm } from "../../src/rlm/llm-query.js";
import { narrativeQueryFor, narrativeTimeoutMs } from "../../src/repl/rlm-wiring.js";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";

type Script = Array<
  Partial<AssistantMessage> & {
    toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
  }
>;

function assistant(script: Script, index: number): AssistantMessage {
  const step = script[Math.min(index, script.length - 1)]!;
  const content: AssistantMessage["content"] = [];
  if (step.toolCalls) {
    for (const call of step.toolCalls) {
      content.push({ type: "toolCall", id: call.id, name: call.name, arguments: call.arguments });
    }
  }
  if (step.content) content.push(...step.content);
  else if (!step.toolCalls) content.push({ type: "text", text: "done" });
  return {
    role: "assistant",
    content,
    api: "openai-completions",
    provider: "test",
    model: "test-model",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: step.toolCalls ? "toolUse" : "stop",
  } as AssistantMessage;
}

function makeRegistry(script: Script) {
  const seen: Context[] = [];
  const optionsSeen: Array<Record<string, unknown> | undefined> = [];
  return {
    seen,
    optionsSeen,
    registry: {
      async complete(_model: Model<string>, context: Context, options?: unknown): Promise<AssistantMessage> {
        seen.push(context);
        optionsSeen.push(options as Record<string, unknown> | undefined);
        return assistant(script, seen.length - 1);
      },
    },
  };
}

const MODEL = { id: "test-model" } as Model<string>;

/** A hooks object whose tools()/execute() are instrumented spies. */
function spyHooks() {
  const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
  const counter = { toolsCalls: 0 };
  const loop: ToolLoopHooks & { executed: typeof executed; get toolsCalls(): number } = {
    executed,
    async tools() {
      counter.toolsCalls += 1;
      return [{ name: "mcp__fake__echo", description: "echo", parameters: { type: "object", properties: {} } }];
    },
    async execute(name, args) {
      executed.push({ name, args });
      return `result:${name}:${JSON.stringify(args)}`;
    },
    maxRounds: 3,
    get toolsCalls() {
      return counter.toolsCalls;
    },
  };
  return loop;
}

describe("RF-NMCP-024: narrative sub-LLM calls are tool-less", () => {
  it("RF-NMCP-024.1: useTools:false keeps context.tools undefined even when a toolLoop is attached", async () => {
    const { registry, seen } = makeRegistry([{ content: [{ type: "text", text: "narrative" }] }]);
    const backend = createHostRegistryBackend(registry, MODEL, undefined, spyHooks());
    expect(await backend.complete("write prose", { useTools: false })).toBe("narrative");
    expect(seen.length).toBe(1);
    expect(seen[0]!.tools).toBeUndefined();
    expect(seen[0]!.messages.map((m) => m.role)).toEqual(["user"]);
  });

  it("RF-NMCP-024.2: useTools:false never starts a tool round even when the model returns a toolCall", async () => {
    const { registry, seen } = makeRegistry([
      { toolCalls: [{ id: "c1", name: "mcp__fake__echo", arguments: { text: "hi" } }] },
    ]);
    const loop = spyHooks();
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    const out = await backend.complete("write prose", { useTools: false });
    expect(seen.length).toBe(1);
    expect(loop.executed).toEqual([]);
    expect(loop.toolsCalls).toBe(0);
    expect(typeof out).toBe("string");
  });

  it("RF-NMCP-024.3: useTools:false never invokes toolLoop.tools() (no declaredTools I/O)", async () => {
    const { registry } = makeRegistry([{ content: [{ type: "text", text: "x" }] }]);
    const loop = spyHooks();
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    await backend.complete("p", { useTools: false });
    expect(loop.toolsCalls).toBe(0);
  });

  it("RF-NMCP-024.4 (host-path guard): without the flag the tool-enabled default is unchanged", async () => {
    const { registry, seen } = makeRegistry([
      { toolCalls: [{ id: "c1", name: "mcp__fake__echo", arguments: { n: 1 } }] },
      { content: [{ type: "text", text: "with tools" }] },
    ]);
    const loop = spyHooks();
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    expect(await backend.complete("host call")).toBe("with tools");
    expect(seen[0]!.tools?.length).toBe(1);
    expect(loop.toolsCalls).toBe(1);
    expect(loop.executed.length).toBe(1);
  });

  it("RF-NMCP-024.5: explicit useTools:true is equivalent to the default", async () => {
    const { registry, seen } = makeRegistry([{ content: [{ type: "text", text: "explicit" }] }]);
    const loop = spyHooks();
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    expect(await backend.complete("p", { useTools: true })).toBe("explicit");
    expect(seen[0]!.tools?.length).toBe(1);
    expect(loop.toolsCalls).toBe(1);
  });

  it("RF-NMCP-024.6: narrativeQueryFor(undefined) degrades to undefined (notice-only sections stay intact)", () => {
    expect(narrativeQueryFor(null, undefined)).toBeUndefined();
    expect(narrativeQueryFor(undefined, undefined)).toBeUndefined();
  });

  it("RF-NMCP-024.7: narrativeQueryFor issues tool-less, deadline-bounded calls and threads the signal", async () => {
    const captured: Array<{ prompt: string; opts?: CompleteOptions }> = [];
    const fakeRlm = {
      llmQuery: async (prompt: string, opts?: CompleteOptions) => {
        captured.push({ prompt, opts });
        return "ok";
      },
      llmQueryBatched: async () => [],
      rlmQuery: async () => "",
      getBudget: () => ({ subcalls: 0, tokens_in_est: 0, tokens_out_est: 0 }),
      resetBudget: () => {},
    };
    const controller = new AbortController();
    const query = narrativeQueryFor(fakeRlm as never, controller.signal);
    expect(query).toBeTypeOf("function");
    await query!("[CONTEXT] prompt");
    expect(captured.length).toBe(1);
    expect(captured[0]!.prompt).toBe("[CONTEXT] prompt");
    expect(captured[0]!.opts?.useTools).toBe(false);
    expect(captured[0]!.opts?.timeoutMs).toBeGreaterThan(0);
    expect(captured[0]!.opts?.signal).toBe(controller.signal);
  });

  it("RF-NMCP-024.8 (wiring invariant): backends delegate narrative to the shared pipeline, which feeds its generators narrativeQueryFor; host path stays tool-enabled", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = process.cwd();
    // Delegation: every backend hands the narrative phase to the shared pipeline.
    for (const rel of [
      "src/tools/pyrepl.ts",
      "src/tools/jsrepl.ts",
      "src/tools/luarepl.ts",
      "src/tools/shellrepl.ts",
      "src/tools/juliaRepl.ts",
      "src/tools/sbclRepl.ts",
    ]) {
      const src = fs.readFileSync(path.join(root, rel), "utf8");
      expect(src, `${rel} must delegate its narrative phase to runLearnerPipeline`).toContain(
        "runLearnerPipeline(",
      );
    }
    // Wiring: the shared pipeline builds the narrative query via narrativeQueryFor.
    const pipe = fs.readFileSync(path.join(root, "src/repl/learner-pipeline.ts"), "utf8");
    expect(pipe, "pipeline must build its narrative query via narrativeQueryFor").toContain(
      "narrativeQueryFor(",
    );
    // No raw tool-enabled narrative closure may survive (the host handler
    // uses rlm.llmQuery(req.prompt, ...) — a different, host-owned shape).
    expect(
      pipe.includes("rlm.llmQuery(prompt, { signal })"),
      "pipeline: inline tool-enabled narrative closure must be replaced by narrativeQueryFor",
    ).toBe(false);
    // The host-call handler of the three continuation-channel backends keeps
    // the tool-enabled default (RF-NMCP-008 surface for REPL scripts).
    for (const rel of ["src/tools/pyrepl.ts", "src/tools/jsrepl.ts", "src/tools/luarepl.ts"]) {
      const src = fs.readFileSync(path.join(root, rel), "utf8");
      expect(src, `${rel}: host llm_query handler must stay tool-enabled`).toContain(
        "rlm.llmQuery(req.prompt",
      );
    }
  });
});

describe("RF-NMCP-025: narrative sub-LLM deadline", () => {
  it("RF-NMCP-025.1: timeoutMs is forwarded to the provider request options", async () => {
    const { registry, optionsSeen } = makeRegistry([{ content: [{ type: "text", text: "t" }] }]);
    const backend = createHostRegistryBackend(registry, MODEL, undefined, spyHooks());
    await backend.complete("p", { useTools: false, timeoutMs: 1234 });
    expect(optionsSeen[0]?.timeoutMs).toBe(1234);
  });

  it("RF-NMCP-025.2: without timeoutMs no timeout option is sent (host path shape unchanged)", async () => {
    const { registry, optionsSeen } = makeRegistry([{ content: [{ type: "text", text: "t" }] }]);
    const backend = createHostRegistryBackend(registry, MODEL, undefined, spyHooks());
    await backend.complete("p");
    expect(optionsSeen[0] === undefined || optionsSeen[0]?.timeoutMs === undefined).toBe(true);
  });

  it("RF-NMCP-025.3: a provider timeout REJECTS the call so the generator can degrade to a notice", async () => {
    const registry = {
      async complete(): Promise<AssistantMessage> {
        throw new Error("Request timed out.");
      },
    };
    const backend = createHostRegistryBackend(registry as never, MODEL, undefined, spyHooks());
    await expect(backend.complete("p", { useTools: false, timeoutMs: 1 })).rejects.toThrow(/timed out/i);
  });

  it("RF-NMCP-025.4: narrativeTimeoutMs defaults to 20000, honours POLYREPL_RLM_TIMEOUT_MS and rejects junk", () => {
    expect(narrativeTimeoutMs({})).toBe(20000);
    expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "5000" })).toBe(5000);
    expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "not-a-number" })).toBe(20000);
    expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "-1" })).toBe(20000);
    expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "0" })).toBe(20000);
    // Clamped to a sane ceiling: 10 minutes.
    expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "999999999" })).toBe(600000);
    expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "100" })).toBe(100);
  });

  it("RF-NMCP-025.5: rlm.llmQuery threads useTools/timeoutMs through to the backend unchanged", async () => {
    const captured: Array<CompleteOptions | undefined> = [];
    const rlm = createRlm({
      backend: {
        async complete(_prompt: string, opts?: CompleteOptions) {
          captured.push(opts);
          return "ok";
        },
      },
      budget: {},
    });
    await rlm.llmQuery("situation prompt", { useTools: false, timeoutMs: 7777 });
    expect(captured[0]?.useTools).toBe(false);
    expect(captured[0]?.timeoutMs).toBe(7777);
  });
});
