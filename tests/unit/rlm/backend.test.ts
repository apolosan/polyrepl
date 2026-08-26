// RF-13/S0: contrato do backend sub-LLM (Rota R — ModelRegistry do host)
// Padrões: Gateway/Facade sobre ctx.modelRegistry; FakeBackend injetável (RNF-14).
import { describe, expect, it, vi } from "vitest";
import {
  createHostRegistryBackend,
  extractAssistantText,
  type HostRegistryLike,
} from "../../../src/rlm/backend.js";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";

function fakeAssistant(text: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
  } as unknown as AssistantMessage;
}

function fakeModel(): Model<"openai-completions"> {
  return { id: "test-model", provider: "test", api: "openai-completions" } as unknown as Model<"openai-completions">;
}

describe("extractAssistantText", () => {
  it("RF-13/S0: concatena blocos de texto e ignora thinking/toolcall", () => {
    const msg = {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "hmm" },
        { type: "text", text: "par" },
        { type: "toolCall", id: "t1", name: "x", arguments: {} },
        { type: "text", text: "te" },
      ],
    } as unknown as AssistantMessage;
    expect(extractAssistantText(msg)).toBe("parte");
  });

  it("RF-13/S0: resposta sem texto produz erro tipado EMPTY_RESPONSE", () => {
    const msg = { role: "assistant", content: [] } as unknown as AssistantMessage;
    expect(() => extractAssistantText(msg)).toThrow(/EMPTY_RESPONSE/);
  });
});

describe("createHostRegistryBackend", () => {
  it("RF-13/S0: completa via registry.complete e retorna texto (FakeRegistry)", async () => {
    const registry = {
      complete: vi.fn(async (_m: unknown, _c: unknown, _o: unknown) => fakeAssistant("pong")),
    } as unknown as HostRegistryLike;
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("ping")).resolves.toBe("pong");
    expect(registry.complete).toHaveBeenCalledTimes(1);
  });

  it("RF-13/S0: monta Context com system opcional e prompt como UserMessage", async () => {
    let seenContext: unknown;
    const registry = {
      complete: vi.fn(async (_m: unknown, c: unknown) => {
        seenContext = c;
        return fakeAssistant("ok");
      }),
    } as unknown as HostRegistryLike;
    const backend = createHostRegistryBackend(registry, fakeModel());
    await backend.complete("pergunta", { system: "sys" });
    const ctx = seenContext as { systemPrompt?: string; messages: Array<{ role: string; content: string }> };
    expect(ctx.systemPrompt).toBe("sys");
    expect(ctx.messages).toHaveLength(1);
    expect(ctx.messages[0]?.role).toBe("user");
    expect(ctx.messages[0]?.content).toBe("pergunta");
  });

  it("RNF-16/S0: falha do registry propaga erro tipado e não deixa sessão zumbi", async () => {
    const registry = {
      complete: vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    } as unknown as HostRegistryLike;
    const backend = createHostRegistryBackend(registry, fakeModel());
    await expect(backend.complete("x")).rejects.toThrow(/ECONNREFUSED/);
    // turno seguinte vivo: segunda chamada ainda executa
    (registry.complete as ReturnType<typeof vi.fn>).mockResolvedValueOnce(fakeAssistant("recuperado"));
    await expect(backend.complete("y")).resolves.toBe("recuperado");
  });
});
