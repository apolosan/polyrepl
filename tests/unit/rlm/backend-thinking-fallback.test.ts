// RF-220 v2: Graceful Non-Text Fallback for Sub-LLM Extraction.
//
// Background (RF-13 + RF-220): When the active sub-LLM model returns an
// AssistantMessage whose content array contains NO TextContent blocks —
// whether ThinkingContent, ToolCall, or unknown types — extractAssistantText()
// previously threw EmptyResponseError, surfacing as
// "(subtasks unavailable — sub-LLM generation failed: EMPTY_RESPONSE ...)"
// for every sub-LLM-driven envelope section. Observed with Anthropic-derived
// "thinking-heavy" models (e.g. opencode-go/muse-spark-1.3-contributor) that
// return ONLY ToolCall blocks (model wanted to call a tool but RLM has no
// tool router wired up).
//
// RF-220 v2 fix: extractAssistantText() now falls back through a Chain of
// Responsibility (text → thinking → any extractable string from any block),
// prefixing the result with THINKING_ONLY_MARKER (renamed "[non-text-fallback]")
// so downstream parsers can detect the fallback. EmptyResponseError is thrown
// ONLY when nothing is extractable at any priority. Two opt-out flags:
//
//   - fallbackToThinking (default true): falls back to ThinkingContent.
//   - fallbackToAnyContent (default true): falls back to ToolCall + any
//     other block (via JSON serialization of string fields).
//
// Design patterns consulted (design-patterns MCP, 2026-09-XX):
//   - Fallback Pattern (fallback-pattern, 66.6% confidence)
//   - Null Object (null-object, 56.4% confidence)
//   - Chain of Responsibility (chain-of-responsibility, 67.8% confidence)

import { describe, expect, it } from "vitest";
import {
  createHostRegistryBackend,
  EmptyResponseError,
  extractAssistantText,
  THINKING_ONLY_MARKER,
  type HostRegistryLike,
} from "../../../src/rlm/backend.js";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";

// ============================================================================
// Test helpers
// ============================================================================

function fakeModel(): Model<"openai-completions"> {
  return { id: "test-model", provider: "test", api: "openai-completions" } as unknown as Model<"openai-completions">;
}

function textBlock(text: string): { type: "text"; text: string } {
  return { type: "text", text };
}

function thinkingBlock(thinking: string): { type: "thinking"; thinking: string } {
  return { type: "thinking", thinking };
}

function toolCallBlock(name = "tool", args: Record<string, unknown> = {}): {
  type: "toolCall"; id: string; name: string; arguments: Record<string, unknown>;
} {
  return { type: "toolCall", id: "t1", name, arguments: args };
}

function assistantMsg(content: unknown[]): AssistantMessage {
  return {
    role: "assistant",
    content: content as AssistantMessage["content"],
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
  } as unknown as AssistantMessage;
}

// ============================================================================
// Group A: extractAssistantText — happy paths (regression)
// ============================================================================

describe("extractAssistantText (RF-220 v2) — regression: text-block behavior", () => {
  it("RF-220.A1: concatena blocos de texto e ignora thinking/toolcall (preserved)", () => {
    const msg = assistantMsg([
      thinkingBlock("hmm"),
      textBlock("par"),
      toolCallBlock(),
      textBlock("te"),
    ]);
    expect(extractAssistantText(msg)).toBe("parte");
  });

  it("RF-220.A2: bloco único de texto é retornado verbatim", () => {
    expect(extractAssistantText(assistantMsg([textBlock("olá mundo")]))).toBe("olá mundo");
  });

  it("RF-220.A3: múltiplos blocos de texto são concatenados sem separador", () => {
    expect(extractAssistantText(assistantMsg([
      textBlock("foo"),
      textBlock("bar"),
      textBlock("baz"),
    ]))).toBe("foobarbaz");
  });

  it("RF-220.A4: thinking presente não polui a saída quando há texto", () => {
    const out = extractAssistantText(assistantMsg([
      thinkingBlock("internal reasoning not for the user"),
      textBlock("user-facing answer"),
    ]));
    expect(out).toBe("user-facing answer");
    expect(out).not.toContain("internal reasoning");
  });
});

