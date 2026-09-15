// RF-221: provider session-affinity headers for sub-LLM calls.
//
// Root cause (2026-09-15, proven live against opencode-go/deepseek-v4.1-flash):
// pi-coding-agent attaches `x-opencode-session` + `x-opencode-client` ONLY on the
// main-agent path (core/sdk.js -> mergeProviderAttributionHeaders). An extension
// calling modelRegistry.complete() directly sends no such header, so opencode-go
// rejects the request with 400 MissingSessionID. pi-ai RESOLVES that failure (it
// does not throw) as `content: []`, which surfaced as a bogus EMPTY_RESPONSE.
//
// Patterns: Strategy (per-provider header policy), Null Object (undefined when
// not applicable), Adapter (createHostRegistryBackend forwards the headers).
import { describe, expect, it, vi } from "vitest";
import { createHostRegistryBackend, resolveProviderSessionHeaders, type HostRegistryLike } from "../../../src/rlm/backend.js";
import { buildSessionRlm } from "../../../src/repl/rlm-wiring.js";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";

const OPENCODE_SESSION = "01a0a30c-f2a5-73a0-b52a-0fd146a6ff40";

function model(over: Record<string, unknown>): Model<"openai-completions"> {
  return { id: "m", api: "openai-completions", ...over } as unknown as Model<"openai-completions">;
}
const opencodeGo = model({ id: "deepseek-v4.1-flash", provider: "opencode-go", baseUrl: "https://opencode.ai/zen/go/v1" });
const opencodeNative = model({ provider: "opencode", baseUrl: "https://api.opencode.ai" });
const thirdPartyOnOpenCodeHost = model({ provider: "some-vendor", baseUrl: "https://opencode.ai/v1" });
const minimax = model({ provider: "minimax", baseUrl: "https://api.minimax.io/anthropic" });
const bareProvider = model({ provider: "test", baseUrl: "https://example.test/v1" });

function assistantWith(text: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
  } as unknown as AssistantMessage;
}

