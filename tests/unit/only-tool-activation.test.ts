// RF-ONLYTOOL-ANY-20 / RF-ONLYTOOL-ANY-21 — pure module src/repl/only-tool-activation.ts
// (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3; JEV ruling, pane wM:p1B):
//   activation is LAZY at dispatch time (the boundary guard is untouched);
//   explicit `builtin off` / `extension off` veto means "not declared to the
//   model", never "unreachable by polyrepl".
//
// RED-first (AGENTS.md Restriction 2): written before src/repl/only-tool-activation.ts
// exists. The module is dependency-free (no imports from src/tools/*).
import { describe, expect, it } from "vitest";
import {
  familyOf,
  planActivation,
  type RegistryEntry,
} from "../../src/repl/only-tool-activation.js";

const reg: RegistryEntry[] = [
  { name: "read", sourceInfo: { source: "builtin" } },
  { name: "write", sourceInfo: { source: "builtin" } },
  { name: "edit", sourceInfo: { source: "builtin" } },
  { name: "some-ext", sourceInfo: { source: "extension" } },
  { name: "sdk-tool", sourceInfo: { source: "sdk" } },
  { name: "mcp-tool", sourceInfo: { source: "mcp" } },
  { name: "no-source", sourceInfo: {} },
  { name: "no-info" },
];

describe("RF-ONLYTOOL-ANY-21: familyOf — family of a registered tool", () => {
  it("RF-ANY-21a: source 'builtin' → 'builtin'", () => {
    expect(familyOf(reg, "read")).toBe("builtin");
  });
  it("RF-ANY-21b: source 'extension' → 'extension'", () => {
    expect(familyOf(reg, "some-ext")).toBe("extension");
  });
  it("RF-ANY-21c: source 'sdk' → 'extension'", () => {
    expect(familyOf(reg, "sdk-tool")).toBe("extension");
  });
  it("RF-ANY-21d: any other source (e.g. 'mcp') → 'generic'", () => {
    expect(familyOf(reg, "mcp-tool")).toBe("generic");
  });
  it("RF-ANY-21e: missing source (empty sourceInfo) → 'generic'", () => {
    expect(familyOf(reg, "no-source")).toBe("generic");
  });
  it("RF-ANY-21f: missing sourceInfo entirely → 'generic'", () => {
    expect(familyOf(reg, "no-info")).toBe("generic");
  });
  it("RF-ANY-21g: unknown name → undefined", () => {
    expect(familyOf(reg, "never-registered")).toBeUndefined();
  });
  it("RF-ANY-21h: empty registry → undefined for any name", () => {
    expect(familyOf([], "read")).toBeUndefined();
  });
});

describe("RF-ONLYTOOL-ANY-20: planActivation — lazy activation plan", () => {
  it("RF-ANY-20a: target already callable → undefined (nothing to change)", () => {
    const r = planActivation({
      target: "read",
      callable: ["read", "write"],
      registry: reg,
    });
    expect(r).toBeUndefined();
  });

  it("RF-ANY-20b: target not registered → undefined (not our job)", () => {
    const r = planActivation({
      target: "ghost",
      callable: ["read"],
      registry: reg,
    });
    expect(r).toBeUndefined();
  });

  it("RF-ANY-20c: empty registry → undefined", () => {
    const r = planActivation({ target: "read", callable: [], registry: [] });
    expect(r).toBeUndefined();
  });

  it("RF-ANY-20d: single inactive target activates the whole inactive family (contract)", () => {
    const r = planActivation({
      target: "write",
      callable: ["read"],
      registry: reg,
    });
    expect(r).toEqual({ family: "builtin", names: ["write", "edit"] });
  });

  it("RF-ANY-20e: inactive target pulls in every inactive member of its family", () => {
    const r = planActivation({
      target: "write",
      callable: ["read", "some-ext"],
      registry: reg,
    });
    // builtins read (active) + write, edit (inactive) → names = [write, edit]
    expect(r).toEqual({ family: "builtin", names: ["write", "edit"] });
  });

  it("RF-ANY-20f: other families are never included in names", () => {
    const r = planActivation({
      target: "some-ext",
      callable: ["read"],
      registry: reg,
    });
    expect(r?.family).toBe("extension");
    expect(r?.names).toEqual(["some-ext", "sdk-tool"]);
    expect(r?.names).not.toContain("read");
    expect(r?.names).not.toContain("edit");
  });

  it("RF-ANY-20g: empty callable set with a registered target → whole family inactive", () => {
    const r = planActivation({
      target: "mcp-tool",
      callable: [],
      registry: reg,
    });
    expect(r?.family).toBe("generic");
    expect(r?.names).toContain("mcp-tool");
    expect(r?.names).toContain("no-source");
    expect(r?.names).toContain("no-info");
    expect(r?.names).not.toContain("read");
  });

  it("RF-ANY-20h: names preserve registry order", () => {
    const r = planActivation({
      target: "edit",
      callable: ["read"],
      registry: reg,
    });
    expect(r?.names).toEqual(["write", "edit"]);
  });

  it("RF-ANY-20i: target included even when it is the only inactive member", () => {
    const r = planActivation({
      target: "edit",
      callable: ["read", "write"],
      registry: reg,
    });
    expect(r).toEqual({ family: "builtin", names: ["edit"] });
  });

  it("RF-ANY-20j: generic family (MCP-style source) is handled like any other", () => {
    const r = planActivation({
      target: "no-info",
      callable: ["read"],
      registry: reg,
    });
    expect(r?.family).toBe("generic");
    expect(r?.names).toContain("no-info");
  });
});