// ============================================================================
// Group B: extractAssistantText — thinking fallback (RF-220 v1)
// ============================================================================

describe("extractAssistantText (RF-220 v2) — thinking-only fallback", () => {
  it("RF-220.B1: resposta SOMENTE com thinking retorna o conteúdo marcado", () => {
    const msg = assistantMsg([thinkingBlock("the model thought hard but said nothing")]);
    const out = extractAssistantText(msg);
    expect(out).toContain("the model thought hard but said nothing");
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(true);
  });

  it("RF-220.B2: múltiplos blocos thinking são concatenados com o marcador", () => {
    const out = extractAssistantText(assistantMsg([
      thinkingBlock("first thought "),
      thinkingBlock("second thought"),
    ]));
    expect(out).toBe(`${THINKING_ONLY_MARKER}\nfirst thought second thought`);
  });

  it("RF-220.B3: thinking + toolCall (sem texto) → thinking vence, toolCall ignorado", () => {
    const out = extractAssistantText(assistantMsg([
      toolCallBlock("ignored"),
      thinkingBlock("reasoning matters"),
    ]));
    expect(out).toContain("reasoning matters");
    expect(out).not.toContain("ignored");
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(true);
  });

  it("RF-220.B4: thinking vazio + thinking com conteúdo → apenas o conteúdo é retornado", () => {
    const out = extractAssistantText(assistantMsg([
      thinkingBlock(""),
      thinkingBlock("only this matters"),
    ]));
    expect(out).toBe(`${THINKING_ONLY_MARKER}\nonly this matters`);
  });

  it("RF-220.B5: thinking vazio SEM texto → throws EmptyResponseError", () => {
    const msg = assistantMsg([thinkingBlock("")]);
    expect(() => extractAssistantText(msg)).toThrow(EmptyResponseError);
  });
});

// ============================================================================
// Group C: extractAssistantText — ToolCall fallback (RF-220 v2 NEW)
// ============================================================================

describe("extractAssistantText (RF-220 v2) — NEW: ToolCall fallback", () => {
  it("RF-220.C6: ToolCall-only com argumentos → JSON-serializado com marcador (RF-220 v2 NEW behavior)", () => {
    // Was: throw EmptyResponseError. Now: extract ToolCall name + JSON args with marker.
    const out = extractAssistantText(assistantMsg([
      toolCallBlock("search_docs", { query: "polyrepl RF-220", limit: 10 }),
    ]));
    expect(out).toContain(THINKING_ONLY_MARKER);
    expect(out).toContain("search_docs");
    expect(out).toContain("polyrepl RF-220");
  });

  it("RF-220.C7: ToolCall-only SEM argumentos → apenas name/id com marcador", () => {
    const out = extractAssistantText(assistantMsg([toolCallBlock("ping")]));
    expect(out).toContain(THINKING_ONLY_MARKER);
    expect(out).toContain("ping");
  });

  it("RF-220.C8: ToolCall + thinking (sem texto) → thinking vence", () => {
    const out = extractAssistantText(assistantMsg([
      toolCallBlock("ignored_tool", { x: 1 }),
      thinkingBlock("thinking wins priority"),
    ]));
    expect(out).toContain("thinking wins priority");
    expect(out).not.toContain("ignored_tool");
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(true);
  });

  it("RF-220.C9: ToolCall + texto → texto vence, toolCall ignorado", () => {
    const out = extractAssistantText(assistantMsg([
      toolCallBlock("ignored_tool", { x: 1 }),
      textBlock("text answer"),
    ]));
    expect(out).toBe("text answer");
  });

  it("RF-220.C10: ToolCall-only com fallbackToAnyContent=false → throws (strict opt-out)", () => {
    const msg = assistantMsg([toolCallBlock("any_tool", { x: 1 })]);
    expect(() =>
      extractAssistantText(msg, { fallbackToAnyContent: false }),
    ).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.C11: ToolCall-only com fallbackToThinking=false, fallbackToAnyContent=true → ainda extrai", () => {
    const out = extractAssistantText(
      assistantMsg([toolCallBlock("search_docs", { q: "x" })]),
      { fallbackToThinking: false },
    );
    expect(out).toContain(THINKING_ONLY_MARKER);
    expect(out).toContain("search_docs");
  });

  it("RF-220.C12: bloco ToolCall com arguments não-serializável (e.g. circular) → fallback para String(args)", () => {
    // arguments is an object that contains a non-string circular reference
    const args: Record<string, unknown> = {};
    args.self = args; // circular
    const out = extractAssistantText(assistantMsg([toolCallBlock("weird_tool", args)]));
    // Should still produce SOME output (not throw), marker present, tool name present
    expect(out).toContain(THINKING_ONLY_MARKER);
    expect(out).toContain("weird_tool");
  });
});