describe("RF-221: resolveProviderSessionHeaders — per-provider header policy (Strategy)", () => {
  it("RF-221.1: opencode-go model yields the exact session header pair", () => {
    expect(resolveProviderSessionHeaders(opencodeGo, OPENCODE_SESSION)).toEqual({
      "x-opencode-session": OPENCODE_SESSION,
      "x-opencode-client": "pi",
    });
  });

  it("RF-221.2: provider 'opencode' (non-go) yields the same header pair", () => {
    expect(resolveProviderSessionHeaders(opencodeNative, OPENCODE_SESSION)).toEqual({
      "x-opencode-session": OPENCODE_SESSION,
      "x-opencode-client": "pi",
    });
  });

  it("RF-221.3: any provider routed through an opencode.ai host gets the headers", () => {
    expect(resolveProviderSessionHeaders(thirdPartyOnOpenCodeHost, OPENCODE_SESSION)).toEqual({
      "x-opencode-session": OPENCODE_SESSION,
      "x-opencode-client": "pi",
    });
  });

  it("RF-221.1b: provider identity alone is sufficient — a non-opencode baseUrl still gets headers", () => {
    // Guards against the provider branch being dead code that only works because
    // the fixture baseUrl happens to be on opencode.ai (proxy / custom gateway).
    const viaProxy = model({ provider: "opencode-go", baseUrl: "https://internal-proxy.example/v1" });
    expect(resolveProviderSessionHeaders(viaProxy, OPENCODE_SESSION)).toEqual({
      "x-opencode-session": OPENCODE_SESSION,
      "x-opencode-client": "pi",
    });
  });

  it("RF-221.2b: provider 'opencode' with a non-opencode baseUrl still gets headers", () => {
    const viaProxy = model({ provider: "opencode", baseUrl: "https://internal-proxy.example/v1" });
    expect(resolveProviderSessionHeaders(viaProxy, OPENCODE_SESSION)).toEqual({
      "x-opencode-session": OPENCODE_SESSION,
      "x-opencode-client": "pi",
    });
  });

  it("RF-221.4: unrelated providers receive NO session headers (no credential/identity leak)", () => {
    expect(resolveProviderSessionHeaders(minimax, OPENCODE_SESSION)).toBeUndefined();
    expect(resolveProviderSessionHeaders(bareProvider, OPENCODE_SESSION)).toBeUndefined();
  });

  it("RF-221.5: absent, empty, or whitespace-only session id yields no headers", () => {
    for (const sid of [undefined, "", "   ", "\t\n"]) {
      expect(resolveProviderSessionHeaders(opencodeGo, sid as string | undefined)).toBeUndefined();
    }
  });

  it("RF-221.6: malformed or missing baseUrl never throws and never misroutes (fail-safe)", () => {
    expect(resolveProviderSessionHeaders(model({ provider: "test", baseUrl: "not a url" }), OPENCODE_SESSION)).toBeUndefined();
    expect(resolveProviderSessionHeaders(model({ provider: "test" }), OPENCODE_SESSION)).toBeUndefined();
    expect(resolveProviderSessionHeaders(model({ provider: "test", baseUrl: 42 }), OPENCODE_SESSION)).toBeUndefined();
  });

  it("RF-221.7: host matching is exact — look-alike and injected hosts are rejected", () => {
    for (const baseUrl of [
      "https://not-opencode.ai/v1",
      "https://opencode.ai.evil.test/v1",
      "https://evil.test/?next=opencode.ai",
      "https://evil.test/#opencode.ai",
    ]) {
      expect(resolveProviderSessionHeaders(model({ provider: "test", baseUrl }), OPENCODE_SESSION)).toBeUndefined();
    }
  });

  it("RF-221.8: a null model yields no headers instead of throwing", () => {
    expect(resolveProviderSessionHeaders(undefined, OPENCODE_SESSION)).toBeUndefined();
  });

  it("RF-221.9: each call returns a fresh object (callers cannot poison later calls)", () => {
    const first = resolveProviderSessionHeaders(opencodeGo, OPENCODE_SESSION)!;
    first["x-opencode-session"] = "tampered";
    expect(resolveProviderSessionHeaders(opencodeGo, OPENCODE_SESSION)).toEqual({
      "x-opencode-session": OPENCODE_SESSION,
      "x-opencode-client": "pi",
    });
  });

  it("RF-221.10: header names are lowercase kebab-case as the provider expects", () => {
    const headers = resolveProviderSessionHeaders(opencodeGo, OPENCODE_SESSION)!;
    expect(Object.keys(headers).sort()).toEqual(["x-opencode-client", "x-opencode-session"]);
  });
});

describe("RF-221: createHostRegistryBackend forwards session headers to the registry", () => {
  it("RF-221.11: opencode-go model + session id reaches complete() as options.headers", async () => {
    const registry = { complete: vi.fn(async () => assistantWith("pong")) } as unknown as HostRegistryLike;
    await createHostRegistryBackend(registry, opencodeGo, OPENCODE_SESSION).complete("ping");
    const options = (registry.complete as ReturnType<typeof vi.fn>).mock.calls[0]![2] as { headers?: Record<string, string> };
    expect(options.headers).toEqual({ "x-opencode-session": OPENCODE_SESSION, "x-opencode-client": "pi" });
  });

  it("RF-221.12: unrelated model sends no headers at all (Null Object, not an empty map)", async () => {
    const registry = { complete: vi.fn(async () => assistantWith("ok")) } as unknown as HostRegistryLike;
    await createHostRegistryBackend(registry, minimax, OPENCODE_SESSION).complete("ping");
    const options = (registry.complete as ReturnType<typeof vi.fn>).mock.calls[0]![2] as { headers?: unknown };
    expect(options?.headers).toBeUndefined();
  });

  it("RF-221.13: omitting the session id preserves the legacy no-options call shape", async () => {
    const registry = { complete: vi.fn(async () => assistantWith("ok")) } as unknown as HostRegistryLike;
    await createHostRegistryBackend(registry, opencodeGo).complete("ping");
    expect((registry.complete as ReturnType<typeof vi.fn>).mock.calls[0]![2]).toBeUndefined();
  });

  it("RF-221.14: an abort signal and the session headers coexist on the same call", async () => {
    const registry = { complete: vi.fn(async () => assistantWith("ok")) } as unknown as HostRegistryLike;
    const controller = new AbortController();
    await createHostRegistryBackend(registry, opencodeGo, OPENCODE_SESSION).complete("ping", { signal: controller.signal });
    const options = (registry.complete as ReturnType<typeof vi.fn>).mock.calls[0]![2] as {
      signal?: AbortSignal;
      headers?: Record<string, string>;
    };
    expect(options.signal).toBe(controller.signal);
    expect(options.headers?.["x-opencode-session"]).toBe(OPENCODE_SESSION);
  });

  it("RF-221.15: the session id is also forwarded as options.sessionId (provider cache routing)", async () => {
    const registry = { complete: vi.fn(async () => assistantWith("ok")) } as unknown as HostRegistryLike;
    await createHostRegistryBackend(registry, opencodeGo, OPENCODE_SESSION).complete("ping");
    const options = (registry.complete as ReturnType<typeof vi.fn>).mock.calls[0]![2] as { sessionId?: string };
    expect(options.sessionId).toBe(OPENCODE_SESSION);
  });

  it("RF-221.16: text extraction still applies once the headers are in place", async () => {
    const registry = { complete: vi.fn(async () => assistantWith("the answer")) } as unknown as HostRegistryLike;
    await expect(createHostRegistryBackend(registry, opencodeGo, OPENCODE_SESSION).complete("ping")).resolves.toBe("the answer");
  });
});

