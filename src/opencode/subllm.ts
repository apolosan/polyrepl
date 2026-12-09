// OpenCode sub-LLM (docs/opencode_plugin.html P3-2): the RLM narratives run through OpenCode's
// stateless `ctx.experimental.generate.text` (no session, history or tools) with the session's own
// model, behind the same `HostRegistryLike.complete()` contract as the pi and Claude Code registries.
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import type { HostRegistryLike } from "../rlm/backend.js";

export interface OpenCodeModelRef { providerID: string; id: string }
export interface GenerateTextInput { prompt: string; model?: OpenCodeModelRef }
export interface GenerateTextOutput { text?: string; tokens?: { input?: number; output?: number } }
export type GenerateText = (input: GenerateTextInput) => Promise<GenerateTextOutput>;
interface CallOptions { signal?: AbortSignal; timeoutMs?: number }

/** Model descriptor for the RLM backend; an empty id means "OpenCode's default model". Mutable in place. */
export function openCodeModel(ref: OpenCodeModelRef | undefined): Model<string> {
  const id = ref?.id ?? "";
  return { id, name: id || "opencode-default", provider: ref?.providerID ?? "", api: "opencode-generate", reasoning: false } as unknown as Model<string>;
}

function partsText(content: unknown): string {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((p: { type?: string; text?: string }) => (p?.type === "text" ? p.text ?? "" : "")).join("") : "";
}

/** One prompt: system rules, then the turns (generate.text takes a single prompt). */
function toPrompt(context: Context): string {
  const turns = context.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${partsText((m as { content: unknown }).content)}`);
  return [context.systemPrompt, ...turns].filter(Boolean).join("\n\n");
}

function message(model: Model<string>, fields: Partial<AssistantMessage> & { text?: string; input?: number; output?: number }): AssistantMessage {
  const { text, input = 0, output = 0, ...rest } = fields;
  return {
    role: "assistant",
    content: text !== undefined ? [{ type: "text", text }] : [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "stop",
    timestamp: Date.now(),
    ...rest,
  } as AssistantMessage;
}

export function createOpenCodeRegistry(generate: GenerateText): HostRegistryLike {
  return {
    async complete(model, context, options) {
      const o = (options ?? {}) as CallOptions;
      if (o.signal?.aborted) return message(model, { stopReason: "aborted", errorMessage: "aborted" });
      // The generate API takes no signal: deadline and abort are enforced by racing the call.
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;
      const stop = new Promise<AssistantMessage>((resolve) => {
        if (typeof o.timeoutMs === "number" && o.timeoutMs > 0) {
          timer = setTimeout(() => resolve(message(model, { stopReason: "error", errorMessage: `timeout after ${o.timeoutMs} ms` })), o.timeoutMs);
        }
        onAbort = () => resolve(message(model, { stopReason: "aborted", errorMessage: "aborted" }));
        o.signal?.addEventListener("abort", onAbort, { once: true });
      });
      const call = (async () => {
        try {
          const r = await generate({ prompt: toPrompt(context), ...(model.id ? { model: { providerID: model.provider, id: model.id } } : {}) });
          return message(model, { text: r?.text ?? "", input: r?.tokens?.input ?? 0, output: r?.tokens?.output ?? 0 });
        } catch (err) {
          return message(model, { stopReason: "error", errorMessage: err instanceof Error ? err.message : String(err) });
        }
      })();
      try {
        return await Promise.race([call, stop]);
      } finally {
        if (timer) clearTimeout(timer);
        if (onAbort) o.signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}