// ============================================================================
// Group D: extractAssistantText — Unknown block fallback (RF-220 v2 NEW)
// ============================================================================

describe("extractAssistantText (RF-220 v2) — NEW: unknown / malformed block fallback", () => {
  it("RF-220.D1: bloco com type desconhecido e string fields → extrai como 'k: v | k: v'", () => {
    const msg = assistantMsg([
      { type: "weird_block", payload: "some text", metadata: "more info" } as unknown as { type: "text"; text: string },
    ]);
    const out = extractAssistantText(msg);
    expect(out).toContain(THINKING_ONLY_MARKER);
    expect(out).toContain("payload: some text");
    expect(out).toContain("metadata: more info");
  });

  it("RF-220.D2: bloco com type desconhecido e sem string fields → JSON-serializado com marcador", () => {
    const msg = assistantMsg([
      { type: "weird_block", count: 42, active: true } as unknown as { type: "text"; text: string },
    ]);
    const out = extractAssistantText(msg);
    expect(out).toContain(THINKING_ONLY_MARKER);
    expect(out).toContain("42");
    expect(out).toContain("true");
  });

  it("RF-220.D3: bloco completamente vazio ({}) → pulado", () => {
    const msg = assistantMsg([{} as unknown as { type: "text"; text: string }]);
    // Empty block yields no extractable content; only block → throw
    expect(() => extractAssistantText(msg)).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.D4: mixed text + unknown block → text vence", () => {
    const out = extractAssistantText(assistantMsg([
      { type: "weird", x: 1 } as unknown as { type: "text"; text: string },
      textBlock("real answer"),
    ]));
    expect(out).toBe("real answer");
  });
});

// ============================================================================
// Group E: extractAssistantText — boundary / defensive (preserved)
// ============================================================================

