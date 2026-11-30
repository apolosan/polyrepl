// Claude Code sub-LLM provider (ADR 0026). Implements the same `HostRegistryLike.complete()`
// contract pi's model registry offers, so the RLM narratives run unchanged under both hosts.
// Chain: ANTHROPIC_API_KEY -> direct Messages API; otherwise `claude -p` with the user's own
// login. Claude Code's MCP client does not support sampling (measured: -32601).
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import type { HostRegistryLike } from "../rlm/backend.js";

export type Env = Readonly<Record<string, string | undefined>>;

const DEFAULT_MODEL = "claude-haiku-5-5";
const DEFAULT_MAX_TOKENS = 4096;
/** Child isolation: no hooks, no MCP servers, no tools, no saved session, no settings files. */
const CHILD_SETTINGS = JSON.stringify({ disableAllHooks: true });

interface CallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxTokens?: number;
}

/** The model descriptor handed to the RLM backend (same shape pi's registry uses). */
export function claudeCodeModel(env: Env): Model<string> {
  const id = env.POLYREPL_SUBLLM_MODEL?.trim() || DEFAULT_MODEL;
  return { id, name: id, provider: "anthropic", api: "anthropic-messages", reasoning: false } as unknown as Model<string>;
}

/** Flatten a pi-ai context into plain text turns (narratives are single-shot, tool-less). */
function toTurns(context: Context): Array<{ role: "user" | "assistant"; content: string }> {
  return context.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => {
      const c = (m as { content: unknown }).content;
      const text = typeof c === "string"
        ? c
        : Array.isArray(c) ? c.map((p: { type?: string; text?: string }) => (p.type === "text" ? p.text ?? "" : "")).join("") : "";
      return { role: m.role as "user" | "assistant", content: text };
    });
}

