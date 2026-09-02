// tests/unit/context.test.ts — TDD tests for the sub-LLM [CONTEXT] section.
//
// RF-72: specific analysis — each action (INPUT+OUTPUT) is analyzed by the
//        sub-LLM into a specific context: what the agent is doing, in plain
//        user-facing language.
// RF-73: general analysis — when a previous context_general exists, a second
//        subcall merges specific+previous into a new context_general; the
//        first action's general equals its specific.
// RF-75: contexts live in AGENT_STATE.context {general, specific, turn,
//        updated_at} — snippet builders are injection-safe (base64).
// RF-76: degradation — no sub-LLM or generation failure never breaks the
//        turn; previous general is preserved; explicit notices.
// RNF-22: every context is hard-capped at CONTEXT_CAP (2000) chars.
// RNF-23: at most two sub-LLM calls per action (specific + optional merge).

import { describe, expect, it } from "vitest";
import { createFakeBackend } from "../../src/rlm/backend.js";
import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  buildGeneralPrompt,
  buildSpecificPrompt,
  CONTEXT_CAP,
  generateContext,
  type ActionEvidence,
} from "../../src/repl/context.js";

function action(overrides?: Partial<ActionEvidence>): ActionEvidence {
  return {
    input: 'fs.write_file("out.txt", "data")',
    output: "true\n",
    ok: true,
    durationMs: 42,
    ...overrides,
  };
}

describe("specific analysis (RF-72)", () => {
  it("RF-72: specific context comes verbatim from the sub-LLM response", async () => {
    const marker = "SPECIFIC-MARKER-8801: the agent wrote a small file.";
    const backend = createFakeBackend([marker]);
    const r = await generateContext(action(), null, (p) => backend.complete(p));
    expect(r.state?.specific).toBe(marker);
    expect(r.llmUsed).toBe(true);
  });

  it("RF-72: specific prompt carries the action evidence (script + output)", async () => {
    const backend = createFakeBackend(["ok"]);
    await generateContext(action(), null, (p) => backend.complete(p));
    const prompt = backend.calls[0]!.prompt;
    expect(prompt).toContain('fs.write_file("out.txt", "data")');
    expect(prompt).toContain("true");
  });

  it("RF-72: specific prompt demands plain user-facing language and the char limit", async () => {
    const backend = createFakeBackend(["ok"]);
    await generateContext(action(), null, (p) => backend.complete(p));
    const prompt = backend.calls[0]!.prompt;
    expect(prompt).toMatch(/plain|simple|non-technical|user/i);
    expect(prompt).toContain(String(CONTEXT_CAP));
  });

  it("RF-72: action error evidence reaches the prompt when the turn failed", async () => {
    const backend = createFakeBackend(["ok"]);
    await generateContext(action({ ok: false, error: "boom-778" }), null, (p) => backend.complete(p));
    expect(backend.calls[0]!.prompt).toContain("boom-778");
  });
});

describe("general merge analysis (RF-73)", () => {
  it("RF-73: first action — general equals specific, exactly one subcall", async () => {
    const backend = createFakeBackend(["first context"]);
    const r = await generateContext(action(), null, (p) => backend.complete(p));
    expect(r.state?.general).toBe("first context");
    expect(r.merged).toBe(false);
    expect(backend.calls).toHaveLength(1);
  });

  it("RF-73: previous general triggers a second merge subcall carrying both contexts", async () => {
    const backend = createFakeBackend(["spec-two", "merged-general"]);
    const prev = { general: "PREV-GENERAL-1133", turn: 1 };
    const r = await generateContext(action(), prev, (p) => backend.complete(p));
    expect(backend.calls).toHaveLength(2);
    const mergePrompt = backend.calls[1]!.prompt;
    expect(mergePrompt).toContain("spec-two");
    expect(mergePrompt).toContain("PREV-GENERAL-1133");
    expect(r.state?.general).toBe("merged-general");
    expect(r.merged).toBe(true);
  });

  it("RF-73: merge failure degrades to the current specific with an explicit notice", async () => {
    let n = 0;
    const backend = createFakeBackend((_p, _i) => {
      n++;
      if (n === 2) throw new Error("merge-down-42");
      return "fresh-specific";
    });
    const r = await generateContext(action(), { general: "old general", turn: 3 }, (p) => backend.complete(p));
    expect(r.state?.general).toBe("fresh-specific");
    expect(r.notice).toMatch(/merge/i);
  });

  it("RF-73: merge prompt demands plain user-facing language and the char limit", async () => {
    const backend = createFakeBackend(["s", "g"]);
    await generateContext(action(), { general: "prev", turn: 1 }, (p) => backend.complete(p));
    const mergePrompt = backend.calls[1]!.prompt;
    expect(mergePrompt).toMatch(/plain|simple|non-technical|user/i);
    expect(mergePrompt).toContain(String(CONTEXT_CAP));
  });
});

