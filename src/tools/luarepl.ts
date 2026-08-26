// Definição da tool `luarepl` — Facade/Gateway único de ação do agente.
import { Type } from "typebox";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, truncateHead } from "@earendil-works/pi-coding-agent";
import { buildEnvelope } from "../repl/envelope.js";
import { appendEvent } from "../repl/journal.js";
import { LuaReplSession } from "../repl/session.js";
import { createHostRegistryBackend } from "../rlm/backend.js";
import { createRlm, type Rlm } from "../rlm/llm-query.js";
import { buildToolText, type TruncationShape } from "./format.js";

export const LUAREPL_VERSION = "0.1.0";

const sessions = new Map<string, LuaReplSession>();

/** RF-12: guard injetado pela factory — aplica deactivate a cada turno (invariante de uso). */
let builtinGuard: (() => void) | null = null;
export function setBuiltinGuard(fn: () => void): void {
  builtinGuard = fn;
}

/** Testes: limpa singletons (matando subprocessos vivos) entre tmpdirs. */
export function resetSessionsForTests(): void {
  for (const s of sessions.values()) s.kill();
  sessions.clear();
}

async function getSession(projectRoot: string): Promise<LuaReplSession> {
  let session = sessions.get(projectRoot);
  if (!session) {
    session = new LuaReplSession(projectRoot);
    await session.start();
    sessions.set(projectRoot, session);
  }
  return session;
}

export const luareplTool = {
  name: "luarepl",
  label: "Lua REPL",
  description:
    "Ambiente exclusivo de execução de ações: REPL Lua persistente (RLM). " +
    "Contexto-como-variável: dados vivem em variáveis Lua (raiz AGENT_STATE para estado entre turnos); " +
    "apenas o que o script imprime (print/io.write) ou retorna entra na janela de contexto. " +
    "I/O de arquivos via io.open/os.execute dentro do REPL. Limites: timeout configurável, output truncado em 50KB/2000 linhas.",
  promptSnippet: "Execute Lua code in a persistent REPL (exclusive action environment)",
  promptGuidelines: [
    "Use luarepl for EVERY action on the system (file read/write/edit/search/execution/build/tests/git) — it replaces granular tools.",
    "Use luarepl state rules: keep data in Lua variables (AGENT_STATE persists across turns); print only what you need to see.",
    "Use luarepl for inspection discipline: check metadata first (#t, type(t), sliced previews), never dump raw data.",
  ],
  parameters: Type.Object({
    code: Type.String({
      description: "Script Lua a executar no turno. Estado entre turnos: tabela global AGENT_STATE.",
    }),
    timeout_ms: Type.Optional(
      Type.Integer({ minimum: 100, maximum: 120_000, description: "Timeout de execução (default 60000)" }),
    ),
  }),
  async execute(
    toolCallId: string,
    params: { code: string; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string; modelRegistry?: unknown; model?: unknown },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }> {
    // RF-09: sinal já-abortado => falha imediata, sem spawn
    if (signal?.aborted) {
      throw new Error("[CANCELLED] luarepl turn aborted before start");
    }
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12: invariante — nenhum turno do agente roda com builtins ativos
    builtinGuard?.();
    const timeoutMs = params.timeout_ms ?? 60_000;
    const t0 = Date.now();

    const session = await getSession(projectRoot);
    // M1/RF-13: turno roteado pela ponte host-call quando RLM disponível
    let rlm: Rlm | null = null;
    if (process.env.LUAREPL_RLM !== "0" && ctx?.modelRegistry && ctx?.model) {
      const journalPath = `${projectRoot}/.agent/events.log`;
      rlm = createRlm({
        backend: createHostRegistryBackend(
          ctx.modelRegistry as Parameters<typeof createHostRegistryBackend>[0],
          ctx.model as Parameters<typeof createHostRegistryBackend>[1],
        ),
        budget: {},
        onEvent: (e) =>
          appendEvent(journalPath, { event: `sub_llm_${e.type.replace("sub_llm_", "")}`, ...e }),
      });
    }
    const result = rlm
      ? await session.execWithHostCalls(
          params.code,
          async (req) => {
            if (req.kind !== "llm_query" && req.kind !== "rlm_query") {
              throw new Error(`HOST_CALL desconhecida: ${req.kind}`);
            }
            return rlm.llmQuery(req.prompt, { signal });
          },
          { timeoutMs, signal },
        )
      : await session.execute(params.code, { timeoutMs, signal });
    const durationMs = Date.now() - t0;

    // Memento: dump SEMPRE ao fim do turno (Restrição 11 / P-3)
    let dump: Record<string, unknown>;
    try {
      const snap = await session.persistSnapshot({ timeoutMs: Math.min(timeoutMs, 5000) });
      session.agentVersion++;
      dump = { ok: true as const, ...snap };
    } catch (err) {
      dump = { ok: false as const, reason: err instanceof Error ? err.message : String(err) };
    }

    appendEvent(`${projectRoot}/.agent/events.log`, {
      event: "turn",
      status: result.ok ? "ok" : result.error.includes("timed out") ? "timeout" : "err",
      durationMs,
      scriptBytes: Buffer.byteLength(params.code),
      outputBytes: Buffer.byteLength(result.output),
    });

      // RF-06: TODAS as chaves persistem no envelope (Restrição 11/§10);
    // máscara anterior .slice(0,20) omite auditoria. Sem teto arbitrário.
    const stateKeys = dump.ok ? ((dump.keys as string[]) ?? []) : [];
    const envelope = buildEnvelope({
      env: { lua: session.luaVersion, rep: `${session.interpreterBin || "lua"} -i`, luarepl: LUAREPL_VERSION },
      stateKeys,
      agentVersion: session.agentVersion,
      input: params.code,
      output: buildToolText(result, null),
      dump: dump.ok
        ? { ok: true, path: dump.path as string, bytes: dump.bytes as number, keyCount: dump.keyCount as number }
        : { ok: false, reason: dump.reason as string },
    });

    if (!result.ok) {
      // RF-07: erro propagado como exceção => isError:true na LLM
      throw new Error(envelope);
    }

    // RF-04: truncamento 50KB/2000 linhas — o texto final é o CONTENT truncado,
    // não o envelope original (bug anterior: devolvia texto completo + anotação)
    const truncation = truncateHead(envelope, {
      maxLines: DEFAULT_MAX_LINES,
      maxBytes: DEFAULT_MAX_BYTES,
    }) as unknown as TruncationShape;
    let fullPath: string | undefined;
    if (truncation.truncated) {
      fullPath = `${projectRoot}/.agent/last-full-output.log`;
      const { writeFileSync } = await import("node:fs");
      writeFileSync(fullPath, envelope, "utf8");
    }
    const baseOutput = truncation.truncated ? String(truncation.content) : envelope;
    const text = buildToolText({ ok: true, output: baseOutput, returns: [] }, truncation, fullPath);

    return {
      content: [{ type: "text" as const, text }],
      details: {
        status: "ok",
        returns: result.returns,
        durationMs,
        stateKeys: dump.ok ? (dump.keys as string[]) : [],
        truncated: truncation.truncated,
        ...(fullPath ? { fullPath } : {}),
      },
    };
  },
};
