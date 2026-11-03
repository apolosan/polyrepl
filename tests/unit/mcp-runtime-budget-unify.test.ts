/**
 * tests/unit/mcp-runtime-budget-unify.test.ts
 *
 * RF-NMCP-026 — F-SUBSYS-P3-04: the sub-LLM hooks kept an in-memory cap of 16
 * MCP calls per turn while the shipped on-disk contract (RF-NMCP-020) allows
 * exactly ONE, so calls 2..16 paid a full manager round trip only to be refused
 * by the on-disk slot. The contract under test: ONE budget, enforced in memory
 * before the manager is touched, and the two constants agree.
 */
import { describe, expect, it } from "vitest";
import { buildSubLlmToolHooks, DEFAULT_MAX_MCP_CALLS_PER_TURN } from "../../src/mcp/runtime.js";
import { MCP_CALLS_PER_TURN } from "../../src/mcp/turn-budget.js";
import type { McpManager } from "../../src/mcp/manager.js";

interface Counter {
  calls: number;
  normalized: number;
}

function fakeManager(counter: Counter): McpManager {
  return {
    declaredTools: async () => [],
    listServers: () => [],
    toolNames: () => [],
    call: async () => {
      counter.calls += 1;
      return { ok: true, text: "echo-ok" };
    },
    callNormalized: async () => {
      counter.normalized += 1;
      return { ok: true, text: "normalized-ok" };
    },
  } as unknown as McpManager;
}

describe("RF-NMCP-026: one per-turn MCP budget", () => {
  it("RF-NMCP-026: the in-memory allowance equals the shipped on-disk slot", () => {
    expect(DEFAULT_MAX_MCP_CALLS_PER_TURN).toBe(MCP_CALLS_PER_TURN);
  });

  it("RF-NMCP-026: the second sub-LLM MCP call is refused in memory, without a manager round trip", async () => {
    const counter: Counter = { calls: 0, normalized: 0 };
    const hooks = buildSubLlmToolHooks("/proj", { manager: fakeManager(counter) })!;

    const first = await hooks.execute("mcp_call", { server: "demo", tool: "echo", args: {} });
    const second = await hooks.execute("mcp_call", { server: "demo", tool: "echo", args: {} });

    expect(first).toBe("echo-ok");
    expect(second).toMatch(/budget/i);
    expect(counter.calls).toBe(1);
  });

  it("RF-NMCP-026: a normalized direct tool call shares the same single slot", async () => {
    const counter: Counter = { calls: 0, normalized: 0 };
    const hooks = buildSubLlmToolHooks("/proj", { manager: fakeManager(counter) })!;

    expect(await hooks.execute("mcp__demo__echo", {})).toBe("normalized-ok");
    expect(await hooks.execute("mcp__demo__echo", {})).toMatch(/budget/i);
    expect(await hooks.execute("mcp_call", { server: "demo", tool: "echo", args: {} })).toMatch(/budget/i);
    expect(counter.normalized).toBe(1);
    expect(counter.calls).toBe(0);
  });
});
