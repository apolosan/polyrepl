// RF-220 v3 — String and Top-Level Field Fallback for Sub-LLM Extraction.
//
// Background (RF-220 v1/v2): extractAssistantText() already handles three content
// shapes via Chain of Responsibility:
//   1. TextContent blocks    (priority 1, real text, no marker)
//   2. ThinkingContent blocks (priority 2, gated by fallbackToThinking, marker)
//   3. ToolCall / unknown blocks (priority 3, gated by fallbackToAnyContent, marker)
// EmptyResponseError is thrown when ALL three priorities fail to extract.
//
// RF-220 v3 bug (root cause): the defensive check
//     const blocks = Array.isArray(msg?.content) ? msg.content : [];
// silently collapses every non-array `content` shape (plain string, object with
// text-like fields, etc.) to an empty array, and the loop never inspects
// top-level message fields like `msg.text` / `msg.message` / `msg.output` /
// `msg.response`. Reproduces in production with opencode-go/deepseek-v4-flash
// (openai-completions API) where reasoning-only responses can surface with
// `content` as a string or with the answer at the message level.
//
// RF-220 v3 fix (Chain of Responsibility extended with two new primary tiers):
//   0. Plain-string `content`           (priority 0, real text, no marker)
//   0.5. Non-array object `content` with text-like fields (priority 0.5)
//   0.75. Top-level `msg.text`/`message`/`output`/`response` (priority 0.75)
//   ...existing v1/v2 priorities unchanged...
// EmptyResponseError remains the safety net for genuinely empty responses.
// No opt-out flag is required — these are real-text paths, not degraded paths.
//
// Design patterns consulted (design-patterns MCP, 2026-09-XX):
//   - Fallback Pattern (fallback-pattern, 66.6% confidence)
//   - Null Object (null-object, 56.4% confidence)
//   - Chain of Responsibility (chain-of-responsibility, 67.8% confidence)
//
// Regression contract — these tests MUST NOT break any existing v1/v2 test
// in tests/unit/rlm/backend-thinking-fallback.test.ts (RF-220.A..F groups).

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
// Test helpers (mirrors v2 helpers for consistency)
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
    content: content as unknown as AssistantMessage["content"],
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
  } as unknown as AssistantMessage;
}

function rawMsg(extra: Record<string, unknown>): Record<string, unknown> {
  // Build a minimal but realistic AssistantMessage-like object.
  return {
    role: "assistant",
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
    ...extra,
  };
}

// ============================================================================
// Group F: `content` as plain string (RF-220 v3 NEW primary tier)
// ============================================================================

describe("extractAssistantText (RF-220 v3) — content as plain string", () => {
  it("RF-220.V3.F1: content as non-empty plain string returns verbatim (NO marker)", () => {
    const out = extractAssistantText(rawMsg({ content: "the answer" }) as unknown as AssistantMessage);
    expect(out).toBe("the answer");
    // Real text path — must NOT carry the [non-text-fallback] marker.
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(false);
  });

  it("RF-220.V3.F2: content as plain string with leading/trailing whitespace returns trimmed", () => {
    const out = extractAssistantText(rawMsg({ content: "  trimmed answer  " }) as unknown as AssistantMessage);
    expect(out).toBe("trimmed answer");
  });

  it("RF-220.V3.F3: content as string '0' (falsy-looking) returns '0' verbatim", () => {
    // Regression: a naive `if (content)` check would silently drop the string "0".
    const out = extractAssistantText(rawMsg({ content: "0" }) as unknown as AssistantMessage);
    expect(out).toBe("0");
  });

  it("RF-220.V3.F4: content as string 'false' returns 'false' verbatim", () => {
    const out = extractAssistantText(rawMsg({ content: "false" }) as unknown as AssistantMessage);
    expect(out).toBe("false");
  });

  it("RF-220.V3.F5: content as empty string '' throws EmptyResponseError (safety net)", () => {
    const msg = rawMsg({ content: "" });
    expect(() => extractAssistantText(msg as unknown as AssistantMessage)).toThrow(EmptyResponseError);
    expect(() => extractAssistantText(msg as unknown as AssistantMessage)).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.F6: content as whitespace-only string '   ' throws EmptyResponseError", () => {
    // Trimming yields empty -> safety net must trigger.
    const msg = rawMsg({ content: "   \n\t  " });
    expect(() => extractAssistantText(msg as unknown as AssistantMessage)).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.F7: content as string with unicode + emojis returns verbatim (no encoding transform)", () => {
    const msg = "olá 🌟 мир — 中文 mixed";
    const out = extractAssistantText(rawMsg({ content: msg }) as unknown as AssistantMessage);
    expect(out).toBe(msg);
  });

  it("RF-220.V3.F8: content as string with multiline + JSON-special chars returns the trimmed verbatim", () => {
    // Trailing/leading whitespace is intentionally trimmed (F2 semantics); the
    // inner multiline + JSON-special content must be returned without any
    // transformation (no quoting, no escaping, no reformatting).
    const raw = "  line1\nline2\n{\"k\":\"v\",\"arr\":[1,2,3]}  ";
    const expected = "line1\nline2\n{\"k\":\"v\",\"arr\":[1,2,3]}";
    const out = extractAssistantText(rawMsg({ content: raw }) as unknown as AssistantMessage);
    expect(out).toBe(expected);
    // Verify newline preserved (not collapsed to space).
    expect(out).toContain("\n");
  });
});

