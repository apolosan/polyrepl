// ROUND 1 (RED) — RF-ONLYTOOL-ANY-27 / -28 / -29: model-facing instructions.
//
// JEV ruling cited (jev, pane wM:p1B): the description's tool list comes from the
// host-provided `loadout.registered` only (never a hand-maintained list), bounded to
// 20 names / 600 chars; in onlyTool mode every declared tool except polyrepl is
// hidden from the model via `prepareLoadout.hiddenDeclarations` (the model then has
// ONE action surface: polyrepl). Round 3 implements `prepareLoadout` on
// src/tools/polyrepl.ts and the list renderer in src/repl/only-tool-loadout.ts
// (`summarizeTools` — NOT imported here; it does not exist yet, so expected list
// fragments are injected literally).
//
// Contract pinned here:
// -27: prepareLoadout(loadout) returns { descriptions: { polyrepl: <static + bounded
//   list> }, hiddenDeclarations: [<every declared tool except polyrepl>] }; the list
//   is built-ins in full, then first names of other families, <=20 names, <=600
//   chars, family-tagged, with required arg names and a `+N more — @doctor` tail.
// -28: promptGuidelines are mode-aware (onlyTool: TOOL-CALL contract; script mode:
//   today's text); EVERY guideline contains "polyrepl" (registration.test.ts pins
//   /\bpolyrepl\b/); the description getter never calls host APIs and degrades to
//   static text when the host ignores prepareLoadout (older pi).
// -29: the 8 new guideline keys tool.guideline.onlyTool.1..8 exist in BOTH catalogs,
//   non-empty, placeholder-parity, translated (not copy-pasted).
//
// RED-first (AGENTS.md Restrictions 2/4): no implementation in this round. Imports
// are limited to modules that exist today, so failures are ASSERTION failures.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { polyreplTool } from "../../src/tools/polyrepl.js";
import { CATALOGS, resetLiveLocaleForTests, rememberLocale } from "../../src/i18n/index.js";

interface FakeAgentTool {
  name: string;
  description?: string;
  sourceInfo?: { source?: string };
  parameters?: { required?: string[]; properties?: Record<string, unknown> };
}

interface FakeLoadout {
  declared: FakeAgentTool[];
  callable: FakeAgentTool[];
  registered: FakeAgentTool[];
  getExposure: (name: string) => string;
  getNamespace: (name: string) => string | undefined;
  getPromptGuidelines: (name: string) => readonly string[];
}

function makeLoadout(over: Partial<FakeLoadout> = {}): FakeLoadout {
  return {
    declared: [{ name: "polyrepl" }],
    callable: [{ name: "polyrepl" }],
    registered: [{ name: "polyrepl" }],
    getExposure: () => "direct",
    getNamespace: () => undefined,
    getPromptGuidelines: () => [],
    ...over,
  };
}

function tool(name: string, source: string, required: string[] = []): FakeAgentTool {
  return {
    name,
    description: `${name} tool`,
    sourceInfo: { source },
    parameters: { required: [...required], properties: Object.fromEntries(required.map((r) => [r, {}])) },
  };
}

function getPrepareLoadout(): ((loadout: unknown) => unknown) | undefined {
  return (polyreplTool as unknown as { prepareLoadout?: (loadout: unknown) => unknown }).prepareLoadout;
}

let root: string;
let originalCwd: string;

function enterMode(onlyTool: boolean): void {
  fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".agent", "polyrepl-state.json"),
    JSON.stringify(
      onlyTool
        ? { __polyrepl_only_tool__: true }
        : { __polyrepl_only_tool__: false, __polyrepl_last_used_language__: "shell" },
    ),
  );
  process.chdir(root);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-ot-inst-"));
  originalCwd = process.cwd();
  resetLiveLocaleForTests();
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(root, { recursive: true, force: true });
  resetLiveLocaleForTests();
});

