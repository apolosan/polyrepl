// RF-CLM-IDX-01..05 (amended 2026-11-30): the [CLM] section shows ONLY the last CLM index entry and its content, capped at 500 bytes.
import { describe, expect, it } from "vitest";
import { CLM_INDEX_MAX_BYTES, capUtf8, clmLastEntryText, clmSectionBody } from "../../../src/clm/index-section.js";
import { renderContextDocument } from "../../../src/clm/context-document.js";
import { insertSectionBeforeEnd } from "../../../src/repl/envelope.js";
import type { LiveContextMessage } from "../../../src/clm/types.js";

const msgs = (n: number, body = "x"): LiveContextMessage[] =>
  Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: body + i }) as LiveContextMessage);
const snap = (n: number) => renderContextDocument(msgs(n), { revision: 3, documentSeed: "s" });
const bytes = (s: string) => Buffer.byteLength(s, "utf8");

describe("RF-CLM-IDX-01 last index entry", () => {
  it("RF-CLM-IDX-01: only the LAST block's header followed by its content; earlier entries never appear", () => {
    const s = snap(3);
    const text = clmLastEntryText(s);
    expect(text).toBe(`[2] user (b-2-user, protected)\n${s.blocks[2]!.body}`);
    expect(text).toContain("x2");
    expect(text).not.toMatch(/\[[01]\] |x0|x1/);
  });
  it("RF-CLM-IDX-01: the entry follows the snapshot — a newer last block replaces the previous one", () => {
    expect(clmLastEntryText(snap(5))).toMatch(/^\[4\] user \(b-4-user, protected\)\n[\s\S]*x4/);
    expect(clmLastEntryText(snap(6))).toMatch(/^\[5\] assistant \(b-5-assistant, protected\)\n[\s\S]*x5/);
  });
  it("RF-CLM-IDX-01: no snapshot or zero blocks yields an empty entry", () => {
    expect(clmLastEntryText(undefined)).toBe("");
    expect(clmLastEntryText(snap(0))).toBe("");
  });
});

// RF-CLM-IDX-07: polyrepl's own traffic (its tool call and its envelope result) is never "the last entry".
const envOf = (envLine: string, label = "AMBIENTE") => `## [${label}]\n\`\`\`text\n${envLine}\n\`\`\`\n\n## [FIM]\n`;
const doc = (m: LiveContextMessage[]) => renderContextDocument(m, { revision: 1, documentSeed: "s" });
const ccCall = { role: "assistant", content: [{ type: "text", text: "[tool_use mcp__plugin_polyrepl_repl__polyrepl]" }] } as unknown as LiveContextMessage;