describe("caps (RNF-22)", () => {
  it("RNF-22: specific response over the cap is hard-truncated", async () => {
    const backend = createFakeBackend(["x".repeat(CONTEXT_CAP + 500)]);
    const r = await generateContext(action(), null, (p) => backend.complete(p));
    expect(r.state?.specific.length).toBe(CONTEXT_CAP);
    expect(r.state?.general.length).toBeLessThanOrEqual(CONTEXT_CAP);
  });

  it("RNF-22: merged general over the cap is hard-truncated", async () => {
    const backend = createFakeBackend(["s", "y".repeat(CONTEXT_CAP + 500)]);
    const r = await generateContext(action(), { general: "prev", turn: 1 }, (p) => backend.complete(p));
    expect(r.state?.general.length).toBe(CONTEXT_CAP);
  });
});

describe("degradation (RF-76)", () => {
  it("RF-76: no sub-LLM — null state, explicit notice, never throws", async () => {
    const r = await generateContext(action(), { general: "prev", turn: 1 });
    expect(r.state).toBeNull();
    expect(r.llmUsed).toBe(false);
    expect(r.notice).toMatch(/unavailable|not active/i);
  });

  it("RF-76: specific analysis failure — null state, notice carries the reason", async () => {
    const backend = createFakeBackend(() => {
      throw new Error("provider-down-551");
    });
    const r = await generateContext(action(), null, (p) => backend.complete(p));
    expect(r.state).toBeNull();
    expect(r.notice).toContain("provider-down-551");
  });
});

describe("subcall budget (RNF-23)", () => {
  it("RNF-23: never more than two subcalls per action", async () => {
    const backend = createFakeBackend(["a", "b", "c"]);
    await generateContext(action(), { general: "prev", turn: 9 }, (p) => backend.complete(p));
    expect(backend.calls.length).toBeLessThanOrEqual(2);
  });
});

describe("AGENT_STATE persistence shape (RF-75)", () => {
  it("RF-75: state carries general, specific, incremented turn and ISO updated_at", async () => {
    const backend = createFakeBackend(["spec", "gen"]);
    const r = await generateContext(
      action(),
      { general: "prev", turn: 4 },
      (p) => backend.complete(p),
      () => new Date("2026-08-28T12:00:00.000Z"),
    );
    expect(r.state).toMatchObject({ general: "gen", specific: "spec", turn: 5 });
    expect(r.state?.updated_at).toBe("2026-08-28T12:00:00.000Z");
  });

  it("RF-75: write snippet embeds base64 payloads that decode back to the state fields", () => {
    const snippet = buildContextWriteSnippet({
      general: 'général with "quotes" and ]] terminators',
      specific: "spec",
      turn: 7,
      updated_at: "2026-08-28T00:00:00.000Z",
    });
    expect(snippet).toContain("AGENT_STATE.context");
    expect(snippet).toContain("base64_decode");
    // no raw payload leakage — injection surface is base64-only
    expect(snippet).not.toContain("terminators");
    const payloads = [...snippet.matchAll(/base64_decode\("([A-Za-z0-9+/=]+)"\)/g)].map((m) => m[1]!);
    expect(payloads.length).toBeGreaterThanOrEqual(2);
    expect(Buffer.from(payloads[0]!, "base64").toString("utf8")).toBe('général with "quotes" and ]] terminators');
  });

  it("RF-75: read snippet is guarded for a missing context table", () => {
    const snippet = buildContextReadSnippet();
    expect(snippet).toContain("AGENT_STATE.context");
    expect(snippet).toMatch(/type\(.*\)\s*==\s*"table"/);
    expect(snippet).toContain("base64_encode");
  });
});

describe("prompt builders", () => {
  it("buildSpecificPrompt caps oversized evidence before sending", () => {
    const p = buildSpecificPrompt(action({ input: "i".repeat(20000), output: "o".repeat(20000) }));
    expect(p.length).toBeLessThan(20000);
  });

  it("buildGeneralPrompt carries both inputs", () => {
    const p = buildGeneralPrompt("NEW-SPEC", "OLD-GEN");
    expect(p).toContain("NEW-SPEC");
    expect(p).toContain("OLD-GEN");
  });
});


