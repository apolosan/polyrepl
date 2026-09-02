// S0/M1 — Gateway/Facade sobre ctx.modelRegistry ("Rota R", fachada pública do host).
// Zero import de @earendil-works/pi-ai FORA deste módulo (plano §4).
// Types-only import (some no build); único ponto do projeto que toca pi-ai (plano §4).
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";

/** Subconjunto estrutural de ModelRegistry usado pelo backend (facilita fakes em teste). */
export interface HostRegistryLike {
  complete(
    model: Model<string>,
    context: Context,
    options?: unknown,
  ): Promise<AssistantMessage>;
}

export interface CompleteOptions {
  /** System prompt opcional da sub-chamada. */
  system?: string;
  /** Cancelamento cooperativo propagado ao host. */
  signal?: AbortSignal;
  /**
   * RF-IO-09: optional UI locale override for this call. When set, the RLM
   * choke-point prepends the locale directive (in this locale) to the prompt
   * sent to the backend AND drives the locale-mismatch check on the response.
   * When unset, the RLM falls back to recallLocale() (one-time per-process
   * cache lookup; subsequent calls are zero-I/O).
   */
  locale?: "en-us" | "pt-br";
}

/** Interface única de backend LLM injetável (FakeBackend em teste, RNF-14). */
export interface LLMBackend {
  complete(prompt: string, opts?: CompleteOptions): Promise<string>;
}

/** Erro tipado: resposta sem nenhum bloco de texto (RF-13/S0). */
export class EmptyResponseError extends Error {
  readonly code = "EMPTY_RESPONSE";
  constructor() {
    super("EMPTY_RESPONSE: assistant message sem blocos de texto");
    this.name = "EmptyResponseError";
  }
}

/** Extrai texto útil de um AssistantMessage: concatena blocos text, ignora thinking/toolCall. */
export function extractAssistantText(msg: AssistantMessage): string {
  let out = "";
  for (const block of msg.content ?? []) {
    if (
      block &&
      typeof block === "object" &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      out += (block as { text: string }).text;
    }
  }
  if (out.length === 0) throw new EmptyResponseError();
  return out;
}

/**
 * Backend primário (Rota R): delega ao modelRegistry do host, que resolve
 * credenciais/OAuth/retry. Falhas do provider propagam como erro tipado — a
 * sessão REPL continua viva (RNF-16).
 */
export function createHostRegistryBackend(
  registry: HostRegistryLike,
  model: Model<string>,
): LLMBackend {
  return {
    async complete(prompt: string, opts?: CompleteOptions): Promise<string> {
      const context: Context = {
        ...(opts?.system !== undefined ? { systemPrompt: opts.system } : {}),
        messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
      };
      const options = opts?.signal ? { signal: opts.signal } : undefined;
      // Erros do registry NÃO são engolidos: propagam para caller/budget/journal.
      return extractAssistantText(await registry.complete(model, context, options));
    },
  };
}

/**
 * Backend fake para testes (RNF-14: zero rede na suite). Respostas por script:
 * função ou lista consumida em ordem (última repete).
 */
export function createFakeBackend(
  script: string[] | ((prompt: string, call: number) => string),
): LLMBackend & { calls: Array<{ prompt: string }> } {
  const calls: Array<{ prompt: string }> = [];
  const list = Array.isArray(script) ? script : null;
  const fn =
    typeof script === "function"
      ? script
      : (_p: string, i: number) => list![Math.min(i, list!.length - 1)]!;
  return {
    calls,
    async complete(prompt: string): Promise<string> {
      calls.push({ prompt });
      return fn(prompt, calls.length - 1);
    },
  };
}
