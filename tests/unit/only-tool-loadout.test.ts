// RF-ONLYTOOL-ANY-24 / -25 / -26 — pure module src/repl/only-tool-loadout.ts
// (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3; JEV ruling, pane wM:p1B):
//   the description's tool list comes from the host-provided `registered` set
//   only, bounded to 20 names / 600 chars; every declared tool except polyrepl
//   is hidden from the model in onlyTool mode via prepareLoadout.hiddenDeclarations.
//
// RED-first (AGENTS.md Restriction 2): written before src/repl/only-tool-loadout.ts
// exists. The module is dependency-free.
import { describe, expect, it } from "vitest";
import {
  MAX_LISTED_TOOLS,
  MAX_LIST_DELTA_CHARS,
  summarizeTools,
} from "../../src/repl/only-tool-loadout.js";

const fam = (name: string): "builtin" | "extension" | "generic" => {
  if (name.startsWith("b")) return "builtin";
  if (name.startsWith("e")) return "extension";
  return "generic";
};

describe("RF-ONLYTOOL-ANY-24: summarizeTools — bounding, ordering, family tags", () => {
  it("RF-ANY-24a: empty registry → no lines, no omissions", () => {
    const r = summarizeTools({ registered: [], familyOf: fam });
    expect(r.lines).toEqual([]);
    expect(r.omitted).toBe(0);
  });

  it("RF-ANY-24b: single family only → one line, that family", () => {
    const r = summarizeTools({
      registered: [
        { name: "ext_a", parameters: { required: ["x"] } },
        { name: "ext_b", parameters: { required: ["y", "z"] } },
      ],
      familyOf: (n) => "extension",
    });
    expect(r.lines).toEqual(["extension: ext_a(x), ext_b(y, z)"]);
    expect(r.omitted).toBe(0);
  });

  it("RF-ANY-24c: fixed family order builtin → extension → generic", () => {
    const r = summarizeTools({
      registered: [
        { name: "gen_a", parameters: { required: ["g"] } },
        { name: "b_a", parameters: { required: ["b"] } },
        { name: "ext_a", parameters: { required: ["e"] } },
      ],
      familyOf: (n) => (n.startsWith("b") ? "builtin" : n.startsWith("e") ? "extension" : "generic"),
    });
    expect(r.lines[0]).toBe("builtin: b_a(b)");
    expect(r.lines[1]).toBe("extension: ext_a(e)");
    expect(r.lines[2]).toBe("generic: gen_a(g)");
  });

  it("RF-ANY-24d: a family with no entries is omitted entirely", () => {
    const r = summarizeTools({
      registered: [{ name: "read", parameters: { required: ["path"] } }],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: read(path)"]);
    expect(r.lines.join("\n")).not.toContain("extension");
    expect(r.lines.join("\n")).not.toContain("generic");
  });

  it("RF-ANY-24e: built-ins come first, then other families, within registration order", () => {
    const reg = [
      { name: "ext_1", parameters: { required: ["a"] } },
      { name: "b_1", parameters: { required: ["a"] } },
      { name: "b_2", parameters: { required: ["a"] } },
      { name: "ext_2", parameters: { required: ["a"] } },
    ];
    const r = summarizeTools({
      registered: reg,
      familyOf: (n) => (n.startsWith("b") ? "builtin" : "extension"),
    });
    expect(r.lines[0]).toBe("builtin: b_1(a), b_2(a)");
    expect(r.lines[1]).toBe("extension: ext_1(a), ext_2(a)");
  });

  it("RF-ANY-24f: tools whose familyOf is undefined are skipped", () => {
    const r = summarizeTools({
      registered: [
        { name: "known", parameters: { required: ["x"] } },
        { name: "unknown", parameters: { required: ["y"] } },
      ],
      familyOf: (n) => (n === "known" ? "builtin" : undefined),
    });
    expect(r.lines).toEqual(["builtin: known(x)"]);
    expect(r.omitted).toBe(0);
  });

  it("RF-ANY-24g: MAX_LISTED_TOOLS is 20 and MAX_LIST_DELTA_CHARS is 600", () => {
    expect(MAX_LISTED_TOOLS).toBe(20);
    expect(MAX_LIST_DELTA_CHARS).toBe(600);
  });
});

describe("RF-ONLYTOOL-ANY-26: required-args rendering (optional never shown)", () => {
  it("RF-ANY-26a: only required args rendered, optional omitted", () => {
    const r = summarizeTools({
      registered: [
        {
          name: "read",
          parameters: { type: "object", required: ["path"], properties: { path: {}, encoding: {} } },
        },
      ],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: read(path)"]);
  });

  it("RF-ANY-26b: tool with no required args → name()", () => {
    const r = summarizeTools({
      registered: [{ name: "foo", parameters: { type: "object", properties: { x: {} } } }],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: foo()"]);
  });

  it("RF-ANY-26c: non-object parameters → no throw, name()", () => {
    const r = summarizeTools({
      registered: [
        { name: "bar", parameters: null },
        { name: "baz", parameters: "nope" },
        { name: "qux", parameters: 42 },
        { name: "quux" /* no parameters */ },
      ],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: bar(), baz(), qux(), quux()"]);
  });

  it("RF-ANY-26d: required that is not an array → treated as none", () => {
    const r = summarizeTools({
      registered: [{ name: "t", parameters: { required: "path" } }],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: t()"]);
  });

  it("RF-ANY-26e: required entries that are not strings are filtered out", () => {
    const r = summarizeTools({
      registered: [{ name: "t", parameters: { required: ["path", 5, null, "encoding"] } }],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: t(path, encoding)"]);
  });

  it("RF-ANY-26f: multiple required args render in schema order", () => {
    const r = summarizeTools({
      registered: [
        { name: "edit", parameters: { required: ["path", "old_string", "new_string"] } },
      ],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: edit(path, old_string, new_string)"]);
  });

  it("RF-ANY-26g: empty required array → name()", () => {
    const r = summarizeTools({
      registered: [{ name: "x", parameters: { required: [] } }],
      familyOf: () => "builtin",
    });
    expect(r.lines).toEqual(["builtin: x()"]);
  });
});

describe("RF-ONLYTOOL-ANY-25: 20-name / 600-char cap and @doctor tail", () => {
  function mkNames(n: number): Array<{ name: string; parameters?: unknown }> {
    return Array.from({ length: n }, (_, i) => ({
      name: `t${i}`,
      parameters: { required: ["a"] },
    }));
  }

  it("RF-ANY-25a: exactly 20 names → omitted 0, no tail line", () => {
    const r = summarizeTools({ registered: mkNames(20), familyOf: () => "builtin" });
    expect(r.omitted).toBe(0);
    expect(r.lines.some((l) => l.includes("more — @doctor"))).toBe(false);
    // all 20 present
    const joined = r.lines.join(" ");
    for (let i = 0; i < 20; i++) expect(joined).toContain(`t${i}(a)`);
  });

  it("RF-ANY-25b: 21 names → omitted 1, tail '+1 more — @doctor'", () => {
    const r = summarizeTools({ registered: mkNames(21), familyOf: () => "builtin" });
    expect(r.omitted).toBe(1);
    expect(r.lines[r.lines.length - 1]).toBe("+1 more — @doctor");
  });

  it("RF-ANY-25c: omitted counts names not shown across all families", () => {
    const reg = [
      ...Array.from({ length: 12 }, (_, i) => ({ name: `b${i}`, parameters: { required: ["a"] } })),
      ...Array.from({ length: 12 }, (_, i) => ({ name: `e${i}`, parameters: { required: ["a"] } })),
    ];
    const r = summarizeTools({
      registered: reg,
      familyOf: (n) => (n.startsWith("b") ? "builtin" : "extension"),
    });
    // 24 total, cap 20 → 4 omitted
    expect(r.omitted).toBe(4);
  });

  it("RF-ANY-25d: maxNames override is honoured", () => {
    const r = summarizeTools({ registered: mkNames(5), familyOf: () => "builtin", maxNames: 3 });
    expect(r.omitted).toBe(2);
    expect(r.lines[0]).toBe("builtin: t0(a), t1(a), t2(a)");
    expect(r.lines[1]).toBe("+2 more — @doctor");
  });

  it("RF-ANY-25e: maxNames 0 → nothing shown, all omitted", () => {
    const r = summarizeTools({ registered: mkNames(3), familyOf: () => "builtin", maxNames: 0 });
    expect(r.omitted).toBe(3);
    expect(r.lines).toEqual(["+3 more — @doctor"]);
  });

  it("RF-ANY-25f: a rendering that alone exceeds the char cap is dropped, not truncated", () => {
    const longName = "x".repeat(650);
    const r = summarizeTools({
      registered: [{ name: longName, parameters: { required: ["arg"] } }],
      familyOf: () => "builtin",
    });
    // cannot fit → omitted, no family line
    expect(r.omitted).toBe(1);
    expect(r.lines).toEqual(["+1 more — @doctor"]);
  });

  it("RF-ANY-25g: char cap drops trailing entries and recomputes omitted", () => {
    // many medium names that collectively exceed 600 chars
    const reg = Array.from({ length: 20 }, (_, i) => ({
      name: `tool_with_a_rather_long_name_${i}`,
      parameters: { required: ["some_argument_name"] },
    }));
    const r = summarizeTools({ registered: reg, familyOf: () => "builtin" });
    const joined = r.lines.join("\n");
    expect(joined.length).toBeLessThanOrEqual(MAX_LIST_DELTA_CHARS);
    expect(r.omitted).toBeGreaterThan(0);
  });

  it("RF-ANY-25h: duplicates do not crash and are counted as separate entries", () => {
    const r = summarizeTools({
      registered: [
        { name: "dup", parameters: { required: ["a"] } },
        { name: "dup", parameters: { required: ["a"] } },
      ],
      familyOf: () => "builtin",
    });
    expect(r.omitted).toBe(0);
    expect(r.lines).toEqual(["builtin: dup(a), dup(a)"]);
  });
});