// ============================================================================
// Group G: `content` as non-array object (RF-220 v3 NEW edge tier)
// ============================================================================

describe("extractAssistantText (RF-220 v3) — content as non-array object", () => {
  it("RF-220.V3.G1: content as {text: 'hi'} returns 'hi'", () => {
    const out = extractAssistantText(rawMsg({ content: { text: "hi" } }) as unknown as AssistantMessage);
    expect(out).toBe("hi");
  });

  it("RF-220.V3.G2: content as {message: 'hi'} returns 'hi'", () => {
    const out = extractAssistantText(rawMsg({ content: { message: "hi" } }) as unknown as AssistantMessage);
    expect(out).toBe("hi");
  });

  it("RF-220.V3.G3: content as {output: 'ok'} returns 'ok'", () => {
    const out = extractAssistantText(rawMsg({ content: { output: "ok" } }) as unknown as AssistantMessage);
    expect(out).toBe("ok");
  });

  it("RF-220.V3.G4: content as {response: 'yes'} returns 'yes'", () => {
    const out = extractAssistantText(rawMsg({ content: { response: "yes" } }) as unknown as AssistantMessage);
    expect(out).toBe("yes");
  });

  it("RF-220.V3.G5: content object with multiple text-like fields — 'text' wins by priority", () => {
    // Priority order inside object: text > message > output > response
    const out = extractAssistantText(
      rawMsg({ content: { text: "first", message: "second", output: "third", response: "fourth" } }) as unknown as AssistantMessage,
    );
    expect(out).toBe("first");
  });

  it("RF-220.V3.G6: content object with empty 'text' field falls through to 'message'", () => {
    const out = extractAssistantText(
      rawMsg({ content: { text: "", message: "fallback" } }) as unknown as AssistantMessage,
    );
    expect(out).toBe("fallback");
  });

  it("RF-220.V3.G7: content object with no known text-like fields throws EmptyResponseError", () => {
    const msg = rawMsg({ content: { foo: "bar", count: 42 } });
    expect(() => extractAssistantText(msg as unknown as AssistantMessage)).toThrow(/EMPTY_RESPONSE/);
  });
});

// ============================================================================
// Group H: Top-level message fields (RF-220 v3 NEW secondary tier)
// ============================================================================