function message(model: Model<string>, fields: Partial<AssistantMessage> & { text?: string }): AssistantMessage {
  const { text, ...rest } = fields;
  return {
    role: "assistant",
    content: text !== undefined ? [{ type: "text", text }] : [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "stop",
    timestamp: Date.now(),
    ...rest,
  } as AssistantMessage;
}

function usage(input: number, output: number): AssistantMessage["usage"] {
  return { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
}

/** One deadline signal from the caller's signal + optional timeout. */
function deadline(opts: CallOptions): { signal: AbortSignal; timedOut: () => boolean; done: () => void } {
  const ac = new AbortController();
  let timedOut = false;
  const onAbort = () => ac.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  if (opts.signal?.aborted) ac.abort();
  const timer = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0
    ? setTimeout(() => { timedOut = true; ac.abort(); }, opts.timeoutMs)
    : undefined;
  return {
    signal: ac.signal,
    timedOut: () => timedOut,
    done: () => { if (timer) clearTimeout(timer); opts.signal?.removeEventListener("abort", onAbort); },
  };
}

async function viaApi(env: Env, model: Model<string>, context: Context, opts: CallOptions): Promise<AssistantMessage> {
  const d = deadline(opts);
  try {
    const base = env.POLYREPL_ANTHROPIC_BASE_URL?.replace(/\/$/, "") || "https://api.anthropic.com";
    const res = await fetch(`${base}/v1/messages`, {
      method: "POST",
      signal: d.signal,
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: model.id,
        max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
        ...(context.systemPrompt ? { system: context.systemPrompt } : {}),
        messages: toTurns(context),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      content?: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
      stop_reason?: string;
      error?: { message?: string };
    };
    if (!res.ok) return message(model, { stopReason: "error", errorMessage: `HTTP ${res.status}: ${body.error?.message ?? "request failed"}` });
    const text = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    return message(model, {
      text,
      stopReason: body.stop_reason === "max_tokens" ? "length" : "stop",
      usage: usage(body.usage?.input_tokens ?? 0, body.usage?.output_tokens ?? 0),
    });
  } catch (err) {
    if (d.timedOut()) return message(model, { stopReason: "error", errorMessage: `timeout after ${opts.timeoutMs} ms` });
    if (d.signal.aborted) return message(model, { stopReason: "aborted", errorMessage: "aborted" });
    return message(model, { stopReason: "error", errorMessage: err instanceof Error ? err.message : String(err) });
  } finally {
    d.done();
  }
}

function viaCli(claudeBin: string, env: Env, model: Model<string>, context: Context, opts: CallOptions): Promise<AssistantMessage> {
  const turns = toTurns(context);
  const prompt = turns.length === 1 ? turns[0]!.content : turns.map((t) => `${t.role.toUpperCase()}: ${t.content}`).join("\n\n");
  const args = [
    "-p", "--model", model.id, "--output-format", "json", "--no-session-persistence",
    "--strict-mcp-config", "--disable-slash-commands", "--tools", "", "--setting-sources", "",
    "--settings", CHILD_SETTINGS,
    ...(context.systemPrompt ? ["--system-prompt", context.systemPrompt] : []),
  ];
  const d = deadline(opts);
  return new Promise((resolve) => {
    const finish = (m: AssistantMessage) => { d.done(); resolve(m); };
    const child = spawn(claudeBin, args, {
      env: { ...process.env, ...env, POLYREPL_SUBLLM: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const kill = () => child.kill("SIGKILL");
    d.signal.addEventListener("abort", kill, { once: true });
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.stdin.on("error", () => undefined);
    child.on("error", (e) => finish(message(model, { stopReason: "error", errorMessage: e.message })));
    child.on("close", (code) => {
      d.signal.removeEventListener("abort", kill);
      if (d.timedOut()) return finish(message(model, { stopReason: "error", errorMessage: `timeout after ${opts.timeoutMs} ms` }));
      if (d.signal.aborted) return finish(message(model, { stopReason: "aborted", errorMessage: "aborted" }));
      if (code !== 0) return finish(message(model, { stopReason: "error", errorMessage: `claude exited ${code}: ${err.trim().slice(0, 500)}` }));
      let parsed: { result?: string; is_error?: boolean; usage?: { input_tokens?: number; output_tokens?: number } };
      try {
        parsed = JSON.parse(out);
      } catch {
        return finish(message(model, { stopReason: "error", errorMessage: `cannot parse claude output: ${out.slice(0, 200)}` }));
      }
      if (parsed.is_error) return finish(message(model, { stopReason: "error", errorMessage: String(parsed.result ?? "claude reported an error") }));
      finish(message(model, { text: parsed.result ?? "", usage: usage(parsed.usage?.input_tokens ?? 0, parsed.usage?.output_tokens ?? 0) }));
    });
    child.stdin.end(prompt);
  });
}

/**
 * The sub-LLM registry for the Claude Code host, or null inside a sub-LLM child
 * (POLYREPL_SUBLLM=1) so a narrative can never recurse into another narrative.
 */
export function createClaudeCodeRegistry(opts: { env?: Env; claudeBin?: string } = {}): HostRegistryLike | null {
  const env = opts.env ?? process.env;
  if (env.POLYREPL_SUBLLM === "1") return null;
  const claudeBin = opts.claudeBin ?? env.POLYREPL_CLAUDE_BIN ?? "claude";
  return {
    complete(model, context, options) {
      const o = (options ?? {}) as CallOptions;
      const forceCli = (env.POLYREPL_SUBLLM_PROVIDER ?? "").trim().toLowerCase() === "claude-cli";
      return env.ANTHROPIC_API_KEY && !forceCli ? viaApi(env, model, context, o) : viaCli(claudeBin, env, model, context, o);
    },
  };
}

// ---------------------------------------------------------------------------
// RF-CC-PISUB: pi's OWN model registry, when pi is installed and configured, so the
// narratives use exactly the model (and credentials) the pi host would use.

export interface ResolvedSubLlm {
  registry: HostRegistryLike;
  model: Model<string>;
  source: "pi";
}

/** Where pi's runtime may live: explicit override, normal resolution, pi's managed install. */
export function piModuleCandidates(env: Env, home: string): string[] {
  const out: string[] = [];
  if (env.POLYREPL_PI_MODULE) out.push(env.POLYREPL_PI_MODULE);
  out.push("@earendil-works/pi-coding-agent");
  const agentDir = env.PI_CODING_AGENT_DIR || path.join(home, ".pi", "agent");
  try {
    const version = fs.readFileSync(path.join(agentDir, "install", "current-version"), "utf8").trim();
    if (version) out.push(path.join(agentDir, "install", "releases", version, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js"));
  } catch {
    /* no managed install */
  }
  return out;
}

type PiModule = {
  ModelRuntime: { create(): Promise<unknown> };
  ModelRegistry: new (runtime: unknown) => HostRegistryLike & { find(p: string, m: string): unknown; hasConfiguredAuth(m: unknown): boolean };
  SettingsManager: { create(cwd: string): { getDefaultProvider(): string | undefined; getDefaultModel(): string | undefined } };
};

const defaultImport = (spec: string): Promise<unknown> =>
  import(spec.startsWith("/") ? pathToFileURL(spec).href : spec);

/** pi's registry + default model, or null (pi absent, unconfigured, or opted out). */
export async function resolvePiSubLlm(opts: {
  env?: Env;
  cwd: string;
  home?: string;
  importModule?: (spec: string) => Promise<unknown>;
}): Promise<ResolvedSubLlm | null> {
  const env = opts.env ?? process.env;
  if (env.POLYREPL_SUBLLM === "1") return null;
  const mode = (env.POLYREPL_SUBLLM_PROVIDER ?? "auto").trim().toLowerCase();
  if (mode !== "auto" && mode !== "pi") return null;
  const load = opts.importModule ?? defaultImport;
  for (const spec of piModuleCandidates(env, opts.home ?? env.HOME ?? os.homedir())) {
    let pi: PiModule;
    try {
      pi = (await load(spec)) as PiModule;
      if (!pi?.ModelRuntime || !pi.ModelRegistry || !pi.SettingsManager) continue;
    } catch {
      continue;
    }
    try {
      const registry = new pi.ModelRegistry(await pi.ModelRuntime.create());
      const settings = pi.SettingsManager.create(opts.cwd);
      const provider = settings.getDefaultProvider();
      const modelId = settings.getDefaultModel();
      if (!provider || !modelId) return null;
      const model = registry.find(provider, modelId);
      if (!model || !registry.hasConfiguredAuth(model)) return null;
      return { registry, model: model as Model<string>, source: "pi" };
    } catch {
      return null;
    }
  }
  return null;
}