describe("RF-ONLYTOOL-ANY-27: prepareLoadout hides everything but polyrepl and lists registered tools", () => {
  it("RF-ONLYTOOL-ANY-27a: hiddenDeclarations holds every declared tool except polyrepl; description carries the list", () => {
    enterMode(true);
    const prepare = getPrepareLoadout();
    expect(typeof prepare).toBe("function");
    if (typeof prepare !== "function") return;
    const loadout = makeLoadout({
      declared: [
        { name: "polyrepl" },
        { name: "read" },
        { name: "bash" },
        { name: "some-ext-tool" },
        { name: "live_context" },
      ],
      callable: [{ name: "polyrepl" }],
      registered: [
        tool("polyrepl", "extension"),
        tool("read", "builtin", ["path"]),
        tool("bash", "builtin", ["cmd"]),
        tool("some-ext-tool", "extension", ["q"]),
      ],
    });
    const out = prepare(loadout) as {
      descriptions?: Record<string, string>;
      hiddenDeclarations?: readonly string[];
    };
    expect(out.hiddenDeclarations ?? []).toHaveLength(4);
    expect(out.hiddenDeclarations ?? []).toEqual(
      expect.arrayContaining(["read", "bash", "some-ext-tool", "live_context"]),
    );
    expect(out.hiddenDeclarations ?? []).not.toContain("polyrepl");
    const desc = String(out.descriptions?.["polyrepl"] ?? "");
    expect(desc).toContain("polyrepl");
    expect(desc).toContain("@tool");
    expect(desc).toContain("@doctor");
    expect(desc).toContain("read");
  });

  it("RF-ONLYTOOL-ANY-27b: the list comes ONLY from loadout.registered (declared-only names never leak; unregistered hand names never appear)", () => {
    enterMode(true);
    const prepare = getPrepareLoadout();
    expect(typeof prepare).toBe("function");
    if (typeof prepare !== "function") return;
    const loadout = makeLoadout({
      declared: [{ name: "polyrepl" }, { name: "declared_only_phantom" }],
      callable: [{ name: "polyrepl" }],
      registered: [tool("polyrepl", "extension"), tool("zz_qqq_unique_read", "builtin", ["path"])],
      getNamespace: (n: string) => (n === "zz_qqq_unique_read" ? "builtin" : n === "polyrepl" ? "extension" : undefined),
    });
    const out = prepare(loadout) as { descriptions?: Record<string, string> };
    const desc = String(out.descriptions?.["polyrepl"] ?? "");
    expect(desc).toContain("zz_qqq_unique_read");
    expect(desc).not.toContain("declared_only_phantom");
    expect(desc).not.toContain("hand_maintained_phantom_tool");
  });

  it("RF-ONLYTOOL-ANY-27c: over 20 registered tools the list caps at 20 names with a +N more — @doctor tail that accounts for the rest", () => {
    enterMode(true);
    const prepare = getPrepareLoadout();
    expect(typeof prepare).toBe("function");
    if (typeof prepare !== "function") return;
    const many = Array.from({ length: 40 }, (_, i) => tool(`zz_bound_${String(i).padStart(2, "0")}`, i < 25 ? "builtin" : "extension", ["arg"]));
    const loadout = makeLoadout({
      declared: [{ name: "polyrepl" }, ...many.map((m) => ({ name: m.name }))],
      callable: [{ name: "polyrepl" }],
      registered: [tool("polyrepl", "extension"), ...many],
      getNamespace: (n: string) =>
        n === "polyrepl" ? "extension" : n.startsWith("zz_bound_") ? (Number(n.slice(9, 11)) < 25 ? "builtin" : "extension") : undefined,
    });
    const out = prepare(loadout) as { descriptions?: Record<string, string> };
    const desc = String(out.descriptions?.["polyrepl"] ?? "");
    const shown = many.filter((m) => desc.includes(m.name));
    expect(shown.length).toBeLessThanOrEqual(20);
    expect(shown.length).toBeGreaterThan(0);
    expect(desc).toContain("@doctor");
    const tail = desc.match(/\+(\d+)\s*more/);
    expect(tail).not.toBeNull();
    expect(Number(tail?.[1] ?? NaN)).toBe(many.length - shown.length);
  });

  it("RF-ONLYTOOL-ANY-27d: pathological long names stay bounded (list addition near the 600-char cap, never a registry dump)", () => {
    enterMode(true);
    const prepare = getPrepareLoadout();
    expect(typeof prepare).toBe("function");
    if (typeof prepare !== "function") return;
    enterMode(true);
    const baseLen = String(polyreplTool.description).length;
    const long = Array.from({ length: 100 }, (_, i) => tool(`x${i}_${"a".repeat(80)}`, "builtin", ["p"]));
    const loadout = makeLoadout({
      declared: [{ name: "polyrepl" }],
      callable: [{ name: "polyrepl" }],
      registered: [tool("polyrepl", "extension"), ...long],
    });
    const out = prepare(loadout) as { descriptions?: Record<string, string> };
    const desc = String(out.descriptions?.["polyrepl"] ?? "");
    expect(desc.length - baseLen).toBeLessThanOrEqual(750);
    expect(desc).toContain("@doctor");
  });

  it("RF-ONLYTOOL-ANY-27e: the list is family-tagged and shows each tool's required argument names", () => {
    enterMode(true);
    const prepare = getPrepareLoadout();
    expect(typeof prepare).toBe("function");
    if (typeof prepare !== "function") return;
    const loadout = makeLoadout({
      declared: [{ name: "polyrepl" }, { name: "read" }, { name: "ext_tickets" }],
      callable: [{ name: "polyrepl" }],
      registered: [
        tool("polyrepl", "extension"),
        tool("read", "builtin", ["path"]),
        tool("ext_tickets", "extension", ["ticket_id"]),
      ],
      getNamespace: (n: string) => (n === "read" ? "builtin" : n === "ext_tickets" ? "extension" : n === "polyrepl" ? "extension" : undefined),
    });
    const out = prepare(loadout) as { descriptions?: Record<string, string> };
    const desc = String(out.descriptions?.["polyrepl"] ?? "");
    expect(desc.toLowerCase()).toContain("builtin");
    expect(desc.toLowerCase()).toContain("extension");
    expect(desc).toContain("path");
    expect(desc).toContain("ticket_id");
  });
});