describe("RF-221: buildSessionRlm threads the host session id into the sub-LLM", () => {
  const PROJECT = "/tmp/rf221";

  function ctxWith(sessionManager: unknown, capture: { headers?: unknown }) {
    return {
      cwd: "/tmp",
      model: { id: "deepseek-v4.1-flash", provider: "opencode-go", api: "openai-completions", baseUrl: "https://opencode.ai/zen/go/v1" },
      modelRegistry: {
        complete: async (_m: unknown, _c: unknown, options?: unknown) => {
          capture.headers = (options as { headers?: unknown } | undefined)?.headers;
          return assistantWith("wired");
        },
      },
      ...(sessionManager !== undefined ? { sessionManager } : {}),
    } as unknown as Parameters<typeof buildSessionRlm>[0];
  }

  it("RF-221.17: session id from ctx.sessionManager reaches the provider headers", async () => {
    const capture: { headers?: unknown } = {};
    const rlm = buildSessionRlm(ctxWith({ getSessionId: () => OPENCODE_SESSION }, capture), PROJECT, () => ({}));
    expect(rlm).not.toBeNull();
    await expect(rlm!.llmQuery("hi", {})).resolves.toBe("wired");
    expect(capture.headers).toEqual({ "x-opencode-session": OPENCODE_SESSION, "x-opencode-client": "pi" });
  });

  it("RF-221.18: a missing sessionManager degrades gracefully (no crash, no headers)", async () => {
    const capture: { headers?: unknown } = {};
    const rlm = buildSessionRlm(ctxWith(undefined, capture), PROJECT, () => ({}));
    await expect(rlm!.llmQuery("hi", {})).resolves.toBe("wired");
    expect(capture.headers).toBeUndefined();
  });

  it("RF-221.19: a throwing getSessionId() must not break the sub-LLM path", async () => {
    const capture: { headers?: unknown } = {};
    const rlm = buildSessionRlm(
      ctxWith({ getSessionId: () => { throw new Error("session manager disposed"); } }, capture),
      PROJECT,
      () => ({}),
    );
    await expect(rlm!.llmQuery("hi", {})).resolves.toBe("wired");
    expect(capture.headers).toBeUndefined();
  });

  it("RF-221.20: a non-string session id is ignored rather than stringified into a header", async () => {
    const capture: { headers?: unknown } = {};
    const rlm = buildSessionRlm(ctxWith({ getSessionId: () => 12345 }, capture), PROJECT, () => ({}));
    await expect(rlm!.llmQuery("hi", {})).resolves.toBe("wired");
    expect(capture.headers).toBeUndefined();
  });
});
