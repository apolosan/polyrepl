// RF-06: per-turn audit envelope — markdown sections [ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END].
// Each section is a heading + fenced body. [INPUT] uses ```lua for syntax
// highlighting (via renderResult -> Markdown -> highlightCode); the rest use
// ```text to keep output portable and to avoid the unsound Lua long-comment
// escape that the previous implementation relied on.
import { describe, expect, it } from "vitest";
import { buildEnvelope, buildEnvelopeSections } from "../../src/repl/envelope.js";

const baseEnv = { lua: "Lua 5.5", rep: "lua5.5 -i", luarepl: "0.1.0" };
const baseDump = { ok: true as const, path: "/tmp/snap.lua", bytes: 1668, keyCount: 7 };

describe("buildEnvelope (RF-06)", () => {
  it("RF-06: produces six sections in canonical order: ENV, STATE, INPUT, OUTPUT, DUMP, END", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "print('x')",
      output: "x\n",
      dump: baseDump,
    });
    const sections = buildEnvelopeSections({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "print('x')",
      output: "x\n",
      dump: baseDump,
    });
    expect(sections.map((s) => s.label)).toEqual(["ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"]);
    // every section header is present in canonical order
    const order = ["ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"].map((m) =>
      env.indexOf(`## [${m}]`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    for (let i = 1; i < order.length; i++) expect(order[i]! > order[i - 1]!).toBe(true);
  });

  it("RF-06: [INPUT] is wrapped in a ```lua fence (renderer triggers Lua syntax highlighting)", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "print('x')",
      output: "x\n",
      dump: baseDump,
    });
    expect(env).toContain("## [INPUT]\n```lua\nprint('x')\n```");
  });

  it("RF-06: [OUTPUT] is wrapped in a ```text fence (portable; ignores Lua-comment escape)", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x = 1",
      output: "value: 1\n",
      dump: baseDump,
    });
    expect(env).toContain("## [OUTPUT]\n```text\nvalue: 1\n\n```");
    // [OUTPUT] must not be a Lua long comment any more (regression guard).
    expect(env).not.toContain("--[[");
  });

  it("RNF-15: [OUTPUT] containing `]]` does NOT need escaping (text fence is opaque)", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "line with ]] inside\nand ]] here\n",
      dump: baseDump,
    });
    // the text fence carries the bytes verbatim — no escape corruption
    expect(env).toContain("line with ]] inside");
    expect(env).toContain("and ]] here");
  });

  it("RF-06: empty [OUTPUT] omits the fenced body and keeps only the heading", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: [],
      agentVersion: 1,
      input: "x",
      output: "",
      dump: baseDump,
    });
    expect(env).toContain("## [OUTPUT]");
    // no ```text fence follows the empty [OUTPUT] heading
    expect(env).not.toMatch(/## \[OUTPUT\]\n```text/);
  });

  it("RF-06: [ENV] body interpolates lua version, rep path and tool version", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "",
      dump: baseDump,
    });
    expect(env).toContain("```text\nlua=Lua 5.5 rep=lua5.5 -i luarepl=0.1.0\n```");
  });

  it("RF-06: [STATE] body lists keys, count and AGENT_VERSION", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a", "b", "c"],
      agentVersion: 7,
      input: "x",
      output: "",
      dump: baseDump,
    });
    expect(env).toContain(
      "```text\nAGENT_STATE keys: a, b, c (3 entries, AGENT_VERSION=7)\n```",
    );
  });

  it("RF-06: successful [DUMP] body records path, bytes and serialized-key count", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "",
      dump: baseDump,
    });
    expect(env).toContain("```text\npath=/tmp/snap.lua bytes=1668 keys=7\n```");
  });

  it("RF-06: failed dump variant renders [DUMP] body as ERROR <reason>", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "",
      dump: { ok: false, reason: "io.open nil" },
    });
    expect(env).toContain("```text\nERROR io.open nil\n```");
  });

  it("RF-06: stateKeys are NEVER truncated (every AGENT_STATE key surfaces in [STATE])", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: Array.from({ length: 50 }, (_, i) => "k" + i),
      agentVersion: 1,
      input: "x",
      output: "",
      dump: baseDump,
    });
    expect(env).toMatch(/\(50 entries/);
    expect(env).toContain("k0,");
    expect(env).toContain("k49");
  });

  it("RF-06: buildEnvelopeSections returns six typed entries with lang hints", () => {
    const sections = buildEnvelopeSections({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "y",
      dump: baseDump,
    });
    expect(sections).toHaveLength(6);
    expect(sections[2]).toMatchObject({ label: "INPUT", lang: "lua" });
    expect(sections[3]).toMatchObject({ label: "OUTPUT", lang: "text" });
    expect(sections[5]).toMatchObject({ label: "END" });
  });
});