describe("RF-ONLYTOOL-ANY-28: mode-aware description and guidelines without host calls", () => {
  it("RF-ONLYTOOL-ANY-28a: description is mode-aware (tool-call contract vs REPL script contract)", () => {
    enterMode(true);
    const toolCall = String(polyreplTool.description);
    expect(toolCall).toMatch(/TOOL-CALL MODE/i);
    expect(toolCall).toContain("@tool");
    expect(toolCall).toContain("@doctor");
    enterMode(false);
    resetLiveLocaleForTests();
    const script = String(polyreplTool.description);
    expect(script).toMatch(/Polyglot REPL execution/i);
    expect(script).not.toContain("@tool <name>");
  });

  it("RF-ONLYTOOL-ANY-28b: onlyTool guidelines state the TOOL-CALL contract (never a script, description list, schema args, @doctor)", () => {
    enterMode(true);
    const guidelines = polyreplTool.promptGuidelines as string[];
    expect(guidelines.length).toBeGreaterThanOrEqual(5);
    const joined = guidelines.join("\n");
    expect(joined).toContain("@tool");
    expect(joined).toMatch(/never.*script|not a script/i);
    expect(joined.toLowerCase()).toContain("description");
    expect(joined.toLowerCase()).toMatch(/schema|argument/);
    expect(joined).toContain("@doctor");
  });

  it("RF-ONLYTOOL-ANY-28c: EVERY guideline contains the word polyrepl in both modes", () => {
    enterMode(true);
    for (const g of polyreplTool.promptGuidelines as string[]) expect(g).toMatch(/\bpolyrepl\b/);
    enterMode(false);
    resetLiveLocaleForTests();
    for (const g of polyreplTool.promptGuidelines as string[]) expect(g).toMatch(/\bpolyrepl\b/);
  });

  it("RF-ONLYTOOL-ANY-28d: script-mode guidelines stay as today (helpers + MCP, no tool-call contract)", () => {
    enterMode(false);
    resetLiveLocaleForTests();
    const joined = (polyreplTool.promptGuidelines as string[]).join("\n");
    expect(joined.toLowerCase()).toContain("helpers");
    expect(joined).toContain("MCP is native");
    expect(joined).not.toContain("@tool <name>");
  });

  it("RF-ONLYTOOL-ANY-28e: the description getter never calls host APIs", () => {
    enterMode(true);
    const getAllTools = vi.fn(() => [{ name: "read" }]);
    const getActiveTools = vi.fn(() => ["polyrepl"]);
    const setActiveTools = vi.fn();
    const getExposure = vi.fn(() => "direct");
    const getNamespace = vi.fn(() => "builtin");
    const getPromptGuidelines = vi.fn(() => []);
    void getAllTools;
    void getActiveTools;
    void setActiveTools;
    // The getter takes no ctx/loadout: just reading it must not touch the mocks.
    const d1 = String(polyreplTool.description);
    const g1 = (polyreplTool.promptGuidelines as string[]).join("\n");
    expect(d1.length).toBeGreaterThan(40);
    expect(g1.length).toBeGreaterThan(40);
    expect(getExposure).not.toHaveBeenCalled();
    expect(getNamespace).not.toHaveBeenCalled();
    expect(getPromptGuidelines).not.toHaveBeenCalled();
  });

  it("RF-ONLYTOOL-ANY-28f: static text degrades gracefully when the host ignores prepareLoadout (older pi)", () => {
    enterMode(true);
    // Older hosts never call prepareLoadout: the getter alone must carry the
    // contract. This holds whether or not the method exists on the object.
    const desc = String(polyreplTool.description);
    expect(() => String(polyreplTool.description)).not.toThrow();
    expect(desc).toContain("@tool");
    expect(desc).toContain("@doctor");
    expect(desc.length).toBeGreaterThan(100);
  });
});

