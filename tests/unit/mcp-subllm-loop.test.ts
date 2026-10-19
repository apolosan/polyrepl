// tests/unit/mcp-subllm-loop.test.ts
//
// RF-NMCP-008 + RNF-NMCP-006: EVERY sub-LLM call gets MCP tools through the
// backend choke point (`createHostRegistryBackend`), with a bounded tool loop.
// The registry is scripted (no network); the executor is a real function so
// the loop's message plumbing is exercised, not mocked.

import { describe, expect, it } from "vitest";
import { createHostRegistryBackend, type ToolLoopHooks } from "../../src/rlm/backend.js";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";

type Script = Array<Partial<AssistantMessage> & { toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }> }>;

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
  return {
    seen,
    registry: {
      async complete(_model: Model<string>, context: Context): Promise<AssistantMessage> {
        seen.push(context);
        return assistant(script, seen.length - 1);
      },
    },
  };
}

const MODEL = { id: "test-model" } as Model<string>;

function hooks(over: Partial<ToolLoopHooks> = {}): ToolLoopHooks & { executed: Array<{ name: string; args: Record<string, unknown> }> } {
  const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    executed,
    tools: async () => [{ name: "mcp__fake__echo", description: "echo", parameters: { type: "object", properties: {} } }],
    execute: async (name, args) => {
      executed.push({ name, args });
      return `result:${name}:${JSON.stringify(args)}`;
    },
    maxRounds: 3,
    ...over,
  };
}

describe("RF-NMCP-008: sub-LLM tool loop", () => {
  it("RF-NMCP-008: a tool call is executed and its result feeds the next round", async () => {
    const { registry, seen } = makeRegistry([
      { toolCalls: [{ id: "c1", name: "mcp__fake__echo", arguments: { text: "hi" } }] },
      { content: [{ type: "text", text: "final answer" }] },
    ]);
    const loop = hooks();
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    const out = await backend.complete("do it");
    expect(out).toBe("final answer");
    expect(loop.executed).toEqual([{ name: "mcp__fake__echo", args: { text: "hi" } }]);
    // second round must carry the assistant tool call + the tool result message
    const second = seen[1]!;
    expect(second.tools?.length).toBe(1);
    expect(second.messages.map((m) => m.role)).toEqual(["user", "assistant", "toolResult"]);
    expect(JSON.stringify(second.messages[2])).toContain("result:mcp__fake__echo");
  });

  it("RF-NMCP-008: no tool calls means a single registry round with tools declared", async () => {
    const { registry, seen } = makeRegistry([{ content: [{ type: "text", text: "plain" }] }]);
    const loop = hooks();
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    expect(await backend.complete("p")).toBe("plain");
    expect(seen.length).toBe(1);
    expect(seen[0]!.tools?.length).toBe(1);
    expect(loop.executed).toEqual([]);
  });

  it("RF-NMCP-008: an empty tool list keeps the legacy no-tools call shape", async () => {
    const { registry, seen } = makeRegistry([{ content: [{ type: "text", text: "legacy" }] }]);
    const backend = createHostRegistryBackend(registry, MODEL, undefined, hooks({ tools: async () => [] }));
    expect(await backend.complete("p")).toBe("legacy");
    expect(seen[0]!.tools).toBeUndefined();
  });

  it("RNF-NMCP-006: the loop is bounded by maxRounds even when the model keeps calling tools", async () => {
    const { registry, seen } = makeRegistry([
      { toolCalls: [{ id: "c1", name: "mcp__fake__echo", arguments: {} }] },
    ]);
    const loop = hooks({ maxRounds: 2 });
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    const out = await backend.complete("p");
    expect(seen.length).toBe(3); // initial + 2 tool rounds, then stop
    expect(loop.executed.length).toBe(2);
    expect(typeof out).toBe("string");
  });

  it("RNF-NMCP-006: execute failures become tool results and do not abort the loop", async () => {
    const { registry } = makeRegistry([
      { toolCalls: [{ id: "c1", name: "mcp__fake__echo", arguments: {} }] },
      { content: [{ type: "text", text: "recovered" }] },
    ]);
    const loop = hooks({
      execute: async () => {
        throw new Error("server exploded");
      },
    });
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    expect(await backend.complete("p")).toBe("recovered");
  });

  it("RNF-NMCP-006: parallel tool calls in one round are all executed", async () => {
    const { registry, seen } = makeRegistry([
      {
        toolCalls: [
          { id: "c1", name: "mcp__fake__echo", arguments: { n: 1 } },
          { id: "c2", name: "mcp__fake__echo", arguments: { n: 2 } },
        ],
      },
      { content: [{ type: "text", text: "both done" }] },
    ]);
    const loop = hooks();
    const backend = createHostRegistryBackend(registry, MODEL, undefined, loop);
    expect(await backend.complete("p")).toBe("both done");
    expect(loop.executed.length).toBe(2);
    expect(seen[1]!.messages.filter((m) => m.role === "toolResult").length).toBe(2);
  });
});
