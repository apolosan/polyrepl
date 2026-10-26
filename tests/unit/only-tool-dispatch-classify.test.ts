// RF-ONLYTOOL-ANY-06..12 (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3): the pre-flight
// classifier for onlyTool dispatch — Dependency Injection pattern (design-patterns
// MCP, 2026-10-26): all registry data is injected, so the classifier is pure and
// every failure mode is unit-testable without a backend.
//
// RED-first (AGENTS.md Restriction 2): written before src/repl/only-tool-dispatch.ts
// exists. The contract: classify ONLY → a bounded (<= 500 chars) actionable message
// or undefined (dispatch); never a throw, never a full registry dump.
import { describe, expect, it } from "vitest";
import {
  MAX_DISPATCH_ERROR_CHARS,
  classifyOnlyToolDispatch,
} from "../../src/repl/only-tool-dispatch.js";

describe("RF-ONLYTOOL-ANY: pre-flight classification of a nested tool dispatch", () => {
  it("RF-ANY-09: polyrepl as target returns a self-recursion message, never dispatches", () => {
    const msg = classifyOnlyToolDispatch({
      tool: "polyrepl",
      callable: ["polyrepl", "read"],
      executeToolAvailable: true,
    });
    expect(msg).toBeDefined();
    expect(msg).toMatch(/cannot be its own target/);
  });

  it("RF-ANY-07: a host without executeTool yields the pi-version hint, not a TypeError", () => {
    const msg = classifyOnlyToolDispatch({
      tool: "read",
      callable: ["read"],
      executeToolAvailable: false,
    });
    expect(msg).toBeDefined();
    expect(msg).toMatch(/pi/);
    expect(msg).toMatch(/0\.99/);
    expect(msg).toMatch(/Upgrade pi/);
  });

  it("RF-ANY-12: an empty callable set is reported as a misconfigured session, not as dispatchable", () => {
    const msg = classifyOnlyToolDispatch({
      tool: "read",
      callable: [],
      executeToolAvailable: true,
    });
    expect(msg).toBeDefined();
    expect(msg).toMatch(/no callable tools/);
  });

  it("RF-ANY-06a: an inactive KNOWN built-in names the recovery command /polyrepl builtin on", () => {
    const msg = classifyOnlyToolDispatch({
      tool: "write",
      callable: ["read", "polyrepl"],
      allTools: [{ name: "write", sourceInfo: { source: "builtin" } }],
      executeToolAvailable: true,
    });
    expect(msg).toBeDefined();
    expect(msg).toContain("/polyrepl builtin on");
    expect(msg).toContain("write");
  });

  it("RF-ANY-06b: an inactive KNOWN extension tool names /polyrepl extension on", () => {
    const msg = classifyOnlyToolDispatch({
      tool: "some-ext-tool",
      callable: ["polyrepl"],
      allTools: [{ name: "some-ext-tool", sourceInfo: { source: "extension" } }],
      executeToolAvailable: true,
    });
    expect(msg).toBeDefined();
    expect(msg).toContain("/polyrepl extension on");
  });

  it("RF-ANY-06c: a known tool with unknown family names BOTH recovery commands", () => {
    const msg = classifyOnlyToolDispatch({
      tool: "mystery",
      callable: ["polyrepl"],
      allTools: [{ name: "mystery" }],
      executeToolAvailable: true,
    });
    expect(msg).toBeDefined();
    expect(msg).toContain("/polyrepl builtin on");
    expect(msg).toContain("/polyrepl extension on");
  });

  it("RF-ANY-06d: a target present in the callable set classifies as dispatchable", () => {
    expect(
      classifyOnlyToolDispatch({
        tool: "read",
        callable: ["read", "bash"],
        executeToolAvailable: true,
      }),
    ).toBeUndefined();
  });

  it("RF-ANY-11: an unknown target lists at most 10 names plus a (+N more) tail", () => {
    const callable = Array.from({ length: 15 }, (_, i) => `tool_number_${i}`);
    const msg = classifyOnlyToolDispatch({
      tool: "nope",
      callable,
      executeToolAvailable: true,
    });
    expect(msg).toBeDefined();
    expect(msg).toContain("tool_number_0");
    expect(msg).toContain("(+5 more)");
    expect(msg).not.toContain("tool_number_10");
    expect(msg).not.toContain("Callable tools:");
  });

  it("RNF-ANY-11: no message ever exceeds the 500-char bound, even with pathological names", () => {
    const callable = Array.from({ length: 100 }, (_, i) => `x${i}_${"a".repeat(80)}`);
    const msg = classifyOnlyToolDispatch({
      tool: "nope",
      callable,
      executeToolAvailable: true,
    });
    expect(msg).toBeDefined();
    expect(msg!.length).toBeLessThanOrEqual(MAX_DISPATCH_ERROR_CHARS);
    // the bound must come from a real clamp, not from short fixtures
    expect(MAX_DISPATCH_ERROR_CHARS).toBe(500);
  });
});
