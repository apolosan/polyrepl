// RF-94: pure helper that decides whether the active session gets a sub-LLM
// (RLM) wired in, and constructs it when the gate is open. Extracted from the
// tool layer so the wiring decision + construction is unit-testable without
// spawning a real subprocess or stubbing the whole execute() flow.
//
// Gating rule (mirrors the legacy luarepl tool):
//   process.env.LUAREPL_RLM !== "0"     (default on; LUAREPL_RLM=0 disables)
//   AND ctx.modelRegistry is present
//   AND ctx.model is present
//
// When the gate is closed, returns null — the caller MUST degrade gracefully
// (notice-only fallback in generateContext/generateReflection).

import { createHostRegistryBackend } from "../rlm/backend.js";
import { createRlm, type Rlm } from "../rlm/llm-query.js";
import { appendEvent } from "./journal.js";
import { buildSubLlmToolHooks } from "../mcp/runtime.js";

/** Minimal ctx shape the helper reads. Loosely typed to keep the seam stable. */
export interface RlmCtx {
  cwd?: string;
  modelRegistry?: unknown;
  model?: unknown;
  /**
   * RF-221: host session identity. Needed because provider session-affinity
   * headers (opencode family) are attached on the main-agent path only, never on
   * a direct modelRegistry.complete() call from an extension.
   */
  sessionManager?: { getSessionId?: () => unknown } | undefined;
}

/**
 * RF-221: reads the host session id without ever letting it break the sub-LLM.
 * A disposed/absent session manager, a throwing accessor, or a non-string value
 * all degrade to `undefined` (no header) rather than failing the turn.
 */
function readSessionId(ctx: RlmCtx): string | undefined {
  try {
    const id = ctx.sessionManager?.getSessionId?.();
    return typeof id === "string" && id.trim().length > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Process env contract — tests inject a fake getter to pin values without mutating process.env. */
export interface BuildSessionRlmEnv {
  LUAREPL_RLM?: string | undefined;
}
export type EnvGetter = () => BuildSessionRlmEnv;

/**
 * Build an RLM (sub-LLM) for the current session, or null when the gate is closed.
 *
 * @param ctx          Tool ctx from the pi host (carries cwd, modelRegistry, model).
 * @param projectRoot  Absolute path used as journal destination for sub-LLM events.
 * @param envGetter    Defaults to reading process.env (tests inject a stub).
 */
export function buildSessionRlm(
  ctx: RlmCtx,
  projectRoot: string,
  envGetter: EnvGetter = () => process.env,
): Rlm | null {
  const env = envGetter();
  if (env.LUAREPL_RLM === "0") return null;
  if (!ctx.modelRegistry || !ctx.model) return null;
  const journalPath = `${projectRoot}/.agent/events.log`;
  return createRlm({
    backend: createHostRegistryBackend(
      ctx.modelRegistry as Parameters<typeof createHostRegistryBackend>[0],
      ctx.model as Parameters<typeof createHostRegistryBackend>[1],
      readSessionId(ctx),
      // RF-NMCP-008: every sub-LLM call gets the native MCP tool loop (or the
      // legacy no-tools shape when the layer is disabled).
      buildSubLlmToolHooks(projectRoot),
    ),
    budget: {},
    onEvent: (e) =>
      appendEvent(journalPath, {
        event: `sub_llm_${e.type.replace("sub_llm_", "")}`,
        ...e,
      }),
  });
}