describe("RF-CLM-IDX-07 skips polyrepl's own call and envelope", () => {
  it("RF-CLM-IDX-07: Claude Code shape — envelope result + polyrepl tool_use are skipped, the real assistant text is shown", () => {
    const s = doc([
      { role: "user", content: "pergunta" },
      { role: "assistant", content: [{ type: "text", text: "achado real" }] },
      ccCall,
      { role: "user", content: envOf("lang=python py=3.13.2 rep=uv polyrepl=1.0.2") },
      ccCall,
    ] as LiveContextMessage[]);
    expect(clmLastEntryText(s)).toBe(`${s.blocks[1]!.header}\n${s.blocks[1]!.body}`);
    expect(clmSectionBody("on", s)).toContain("achado real");
    expect(clmSectionBody("on", s)).not.toMatch(/tool_use|polyrepl=/);
  });
  it("RF-CLM-IDX-07: pi shape — toolCall named polyrepl and its toolResult envelope are skipped", () => {
    const s = doc([
      { role: "user", content: "faça X" },
      { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "polyrepl", arguments: { code: "1" } }] },
      { role: "toolResult", toolName: "polyrepl", content: [{ type: "text", text: envOf("lang=js node=22.1.0 rep=bridge.mjs polyrepl=1.0.2", "ENV") }] },
    ] as unknown as LiveContextMessage[]);
    expect(clmLastEntryText(s).startsWith(`${s.blocks[0]!.header}\nfaça X`)).toBe(true);
  });
  it("RF-CLM-IDX-07: pi shape - a thinking part beside the polyrepl toolCall does not defeat the skip", () => {
    const s = doc([
      { role: "user", content: "faça X" },
      { role: "assistant", content: [{ type: "thinking", thinking: "vou rodar" }, { type: "toolCall", id: "c1", name: "polyrepl", arguments: { code: "1" } }] },
    ] as unknown as LiveContextMessage[]);
    expect(clmLastEntryText(s).startsWith(s.blocks[0]!.header + "\nfaça X")).toBe(true);
  });

  it.each([
    "lua=Lua 5.5 rep=/usr/bin/lua5.5 -i polyrepl=1.0.2",
    "lang=js node=22.1.0 rep=bridge.mjs polyrepl=0.30.5",
    "lang=julia julia=1.11.0 rep=bridge.jl polyrepl=1.0.2",
    "lang=lisp sbcl=2.4.0 rep=bridge.lisp polyrepl=1.0.2",
    "shell=bash=5.2 bin=/bin/bash polyrepl=1.0.2",
    "lang=python py=3.13.2 ipykernel=7.3.0 jc=8.9.1 zmq=27.2.0 polyrepl=10.20.30",
  ])("RF-CLM-IDX-07: an envelope from every backend is skipped (%s)", (envLine) => {
    const s = doc([{ role: "user", content: "antes" }, { role: "user", content: envOf(envLine) }] as LiveContextMessage[]);
    expect(clmLastEntryText(s)).toBe(`${s.blocks[0]!.header}\nantes`);
  });
  it.each([
    ["a call to ANOTHER tool", [{ type: "text", text: "[tool_use Read]" }]],
    ["a call to another plugin tool whose name merely contains polyrepl", [{ type: "text", text: "[tool_use mcp__plugin_polyrepl_repl__live_context_annotate]" }]],
    ["text next to the polyrepl call", [{ type: "text", text: "vou rodar[tool_use mcp__plugin_polyrepl_repl__polyrepl]" }]],
    ["a pi toolCall to another tool", [{ type: "toolCall", id: "c2", name: "read", arguments: {} }]],
    ["plain text that mentions polyrepl without a version", "use polyrepl= para tudo"],
  ])("RF-CLM-IDX-07: %s is NOT polyrepl self-traffic and stays the last entry", (_label, content) => {
    const s = doc([{ role: "user", content: "antes" }, { role: "assistant", content } as LiveContextMessage]);
    expect(clmLastEntryText(s)).toBe(`${s.blocks[1]!.header}\n${s.blocks[1]!.body}`);
  });
  it("RF-CLM-IDX-07: when every block is polyrepl traffic the last block is still shown (never the misleading empty notice)", () => {
    const s = doc([ccCall, { role: "user", content: envOf("lang=python py=3.13.2 polyrepl=1.0.2") }, ccCall] as LiveContextMessage[]);
    expect(clmLastEntryText(s)).toBe(`${s.blocks[2]!.header}\n${s.blocks[2]!.body}`);
  });
});

describe("RF-CLM-IDX-02/03 500-byte cap", () => {
  it("RF-CLM-IDX-02: the cap is 500 bytes", () => expect(CLM_INDEX_MAX_BYTES).toBe(500));
  it.each([0, 1, 499, 500])("RF-CLM-IDX-02: %i ASCII bytes pass through without ellipsis", (n) => {
    const s = "a".repeat(n);
    expect(capUtf8(s)).toBe(s);
  });
  it.each([501, 502, 5000])("RF-CLM-IDX-02: %i ASCII bytes keep exactly the first 500 bytes plus '...'", (n) => {
    const s = Array.from({ length: n }, (_, i) => String(i % 10)).join("");
    expect(capUtf8(s)).toBe(s.slice(0, 500) + "...");
  });
  it.each([["é", 2], ["€", 3], ["😀", 4]] as const)("RF-CLM-IDX-03: multi-byte '%s' (%i B) is never split: valid UTF-8 prefix <= 500 bytes + '...'", (ch, _len) => {
    const s = ch.repeat(400);
    const out = capUtf8(s);
    expect(out.endsWith("...")).toBe(true);
    const prefix = out.slice(0, -3);
    expect(prefix).not.toContain("\uFFFD");
    expect(s.startsWith(prefix)).toBe(true);
    expect(bytes(prefix)).toBeLessThanOrEqual(500);
    expect(bytes(prefix)).toBeGreaterThan(500 - bytes(ch));
  });
  it("RF-CLM-IDX-03: a last entry over 500 bytes is cut (header first), one under is shown whole", () => {
    const long = renderContextDocument([...msgs(2), { role: "user", content: "é".repeat(2000) } as LiveContextMessage], { revision: 1, documentSeed: "s" });
    const full = clmLastEntryText(long);
    expect(bytes(full)).toBeGreaterThan(500);
    const out = clmSectionBody("on", long)!;
    expect(out).toBe(capUtf8(full));
    expect(out.startsWith("[2] user (b-2-user, protected)\n")).toBe(true);
    expect(out.endsWith("...")).toBe(true);
    expect(bytes(out.slice(0, -3))).toBeLessThanOrEqual(500);
    expect(clmSectionBody("on", snap(2))).toBe(clmLastEntryText(snap(2)));
  });
});

