// RF-222: provider failures must never be masked as EMPTY_RESPONSE.
//
// pi-ai RESOLVES (does not throw) when a provider request fails: it returns an
// AssistantMessage with stopReason: "error", a populated errorMessage and
// content: []. extractAssistantText only looked at content, so every upstream
// failure (400 MissingSessionID, 429 rate limit, auth, network) was reported as
// "no extractable text" — which made RF-220 undiagnosable for four attempts.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createHostRegistryBackend,
  extractAssistantText,
  EmptyResponseError,
  ProviderAbortedError,
  ProviderResponseError,
  type HostRegistryLike,
} from "../../../src/rlm/backend.js";
import { buildSessionRlm } from "../../../src/repl/rlm-wiring.js";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";

const MISSING_SESSION =
  "400: {\"type\":\"MissingSessionID\",\"message\":\"Error from provider (Console Go): Request is missing x-opencode-session\"}";
const RATE_LIMITED = "429 {\"type\":\"rate_limit_error\",\"message\":\"Token Plan usage limit reached (2056)\"}";

function assistant(over: Record<string, unknown>): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "opencode-go",
    model: "deepseek-v4.1-flash",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    ...over,
  } as unknown as AssistantMessage;
}
const failed = (errorMessage: string) => assistant({ content: [], stopReason: "error", errorMessage });
const fakeModel = { id: "deepseek-v4.1-flash", provider: "opencode-go", api: "openai-completions" } as unknown as Model<"openai-completions">;

describe("RF-222: extractAssistantText surfaces provider errors", () => {
  it("RF-222.1: stopReason=error with empty content throws a typed PROVIDER_ERROR", () => {
    expect(() => extractAssistantText(failed(MISSING_SESSION))).toThrow(ProviderResponseError);
    try {
      extractAssistantText(failed(MISSING_SESSION));
      expect.unreachable("expected a throw");
    } catch (err) {
      expect((err as ProviderResponseError).code).toBe("PROVIDER_ERROR");
      expect(err).not.toBeInstanceOf(EmptyResponseError);
    }
  });

  it("RF-222.2: the thrown message preserves the upstream diagnostic verbatim", () => {
    expect(() => extractAssistantText(failed(RATE_LIMITED))).toThrow(/429/);
    expect(() => extractAssistantText(failed(RATE_LIMITED))).toThrow(/Token Plan usage limit reached/);
  });

  it("RF-222.3: structured fields expose stopReason and errorMessage for programmatic handling", () => {
    try {
      extractAssistantText(failed(MISSING_SESSION));
      expect.unreachable("expected a throw");
    } catch (err) {
      const e = err as ProviderResponseError;
      expect(e.stopReason).toBe("error");
      expect(e.errorMessage).toBe(MISSING_SESSION);
      expect(e.name).toBe("ProviderResponseError");
    }
  });

  it("RF-222.4: an error stopReason with no errorMessage still yields a typed, non-empty explanation", () => {
    try {
      extractAssistantText(assistant({ content: [], stopReason: "error" }));
      expect.unreachable("expected a throw");
    } catch (err) {
      const e = err as ProviderResponseError;
      expect(e.code).toBe("PROVIDER_ERROR");
      expect(e.message.length).toBeGreaterThan(0);
      expect(e.message).not.toMatch(/^EMPTY_RESPONSE/);
    }
  });

  it("RF-222.5: stopReason=aborted reports cancellation, not an empty response", () => {
    try {
      extractAssistantText(assistant({ content: [], stopReason: "aborted" }));
      expect.unreachable("expected a throw");
    } catch (err) {
      expect(err).toBeInstanceOf(ProviderAbortedError);
      expect((err as ProviderAbortedError).code).toBe("PROVIDER_ABORTED");
      expect(err).not.toBeInstanceOf(EmptyResponseError);
    }
  });

  it("RF-222.6: a genuinely empty successful response still reports EMPTY_RESPONSE", () => {
    expect(() => extractAssistantText(assistant({ content: [], stopReason: "stop" }))).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-222.7: legacy messages with no stopReason keep the pre-existing EMPTY_RESPONSE contract", () => {
    expect(() => extractAssistantText({ role: "assistant", content: [] } as unknown as AssistantMessage)).toThrow(/EMPTY_RESPONSE/);
  });

  it("RF-222.8: credentials leaked into errorMessage are redacted before surfacing", () => {
    const leaky = failed("401 unauthorized: api_key=sk-abcdefgh12345678 and Bearer eyJhbGciOiJIUzI1NiJ9.payload");
    try {
      extractAssistantText(leaky);
      expect.unreachable("expected a throw");
    } catch (err) {
      const message = (err as Error).message;
      expect(message).not.toContain("sk-abcdefgh12345678");
      expect(message).not.toContain("eyJhbGciOiJIUzI1NiJ9.payload");
      expect((err as ProviderResponseError).errorMessage).not.toContain("sk-abcdefgh12345678");
    }
  });

  it("RF-222.9: usable text wins over an error stopReason (content is never discarded)", () => {
    const partial = assistant({ content: [{ type: "text", text: "partial answer" }], stopReason: "error", errorMessage: RATE_LIMITED });
    expect(extractAssistantText(partial)).toBe("partial answer");
  });

  it("RF-222.10: non-error stop reasons keep the RF-220 extraction chain intact", () => {
    const thinkingOnly = assistant({ content: [{ type: "thinking", thinking: "deliberation" }], stopReason: "length" });
    expect(extractAssistantText(thinkingOnly)).toMatch(/deliberation/);
  });
});

describe("RF-222: the typed error propagates through the backend and the journal", () => {
  it("RF-222.11: createHostRegistryBackend rethrows the provider error instead of a bogus empty one", async () => {
    const registry = { complete: vi.fn(async () => failed(MISSING_SESSION)) } as unknown as HostRegistryLike;
    await expect(createHostRegistryBackend(registry, fakeModel).complete("ping")).rejects.toThrow(ProviderResponseError);
  });

  it("RF-222.12: a provider failure does not wedge the backend — the next call succeeds", async () => {
    const ok = assistant({ content: [{ type: "text", text: "recovered" }], stopReason: "stop" });
    const complete = vi.fn().mockResolvedValueOnce(failed(RATE_LIMITED)).mockResolvedValueOnce(ok);
    const backend = createHostRegistryBackend({ complete } as unknown as HostRegistryLike, fakeModel);
    await expect(backend.complete("first")).rejects.toThrow(/429/);
    await expect(backend.complete("second")).resolves.toBe("recovered");
  });

  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rf222-"));
  });
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("RF-222.13: the RLM journal records the upstream reason (redacted), not EMPTY_RESPONSE", async () => {
    const ctx = {
      cwd: dir,
      model: fakeModel,
      modelRegistry: { complete: async () => failed("429 rate_limit_error: account sk-abcdefgh12345678 exhausted") },
    } as unknown as Parameters<typeof buildSessionRlm>[0];
    const rlm = buildSessionRlm(ctx, dir, () => ({}));
    await expect(rlm!.llmQuery("hi", {})).rejects.toThrow();
    const journal = readFileSync(join(dir, ".agent", "events.log"), "utf8");
    expect(journal).toMatch(/sub_llm_error/);
    expect(journal).toMatch(/429 rate_limit_error/);
    expect(journal).not.toMatch(/EMPTY_RESPONSE/);
    expect(journal).not.toContain("sk-abcdefgh12345678");
  });
});