// RF-94: language-aware [CONTEXT] specific prompt (buildSpecificPrompt)
describe("RF-94: buildSpecificPrompt — language-aware INPUT label + fence", () => {
  const action = {
    input: "print('hello')",
    output: "hello\n",
    ok: true,
    durationMs: 3,
  };

  it("RF-94: language='python' -> prompt says 'INPUT (Python script' (NOT 'Lua script')", () => {
    const p = buildSpecificPrompt(action, "python");
    expect(p).toContain("INPUT (Python script");
    expect(p).not.toContain("INPUT (Lua script");
  });

  it("RF-94: language='python' -> SCRIPT fence is ```python", () => {
    const p = buildSpecificPrompt(action, "python");
    expect(p).toContain("\x60\x60\x60python");
    expect(p).not.toContain("\x60\x60\x60lua\n");
  });

  it("RF-94: language='lua' (default) -> prompt says 'INPUT (Lua script' + ```lua fence", () => {
    const p = buildSpecificPrompt(action, "lua");
    expect(p).toContain("INPUT (Lua script");
    expect(p).toContain("\x60\x60\x60lua");
  });
});


// ============================================================================
// RF-IO-15: locale-aware [CONTEXT] prompt generators (sub-LLM directive).
//
// Bug (2026-09-01): buildSpecificPrompt and buildGeneralPrompt hardcoded
// "Plain American English" inside the RULES section. When __polyrepl_ui_locale__
// was set to "pt-br", the hardcoded rule overrode the withLocaleDirective
// decorator prepended at the RLM choke-point, and the [CONTEXT] section kept
// being emitted in English — producing the [incompatibilidade-de-idioma]
// notice on every turn.
//
// Fix: thread uiLocale through the prompt builders and emit a Portuguese
// language directive when uiLocale === "pt-br".
// ============================================================================
describe("locale-aware prompt generators (RF-IO-15)", () => {
  const act: ActionEvidence = {
    input: "print('hello')",
    output: "hello\n",
    ok: true,
    durationMs: 3,
  };

  it("RF-IO-15: buildSpecificPrompt emits Portuguese language directive when uiLocale='pt-br'", () => {
    const p = (buildSpecificPrompt as (a: ActionEvidence, b: "lua" | "python", c?: unknown) => string)(act, "python", "pt-br");
    expect(p).toMatch(/portugu[eê]s brasileiro/i);
    expect(p).not.toMatch(/plain american english/i);
  });

  it("RF-IO-15: buildGeneralPrompt emits Portuguese language directive when uiLocale='pt-br'", () => {
    const p = (buildGeneralPrompt as (a: string, b: string, c: "lua" | "python", d?: unknown) => string)(
      "NEW-SPEC-9911",
      "PREV-GEN-9911",
      "python",
      "pt-br",
    );
    expect(p).toMatch(/portugu[eê]s brasileiro/i);
    expect(p).not.toMatch(/plain american english/i);
  });

  it("RF-IO-15: generateContext threads uiLocale='pt-br' into BOTH sub-LLM calls (specific + merge)", async () => {
    const backend = createFakeBackend(["spec-pt", "general-pt"]);
    await (generateContext as (
      a: ActionEvidence,
      b: { general: string; turn: number } | null,
      c: (p: string) => Promise<string>,
      d?: unknown,
      e?: "lua" | "python",
      f?: unknown,
    ) => Promise<{ state: { general: string; specific: string; turn: number; updated_at: string } | null }>)(
      action(),
      { general: "prev-gen", turn: 1 },
      (p) => backend.complete(p),
      undefined,
      "python",
      "pt-br",
    );
    expect(backend.calls).toHaveLength(2);
    expect(backend.calls[0]!.prompt).toMatch(/portugu[eê]s brasileiro/i);
    expect(backend.calls[1]!.prompt).toMatch(/portugu[eê]s brasileiro/i);
  });

  it("RF-IO-15: buildSpecificPrompt defaults to English directive when uiLocale is omitted (back-compat)", () => {
    const p = buildSpecificPrompt(act);
    expect(p).toMatch(/plain american english/i);
  });

  it("RF-IO-15: buildSpecificPrompt emits English directive when uiLocale='en-us'", () => {
    const p = (buildSpecificPrompt as (a: ActionEvidence, b: "lua" | "python", c?: unknown) => string)(act, "python", "en-us");
    expect(p).toMatch(/plain american english/i);
  });

  it("RF-IO-15: buildGeneralPrompt defaults to English directive when uiLocale is omitted (back-compat)", () => {
    const p = buildGeneralPrompt("S", "G");
    expect(p).toMatch(/plain american english/i);
  });

  it("RF-IO-15: RNF-08 — generateContext with uiLocale omitted keeps the existing English default", async () => {
    const backend = createFakeBackend(["spec-en", "general-en"]);
    await generateContext(action(), { general: "prev", turn: 1 }, (p) => backend.complete(p));
    expect(backend.calls[0]!.prompt).toMatch(/plain american english/i);
    expect(backend.calls[1]!.prompt).toMatch(/plain american english/i);
  });
});