describe("extractAssistantText (RF-220 v2) — boundary and defensive", () => {
  it("RF-220.E1: content vazio continua lançando EmptyResponseError", () => {
    expect(() => extractAssistantText(assistantMsg([]))).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.E2: content undefined/null defensivo → EmptyResponseError (no crash)", () => {
    const msg1 = { role: "assistant", content: undefined } as unknown as AssistantMessage;
    const msg2 = { role: "assistant", content: null } as unknown as AssistantMessage;
    expect(() => extractAssistantText(msg1)).toThrow(/EMPTY_RESPONSE/);
    expect(() => extractAssistantText(msg2)).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.E3: bloco sem campo 'type' é ignorado (defensivo)", () => {
    const out = extractAssistantText(assistantMsg([
      { type: undefined, text: "ignored" } as unknown as { type: "text"; text: string },
      textBlock("kept"),
    ]));
    expect(out).toBe("kept");
  });

  it("RF-220.E4: bloco text com text não-string é ignorado", () => {
    const out = extractAssistantText(assistantMsg([
      { type: "text", text: 123 } as unknown as { type: "text"; text: string },
      textBlock("valid"),
    ]));
    expect(out).toBe("valid");
  });

  it("RF-220.E5: bloco thinking com thinking não-string é ignorado", () => {
    const out = extractAssistantText(assistantMsg([
      { type: "thinking", thinking: 42 } as unknown as { type: "thinking"; thinking: string },
      thinkingBlock("kept"),
    ]));
    expect(out).toBe(`${THINKING_ONLY_MARKER}\nkept`);
  });

  it("RF-220.E6: EmptyResponseError mantém code, name, message e herda de Error", () => {
    try {
      extractAssistantText(assistantMsg([]));
      expect(true).toBe(false);
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect(err).toBeInstanceOf(EmptyResponseError);
      expect((err as EmptyResponseError).code).toBe("EMPTY_RESPONSE");
      expect((err as Error).name).toBe("EmptyResponseError");
      expect((err as Error).message).toMatch(/EMPTY_RESPONSE/);
    }
  });

  it("RF-220.E7: error detail diferencia strict vs lenient mode", () => {
    // Strict (both fallbacks off) — different message
    try {
      extractAssistantText(assistantMsg([thinkingBlock("x")]), {
        fallbackToThinking: false,
        fallbackToAnyContent: false,
      });
      expect(true).toBe(false);
    } catch (err) {
      expect((err as Error).message).toMatch(/fallbackToThinking disabled/);
    }
  });
});

// ============================================================================
// Group F: createHostRegistryBackend — end-to-end with extended fallback
// ============================================================================

describe("createHostRegistryBackend (RF-220 v2) — extended fallback integration", () => {
  it("RF-220.F1: resposta com texto é retornada normalmente (regression)", async () => {
    const registry: HostRegistryLike = {
      complete: async () => assistantMsg([textBlock("pong")]),
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("ping")).resolves.toBe("pong");
  });

  it("RF-220.F2: resposta thinking-only é extraída como fallback", async () => {
    const registry: HostRegistryLike = {
      complete: async () => assistantMsg([thinkingBlock("the model thought")]),
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    const out = await backend.complete("ping");
    expect(out).toContain("the model thought");
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(true);
  });

  it("RF-220.F3: resposta ToolCall-only é extraída como fallback (RF-220 v2 KEY CASE)", async () => {
    const registry: HostRegistryLike = {
      complete: async () => assistantMsg([
        toolCallBlock("search_docs", { query: "polyrepl RF-220" }),
      ]),
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    const out = await backend.complete("ping");
    // Should NOT throw — should return marker + tool call info
    expect(out).toContain(THINKING_ONLY_MARKER);
    expect(out).toContain("search_docs");
  });

  it("RF-220.F4: resposta completamente vazia → EmptyResponseError", async () => {
    const registry: HostRegistryLike = {
      complete: async () => assistantMsg([]),
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("ping")).rejects.toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.F5: thinking-only + system prompt → thinking retornada, systemPrompt aplicado", async () => {
    let seenSystem: unknown = null;
    const registry: HostRegistryLike = {
      complete: async (_m, ctx) => {
        seenSystem = (ctx as { systemPrompt?: string }).systemPrompt;
        return assistantMsg([thinkingBlock("reasoning only")]);
      },
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    const out = await backend.complete("ping", { system: "sys-X" });
    expect(seenSystem).toBe("sys-X");
    expect(out).toContain("reasoning only");
  });

  it("RF-220.F6: falha do registry propaga (RNF-16 — sessão não fica zumbi)", async () => {
    const registry: HostRegistryLike = {
      complete: async () => {
        throw new Error("ECONNREFUSED");
      },
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("x")).rejects.toThrow(/ECONNREFUSED/);
  });

  it("RF-220.F7: fallbackToAnyContent=false opt-out → ToolCall-only ainda throws", async () => {
    const registry: HostRegistryLike = {
      complete: async () => assistantMsg([toolCallBlock("any_tool", { x: 1 })]),
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(
      backend.complete("ping", { fallbackToAnyContent: false }),
    ).rejects.toThrow(/EMPTY_RESPONSE/);
  });
});