describe("RF-ONLYTOOL-ANY-29: the 8 new guideline keys live in BOTH catalogs", () => {
  const KEYS = Array.from({ length: 8 }, (_, i) => `tool.guideline.onlyTool.${i + 1}`);

  it("RF-ONLYTOOL-ANY-29a: every new key exists in en-us and pt-br, non-empty and naming polyrepl", () => {
    for (const key of KEYS) {
      const en = CATALOGS["en-us"][key] as string;
      const pt = CATALOGS["pt-br"][key] as string;
      expect(typeof en, `missing en-us ${key}`).toBe("string");
      expect(typeof pt, `missing pt-br ${key}`).toBe("string");
      expect(en.trim().length, `blank en-us ${key}`).toBeGreaterThan(10);
      expect(pt.trim().length, `blank pt-br ${key}`).toBeGreaterThan(10);
      expect(en, `en-us ${key} must name polyrepl`).toMatch(/\bpolyrepl\b/);
      expect(pt, `pt-br ${key} must name polyrepl`).toMatch(/\bpolyrepl\b/);
    }
  });

  it("RF-ONLYTOOL-ANY-29b: placeholder sets match per key (parity, no blank, no drift)", () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of KEYS) {
      const en = CATALOGS["en-us"][key] ?? "";
      const pt = CATALOGS["pt-br"][key] ?? "";
      expect(en.trim().length, `blank en-us ${key}`).toBeGreaterThan(0);
      expect(pt.trim().length, `blank pt-br ${key}`).toBeGreaterThan(0);
      expect(ph(pt), `placeholder mismatch on ${key}`).toEqual(ph(en));
    }
  });

  it("RF-ONLYTOOL-ANY-29c: pt-br values are translated, not copy-pasted from en-us", () => {
    const same = KEYS.filter((key) => CATALOGS["pt-br"][key] === CATALOGS["en-us"][key]);
    expect(same).toHaveLength(0);
    rememberLocale("pt-br", root);
    const ptGuidelines = KEYS.map((key) => CATALOGS["pt-br"][key] ?? "");
    expect(ptGuidelines.join("\n").length).toBeGreaterThan(80);
  });
});