describe("RF-CLM-IDX-04 on/off", () => {
  it("RF-CLM-IDX-04: CLM off -> no section body, even with a snapshot", () => {
    expect(clmSectionBody("off", snap(3))).toBeUndefined();
  });
  it.each([["en-us", "(no context index yet)"], ["pt-br", "(índice de contexto ainda vazio)"]] as const)(
    "RF-CLM-IDX-04: CLM on without index -> localized empty notice (%s)", (loc, notice) => {
      expect(clmSectionBody("on", undefined, loc)).toBe(notice);
      expect(clmSectionBody("on", snap(0), loc)).toBe(notice);
    });
});

describe("RF-CLM-IDX-05 placement", () => {
  it("RF-CLM-IDX-05: [CLM] lands right before [END] in a text fence, after earlier sections", () => {
    const env = "## [OUTPUT]\n```text\nok\n```\n\n## [END]\n";
    const out = insertSectionBeforeEnd(env, "CLM", "[0] user (b-0-user, protected)", "en-us");
    expect(out).toBe("## [OUTPUT]\n```text\nok\n```\n\n## [CLM]\n```text\n[0] user (b-0-user, protected)\n```\n\n## [END]\n");
  });
});

// RF-CLM-IDX-08: only a body that IS an envelope (it opens with a section header whose first fenced line
// carries `polyrepl=<semver>`) is polyrepl traffic; a message that merely quotes one still counts.
describe("RF-CLM-IDX-08 a quoted envelope is not polyrepl traffic", () => {
  it("RF-CLM-IDX-08: a user message pasting an [AMBIENTE] block after its own words is the last entry", () => {
    const s = doc([
      { role: "assistant", content: [{ type: "text", text: "antes" }] },
      { role: "user", content: `Exemplo da primeira saída:\n\n${envOf("lang=python py=3.13.2 rep=uv polyrepl=1.0.2")}` },
    ] as LiveContextMessage[]);
    expect(clmLastEntryText(s)).toBe(`${s.blocks[1]!.header}\n${s.blocks[1]!.body}`);
  });
  it("RF-CLM-IDX-08: assistant prose citing `polyrepl=1.0.2` inline is the last entry", () => {
    const s = doc([
      { role: "user", content: "q" },
      { role: "assistant", content: [{ type: "text", text: "O [ENV] mostra rep=uv polyrepl=1.0.2 nesta sessão." }] },
    ] as LiveContextMessage[]);
    expect(clmLastEntryText(s)).toContain("nesta sessão");
  });
  it("RF-CLM-IDX-08: an errored envelope result (`Error: ## [AMBIENTE]…`) is still skipped", () => {
    const s = doc([
      { role: "user", content: "faça X" },
      { role: "user", content: `Error: ${envOf("lang=python py=3.13.2 rep=uv polyrepl=1.0.2")}` },
    ] as LiveContextMessage[]);
    expect(clmLastEntryText(s).startsWith(`${s.blocks[0]!.header}\nfaça X`)).toBe(true);
  });
});