describe("extractAssistantText (RF-220 v3) — top-level message fields", () => {
  it("RF-220.V3.H1: msg.text non-empty string returns text", () => {
    const out = extractAssistantText(rawMsg({ text: "the answer" }) as unknown as AssistantMessage);
    expect(out).toBe("the answer");
  });

  it("RF-220.V3.H2: msg.message non-empty string returns message", () => {
    const out = extractAssistantText(rawMsg({ message: "the answer" }) as unknown as AssistantMessage);
    expect(out).toBe("the answer");
  });

  it("RF-220.V3.H3: msg.output non-empty string returns output", () => {
    const out = extractAssistantText(rawMsg({ output: "ok" }) as unknown as AssistantMessage);
    expect(out).toBe("ok");
  });

  it("RF-220.V3.H4: msg.response non-empty string returns response", () => {
    const out = extractAssistantText(rawMsg({ response: "yes" }) as unknown as AssistantMessage);
    expect(out).toBe("yes");
  });

  it("RF-220.V3.H5: msg.text + msg.message both non-empty — text wins (deterministic priority)", () => {
    const out = extractAssistantText(
      rawMsg({ text: "first", message: "second" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("first");
  });

  it("RF-220.V3.H6: msg.text empty + msg.message non-empty — returns message", () => {
    const out = extractAssistantText(
      rawMsg({ text: "", message: "fallback" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("fallback");
  });

  it("RF-220.V3.H7: msg.text null + msg.message non-empty — returns message (skip nulls)", () => {
    const out = extractAssistantText(
      rawMsg({ text: null, message: "fallback" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("fallback");
  });

  it("RF-220.V3.H8: msg.text + msg.message both equal 'X' — returns 'X' (deterministic)", () => {
    const out = extractAssistantText(
      rawMsg({ text: "X", message: "X" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("X");
  });
});

// ============================================================================
// Group I: Combined shapes — priority ordering across all tiers
// ============================================================================

describe("extractAssistantText (RF-220 v3) — combined shapes and priority", () => {
  it("RF-220.V3.I1: content array [text] + msg.text 'Y' — content array text wins", () => {
    // Content array takes precedence over top-level fields (existing priority 1).
    const out = extractAssistantText(
      rawMsg({ content: [textBlock("from-block")], text: "from-top-level" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("from-block");
  });

  it("RF-220.V3.I2: content array [] + msg.text 'Y' — returns top-level text", () => {
    const out = extractAssistantText(
      rawMsg({ content: [], text: "from-top-level" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("from-top-level");
  });

  it("RF-220.V3.I3: content array [thinking] + msg.text 'Y' — thinking wins (existing priority)", () => {
    // Thinking block is a degraded fallback; even with marker it takes priority
    // over the top-level text fallback (which is also a degraded fallback).
    const out = extractAssistantText(
      rawMsg({ content: [thinkingBlock("deep thought")], text: "from-top-level" }) as unknown as AssistantMessage,
    );
    expect(out).toContain("deep thought");
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(true);
  });

  it("RF-220.V3.I4: content string 'X' + msg.text 'Y' — content string wins (both real text)", () => {
    const out = extractAssistantText(
      rawMsg({ content: "from-content", text: "from-top-level" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("from-content");
  });

  it("RF-220.V3.I5: content null + msg.text 'Y' — returns top-level text", () => {
    const out = extractAssistantText(
      rawMsg({ content: null, text: "from-top-level" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("from-top-level");
  });

  it("RF-220.V3.I6: content undefined + msg.text 'Y' — returns top-level text", () => {
    const out = extractAssistantText(
      rawMsg({ content: undefined, text: "from-top-level" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("from-top-level");
  });

  it("RF-220.V3.I7: content string '' + msg.text 'Y' — returns top-level text (string empty, skip to next tier)", () => {
    const out = extractAssistantText(
      rawMsg({ content: "", text: "from-top-level" }) as unknown as AssistantMessage,
    );
    expect(out).toBe("from-top-level");
  });
});

// ============================================================================
// Group J: Defensive — non-text non-array non-object types
// ============================================================================

describe("extractAssistantText (RF-220 v3) — defensive: invalid content shapes", () => {
  it("RF-220.V3.J1: msg is null throws EmptyResponseError (no crash)", () => {
    expect(() => extractAssistantText(null as unknown as AssistantMessage)).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.J2: msg is undefined throws EmptyResponseError (no crash)", () => {
    expect(() => extractAssistantText(undefined as unknown as AssistantMessage)).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.J3: content is Number 42 throws (not string, not array)", () => {
    expect(() =>
      extractAssistantText(rawMsg({ content: 42 }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.J4: content is Boolean false throws (not string, not array)", () => {
    expect(() =>
      extractAssistantText(rawMsg({ content: false }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.J5: content is BigInt throws (not string, not array)", () => {
    expect(() =>
      extractAssistantText(rawMsg({ content: BigInt(123) }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });
});

// ============================================================================
// Group K: Marker semantics — real text paths must NOT carry marker
// ============================================================================

describe("extractAssistantText (RF-220 v3) — marker semantics regression", () => {
  it("RF-220.V3.K1: content as string returns WITHOUT marker (real text)", () => {
    const out = extractAssistantText(rawMsg({ content: "answer" }) as unknown as AssistantMessage);
    expect(out).not.toContain(THINKING_ONLY_MARKER);
  });

  it("RF-220.V3.K2: msg.text returns WITHOUT marker (real text)", () => {
    const out = extractAssistantText(rawMsg({ text: "answer" }) as unknown as AssistantMessage);
    expect(out).not.toContain(THINKING_ONLY_MARKER);
  });

  it("RF-220.V3.K3: thinking block still returns WITH marker (v1/v2 regression)", () => {
    const out = extractAssistantText(assistantMsg([thinkingBlock("thought")]));
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(true);
  });

  it("RF-220.V3.K4: toolCall block still returns WITH marker (v2 regression)", () => {
    const out = extractAssistantText(assistantMsg([toolCallBlock("search", { q: "x" })]));
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(true);
  });
});

// ============================================================================
// Group L: Opt-out flag semantics preserved
// ============================================================================

describe("extractAssistantText (RF-220 v3) — opt-out flag semantics", () => {
  it("RF-220.V3.L1: fallbackToThinking=false + content string returns string (real text, no flag check)", () => {
    const out = extractAssistantText(
      rawMsg({ content: "answer" }) as unknown as AssistantMessage,
      { fallbackToThinking: false },
    );
    expect(out).toBe("answer");
  });

  it("RF-220.V3.L2: fallbackToAnyContent=false + content string returns string (real text path)", () => {
    const out = extractAssistantText(
      rawMsg({ content: "answer" }) as unknown as AssistantMessage,
      { fallbackToAnyContent: false },
    );
    expect(out).toBe("answer");
  });

  it("RF-220.V3.L3: fallbackToAnyContent=false + content [] + msg.text 'X' returns 'X' (real text wins over flag)", () => {
    // Real-text tiers (string, top-level) MUST NOT be gated by fallbackToAnyContent,
    // which is reserved for degraded non-text tiers (thinking/toolCall/unknown).
    const out = extractAssistantText(
      rawMsg({ content: [], text: "answer" }) as unknown as AssistantMessage,
      { fallbackToAnyContent: false },
    );
    expect(out).toBe("answer");
  });

  it("RF-220.V3.L4: both flags false + genuinely empty msg — still throws (safety net preserved)", () => {
    expect(() =>
      extractAssistantText(rawMsg({}) as unknown as AssistantMessage, {
        fallbackToThinking: false,
        fallbackToAnyContent: false,
      }),
    ).toThrow(/fallbackToThinking disabled/);
  });
});

// ============================================================================
// Group M: End-to-end via createHostRegistryBackend
// ============================================================================

describe("createHostRegistryBackend (RF-220 v3) — end-to-end integration", () => {
  it("RF-220.V3.M1: registry returns {content: 'string answer'} — backend.complete returns the string", async () => {
    const registry: HostRegistryLike = {
      complete: async () => rawMsg({ content: "string answer" }) as unknown as AssistantMessage,
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("ping")).resolves.toBe("string answer");
  });

  it("RF-220.V3.M2: registry returns {content: null, text: 'top-level'} — backend.complete returns top-level", async () => {
    const registry: HostRegistryLike = {
      complete: async () => rawMsg({ content: null, text: "top-level" }) as unknown as AssistantMessage,
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("ping")).resolves.toBe("top-level");
  });

  it("RF-220.V3.M3: registry returns {content: {text: 'obj text'}} — backend.complete returns obj text", async () => {
    const registry: HostRegistryLike = {
      complete: async () => rawMsg({ content: { text: "obj text" } }) as unknown as AssistantMessage,
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("ping")).resolves.toBe("obj text");
  });

  it("RF-220.V3.M4: registry returns truly empty msg — backend.complete throws EmptyResponseError", async () => {
    const registry: HostRegistryLike = {
      complete: async () => rawMsg({}) as unknown as AssistantMessage,
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("ping")).rejects.toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.M5: registry returns content array [text, thinking] — text block wins (no marker)", async () => {
    // Regression: when content is a proper block array containing both text and
    // thinking blocks, the text block (priority 1) wins over the thinking block
    // (priority 2) and the result carries no [non-text-fallback] marker.
    const registry: HostRegistryLike = {
      complete: async () =>
        rawMsg({
          content: [textBlock("real answer"), thinkingBlock("thought")],
        }) as unknown as AssistantMessage,
    };
    const backend = createHostRegistryBackend(registry, fakeModel());
    const out = await backend.complete("ping");
    expect(out).toBe("real answer");
    expect(out.startsWith(THINKING_ONLY_MARKER)).toBe(false);
  });
});

// ============================================================================
// Group N: Subtle defensive cases — empty edge cases
// ============================================================================

describe("extractAssistantText (RF-220 v3) — subtle empty edge cases", () => {
  it("RF-220.V3.N1: msg.content = 0 (number zero) — throws (not treated as empty string)", () => {
    expect(() =>
      extractAssistantText(rawMsg({ content: 0 }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.N2: msg.content = '' (empty string) — throws (no false positive)", () => {
    expect(() =>
      extractAssistantText(rawMsg({ content: "" }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.N3: msg.content = ' ' (single space) — throws (trimmed-empty)", () => {
    expect(() =>
      extractAssistantText(rawMsg({ content: " " }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.N4: msg.content = '  hi  ' — returns 'hi' (trimmed)", () => {
    expect(
      extractAssistantText(rawMsg({ content: "  hi  " }) as unknown as AssistantMessage),
    ).toBe("hi");
  });

  it("RF-220.V3.N5: msg.content object {text: '   '} (whitespace-only) — falls through to throw", () => {
    expect(() =>
      extractAssistantText(rawMsg({ content: { text: "   " } }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-220.V3.N6: msg.text = '' (empty) + msg.message = '' (empty) — throws (safety net)", () => {
    expect(() =>
      extractAssistantText(rawMsg({ text: "", message: "" }) as unknown as AssistantMessage),
    ).toThrow(/EMPTY_RESPONSE/);
  });
});
