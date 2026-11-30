// Entry of the polyrepl extension.
//
// RF-99: ONE tool (`polyrepl`) replaces the previous separate `luarepl` and `pyrepl`
// tools. Routing is STATE-BASED (no content detection): the persisted hint written
// ONLY by `/polyrepl <lang> on|off` decides the backend (Lua interpreter or Jupyter
// Python kernel), with an explicit per-call `language` as a one-shot, never-persisted
// override (RF-184) and Python as the no-hint default (RF-140). The /polyrepl command
// remains the meta-switcher for the language mode + builtin toggles
// (RF-100..RF-122, RF-140, RF-184..RF-187).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as path from "node:path";
import {
  applyToolActivationGuard,
  deactivateBuiltins,
  polyreplToolCallGate,
  registerPolyreplCommand,
  setBuiltinGuard,
} from "./tools/builtin-toggle.js";
import { setToolRegistryApi } from "./repl/builtin-guard.js";
import { isPolyreplActive } from "./repl/tool-active-state.js";
import { applyProvisionedEnv, autoProvisionToolchains } from "./repl/toolchain-bootstrap.js";
import { installClmEarlyHooks, registerClmCollector, registerClmSurface } from "./clm/wiring.js";
import { isClmEnabled } from "./clm/config.js";
import {
  flushClmEdits,
  getClmSnapshotForSession,
  setClmSnapshotForSession,
  clmSessionId,
} from "./clm/live-context-tool.js";
import { renderContextDocument } from "./clm/context-document.js";
import { findLatestLiveContextState, initialLiveContextState, LIVE_CONTEXT_STATE } from "./clm/state.js";
import { digestMessages } from "./clm/projection.js";
import { isLiveContextMessage } from "./clm/types.js";
import { rotateDebugLogSync, defaultDebugLogPath } from "./clm/debug.js";
import { writeMirrorForSession } from "./clm/mirror-store.js";
import {
  detectClmProvider,
  detectClmProviderWithRegistry,
  setSessionClmProvider,
} from "./clm/provider.js";
// RF-WASM-01: the WASM core is warmed ONCE per session (fire-and-forget).
// The ported pure functions dispatch into it synchronously from then on; until
// the warm-up lands they use the TypeScript implementation, which produces
// identical output (proven by the golden corpus).
import { loadCore } from "./wasm/core.js";
// RF-WASM-01 (Phase 4): the pi host runtime is loaded in the BACKGROUND so
// the real markdown theme is ready before the first render, without paying
// its ~940 ms import cost during the extension load.
import { loadPiHost } from "./tools/pi-host.js";
// RF-1113: the TOOL-mode flag is resolved from the session's project root.
import {
  polyreplTool,
  recallBuiltinUserPref,
  setHelpersSectionVisible as setPolyreplHelpersVisible,
} from "./tools/polyrepl.js";
import { ensureDefaultRepl } from "./tools/repl-toggle.js";
// RF-WASM-01 (Phase 4): the MCP runtime pulls 12 modules into the extension's
// STATIC graph, but it is only needed from three ASYNC lifecycle hooks. It is
// therefore loaded with a dynamic import at the point of use, which keeps the
// extension entry's static module graph small (the pi loader pays a per-module
// cost for every file it resolves).



// ============================================================================
// RF-189: L3 lockout-prevention guard. The implementation now lives in
// `./tools/builtin-toggle.ts` — the module that already owns the builtin
// family writers and imports the extension writers. Keeping it there lets the
// /polyrepl command apply the guard in the SAME frame as the toggle without a
// circular dependency on this entry point. Re-exported here for backwards
// compatibility with existing importers (and the unit tests).
// ============================================================================

/**
 * Minimal API surface that the L3 guard needs: read/write the active tools list
 * and discover what tools exist. Compatible with the full `ExtensionAPI` (pi
 * host) AND with the narrower `BuiltinToggleApi` used in unit tests.
 *
 * Retained for backwards compatibility; the guard implementation takes the
 * structural `BuiltinToggleApi` from `./tools/builtin-toggle.ts`.
 */
export interface ToolToggleApi {
  getActiveTools(): string[];
  getAllTools(): Array<{ name: string; sourceInfo?: { source?: string } }>;
  setActiveTools(names: string[]): void;
}

export { applyToolActivationGuard } from "./tools/builtin-toggle.js";

/**
 * RF-12 baseline: builtins are OFF by default at every session/turn boundary.
 * An explicit `/polyrepl builtin on` (pref === true) is the ONLY thing that
 * suspends the baseline — this is what keeps the user's opt-in from being
 * undone while preserving the shipped default for a clean install.
 */
function applyRf12Baseline(api: ToolToggleApi, projectRoot?: string): void {
  const root = projectRoot ?? process.cwd();
  if (recallBuiltinUserPref(root) !== true) {
    deactivateBuiltins(api as unknown as Parameters<typeof deactivateBuiltins>[0]);
  }
}

export default function polyreplExtension(pi: ExtensionAPI): void {
  // RF-99: the single registered tool — see ./tools/polyrepl.ts.
  pi.registerTool(polyreplTool);
  // RF-ASYNC-08: finished async jobs may wake the agent (best effort; the ledger is the truth).
  // Lazy (RF-WASM-01): the job lane stays out of the extension's static graph.
  void import("./repl/async-mode.js").then((m) => m.setJobPushHost(m.piJobPushHost(pi as never)));



  // RF-12: per-turn guard + initial state on the session.
  // RF-TOGGLE-IMMEDIATE: the hooks enforce the RF-12 baseline (builtins off
  // unless the user explicitly opted in) and then honour explicit preferences
  // for the builtin/extension families via `applyToolActivationGuard`.
  setBuiltinGuard((root) => {
    applyRf12Baseline(pi, root);
    applyToolActivationGuard(pi, root);
  });
  // pi 1.5.0 has no ctx.getAllTools, so the registry comes from the extension API).
  // Injected ONCE at load; the only module-level bridge. Dispatch reads it via
  // getToolRegistryApi() and activates in memory only — never persisted.
  setToolRegistryApi({
    getAllTools: () =>
      pi.getAllTools() as unknown as Array<{ name: string; sourceInfo?: { source?: string } }>,
    getActiveTools: () => pi.getActiveTools(),
    setActiveTools: (names) => pi.setActiveTools(names),
  });
  pi.on("session_start", async (_event, _ctx) => {
    // RF-1113: the TOOL-mode flag is read from the SESSION's project root (the tool
    // description getter has no ctx), so the session root must be remembered here.
    // Resolve the real host session ID before any tools or panels query CLM state.
    clmSessionId(_ctx as { sessionManager?: { getSessionId?: () => unknown } | null } | undefined);
    // RF-BIN-AUTO: apply any previously provisioned Julia/SBCL paths to the
    // environment immediately, then provision in the BACKGROUND (opt-out via
    // POLYREPL_AUTOINSTALL_BINARIES=0). Fire-and-forget: it never delays the
    // session and never throws into it.
    applyProvisionedEnv();
    // RF-WASM-01: warm the WASM core in the background. Never awaited, never
    // fatal: a missing or broken binary leaves the TypeScript path in charge.
    void loadCore().catch(() => {
      /* the WASM core is optional — the TypeScript path stays authoritative */
    });
    // RF-WASM-01 (Phase 4): warm the pi host runtime in the background too.
    void loadPiHost().catch(() => {
      /* the plain-text theme is the fallback; never fatal */
    });
    try {
      autoProvisionToolchains({
        onNotice: (message) =>
          (_ctx as { ui?: { notify?: (m: string, level?: string) => void } } | undefined)?.ui?.notify?.(message, "info"),
      });
    } catch {
      /* toolchain bootstrap must never break a session */
    }
    // RF-TOGGLE-IMMEDIATE + RF-12: the session boundary ALWAYS enforces the
    // shipped default (builtins off) — a persisted `/polyrepl builtin on` is
    // honoured for the rest of the session by before_agent_start/builtinGuard,
    // but a restart starts from the product default. Extension preferences and
    // the L3 lockout guard still apply.
    const sessionRoot = (_ctx as { cwd?: string } | undefined)?.cwd ?? process.cwd();
    // RF-GOAL-TTL-07: stale per-agent goals are pruned at session open only.
    void import("./repl/goal-store.js")
      .then(({ pruneExpiredGoals }) => pruneExpiredGoals(sessionRoot))
      .catch(() => undefined);
    applyToolActivationGuard(pi, sessionRoot, { ignoreBuiltinOptIn: true });
    // Fresh install boots into DEFAULT_REPL (lua, user decision 2026-11-20).
    ensureDefaultRepl(pi);
    // RF-67: fresh session (startup/new/resume/fork/reload) re-arms the hint
    setPolyreplHelpersVisible(true);
    // RF-NMCP-010: re-arm the one-shot [MCP] section for the new session.
    await rearmMcpSectionAsync();
  // RF-W6: rehydrate the in-memory CLM snapshot from the latest persisted
    // 'live-context-state' session entry. Fail-soft: any error leaves the
    // session with an empty buffer/snapshot, ready for a fresh first turn.
    // RF-CLMP-D1: dynamic + transparent CLM ownership. At session_start the LIVE
    // tool registry is available: whoever already registered a CLM tool owns the
    // domain (capability-based, identity-agnostic). polyrepl registers its CLM
    // surface ONLY when it owns it — the pi loader therefore never sees a
    // tool-name collision and the user takes no action.
    const registeredToolNames = (
      (pi as { getAllTools?: () => Array<{ name: string }> }).getAllTools?.() ?? []
    ).map((t) => t.name);
    const clmResolution = detectClmProviderWithRegistry(registeredToolNames, sessionRoot);
    setSessionClmProvider(clmResolution);
    if (isClmEnabled() && !clmSurfaceMounted.has(pi)) {
      registerClmCollector(pi as unknown as Parameters<typeof registerClmCollector>[0]);
      registerClmSurface(pi as unknown as Parameters<typeof registerClmSurface>[0]);
      registerClmRuntimeHooks(pi);
      clmSurfaceMounted.add(pi);
    }
    if (clmResolution.polyreplClmActive) {
      try {
        // RF-W6-CTX: pi exposes the session manager on the hook CONTEXT; `pi.sessionManager` is a legacy fallback.
        type BranchSource = { sessionManager?: { getBranch?: () => Array<{ customType?: string; data?: unknown }> } | null };
        const sm = (_ctx as BranchSource | undefined)?.sessionManager ?? (pi as BranchSource).sessionManager;
        const entries = sm?.getBranch?.() ?? [];
        const latest = findLatestLiveContextState(entries as Parameters<typeof findLatestLiveContextState>[0]);
        if (latest && Array.isArray(latest.messages) && latest.messages.length > 0) {
          const snap = renderContextDocument(
            latest.messages.filter(isLiveContextMessage) as never,
            { revision: latest.revision ?? 0, documentSeed: latest.sourceDigest ?? "rehydrate" },
          );
          setClmSnapshotForSession(clmSessionId(), snap);
        }
      } catch (e) {
        console.warn("polyrepl: failed to rehydrate CLM snapshot on session_start", e);

      }
    }
  });

  pi.on("session_shutdown", async () => {
    // RF-NMCP-004/010: stop every native MCP connection when the session ends.
    const { shutdownMcpManagers } = await import("./mcp/runtime.js");
    await shutdownMcpManagers();
  });

  // RF-W3: every 'context' event from pi triggers a render of the messages into
  // a ContextDocumentSnapshot and persists it to the live mirror (best-effort).
  // The handler returns the rendered snapshot's digest as a no-op to the event
  // bus; it does NOT modify the messages array (pi would otherwise restore it).

  // Idempotent reinforcement: defaults can re-activate built-ins AFTER session_start;
  // before EVERY agent turn we guarantee the product state. RF-TOGGLE-IMMEDIATE:
  // a single call to applyToolActivationGuard replaces the prior
  // `deactivateBuiltins(pi)` + `applyToolActivationGuard(pi)` pair so we don't
  // double-fire and so the guard honors the user's explicit preferences.
  pi.on("before_agent_start", async (event, ctx) => {
    const turnRoot = (ctx as { cwd?: string } | undefined)?.cwd ?? process.cwd();
    applyRf12Baseline(pi, turnRoot);
    // TOOLSURF-F01 follow-through: surface the lockout-prevention notice so
    // the user sees why polyrepl is back in the active set. Best-effort: a
    // missing ui.notify never breaks the turn.
    const lockoutNotice = applyToolActivationGuard(pi, turnRoot);
    if (typeof lockoutNotice === "string" && lockoutNotice.length > 0) {
      (ctx as { ui?: { notify?: (m: string, l?: string) => void } } | undefined)?.ui?.notify?.(lockoutNotice, "warning");
    }
    const goalEvent = event as { messageType?: string; prompt?: string; sessionId?: unknown };
    // RF-GOAL-OFF-01: with `/polyrepl off` the entire GOAL path is inert; the
    // lockout guard may re-add the tool but never changes user intent.
    if (typeof goalEvent.prompt === "string" && isPolyreplActive(turnRoot)) {
      // Awaited so the goal is persisted before the turn's first polyrepl call; failures never break the turn.
      try {
        const [{ applyGoalBeforeAgentStart }, { appendGoalEvent, clearGoal, recallGoal, rememberGoal, resolveAgentKey }, { buildSessionRlm }, { goalResultBlock }, { t }] = await Promise.all([
          import("./repl/goal-hook.js"),
          import("./repl/goal-store.js"),
          import("./repl/rlm-wiring.js"),
          import("./repl/goal-state.js"),
          import("./i18n/index.js"),
        ]);
        const goalAgentKey = resolveAgentKey({
          sessionId: goalEvent.sessionId ?? (ctx as { sessionManager?: { getSessionId?: () => unknown } | null } | undefined)?.sessionManager?.getSessionId?.(),
          terminalId: process.env.HC_TERMINAL_ID,
          pid: process.pid,
        });
        await applyGoalBeforeAgentStart(goalEvent, {
          projectRoot: turnRoot,
          agentKey: goalAgentKey,
          recall: () => recallGoal(turnRoot, goalAgentKey),
          remember: (g) => {
            rememberGoal(g, turnRoot, goalAgentKey);
            // The user sees the inferred goal too, under the localized [GOAL]/[OBJETIVO] label.
            (ctx as { ui?: { notify?: (m: string, l?: string) => void } } | undefined)?.ui?.notify?.(goalResultBlock(g, t("env.section.GOAL")), "info");
          },
          clear: () => clearGoal(turnRoot, goalAgentKey),
          append: (ev, text, meta) => appendGoalEvent(turnRoot, ev as never, text, { ...meta, agentKey: goalAgentKey }),
          buildQuery: () => {
            const rlm = buildSessionRlm(ctx as never, turnRoot);
            return rlm ? (p, o) => rlm.llmQuery(p, o as never) : undefined;
          },
          turnId: () => "start-" + Date.now(),
        });
      } catch (err) {
        (ctx as { ui?: { notify?: (m: string, l?: string) => void } } | undefined)?.ui?.notify?.("polyrepl goal inference failed: " + (err instanceof Error ? err.message : String(err)), "warning");
      }
    }
  });

  // RF-TOGGLE-IMMEDIATE (immediate enforcement): `/polyrepl off` removes the
  // tool from the active set on the next request, but a model that already saw
  // the tool (mid-turn switch, stale transcript) could still try to call it.
  // Block the call itself while the persisted flag says OFF, and never block
  // when it says ON. This makes the switch effective in the SAME turn.
  pi.on("tool_call", async (event, ctx) => {
    const toolName = (event as { toolName?: string } | undefined)?.toolName;
    const callRoot = (ctx as { cwd?: string } | undefined)?.cwd ?? process.cwd();
    return polyreplToolCallGate(toolName, callRoot);
  });

  // RF-67: /compact and auto-compaction reset the model context — re-arm the
  // one-shot [HELPERS] section so the catalog is offered again.
  pi.on("session_compact", async () => {
    setPolyreplHelpersVisible(true);
    await rearmMcpSectionAsync();
  });

  // RF-100..RF-122: /polyrepl builtin|extension|lua|python activate|on|deactivate|off
  registerPolyreplCommand(pi);

  // RF-W1..W9: delegate the rest of the CLM wiring to registerClmSurface (see installClmEarlyHooks for the early hook), which
  // owns the three CLM tools (live_context, live_context_annotate, live_context_recall),
  // the /polyrepl clm command, and the lifecycle hooks (turn_end, session_*,
  // session_before_compact, before_agent_start, tool_call). The inline handlers above
  // cover the live-mirror slice (rehydrate on session_start, render on context, persist
  // on turn_end); the wiring adds the governance, steering, and recovery layer on top. Pi
  // supports layered extensions, so the duplicate pi.on(event, ...) calls are intentional.
  // live_context is registered exactly once because the wiring owns it; the inline
  // pi.registerTool(liveContextTool) that used to live here was removed to avoid
  // double-registration.
  //
  // pi 1.1.0+ tightens `ExtensionAPI.registerTool` to require `ToolDefinition`
  // (with a 5-arg execute + required `details`). The CLM wiring contract
  // (`MinimalExtensionAPI`) accepts the looser `{name, execute}` shape that
  // the integration mocks rely on, so the call site uses an explicit cast
  // to bypass the contravariant-parameter check on the host method.
  // RF-CLMP-D1: decide as early as the host registry allows. During pi's own
  // load the registry is not readable, so only the conflict-free early hook is
  // installed and the CLM surface waits for session_start. In any host that
  // exposes the registry at load (or a CLI extension already registered its
  // tools), the decision is taken immediately.
  installClmEarlyHooks(pi as unknown as Parameters<typeof installClmEarlyHooks>[0]);
  const loadRegistry = readRegisteredToolNames(pi);
  if (loadRegistry.length > 0) {
    const loadResolution = detectClmProviderWithRegistry(loadRegistry);
    setSessionClmProvider(loadResolution);
    if (isClmEnabled()) {
      registerClmCollector(pi as unknown as Parameters<typeof registerClmCollector>[0]);
      registerClmSurface(pi as unknown as Parameters<typeof registerClmSurface>[0]);
      registerClmRuntimeHooks(pi);
      clmSurfaceMounted.add(pi);
    }
  }

}

/** Hosts whose CLM surface (tools + command + hooks) is registered — per host, so a second host in the same process (Claude Code shim, tests) gets its own. */
const clmSurfaceMounted = new WeakSet<object>();

/**
 * RF-WASM-01 (Phase 4): re-arm the one-shot [MCP] section.
 *
 * The MCP runtime is loaded on demand: it contributes 12 modules to the
 * extension's static graph and is only needed from lifecycle hooks.
 */
async function rearmMcpSectionAsync(): Promise<void> {
  const { rearmMcpSection } = await import("./mcp/runtime.js");
  rearmMcpSection();
}

/** The tool names the host currently exposes; empty when the registry is unavailable. */
function readRegisteredToolNames(pi: ExtensionAPI): string[] {
  try {
    return (pi as { getAllTools?: () => Array<{ name: string }> }).getAllTools?.().map((t) => t.name) ?? [];
  } catch {
    return [];
  }
}

/**
 * RF-CLMP-D1: the CLM runtime hooks (context render/mirror + turn_end flush).
 * Installed at session_start only when polyrepl owns the CLM domain — so no
 * duplicate interception is ever possible.
 */
function registerClmRuntimeHooks(pi: ExtensionAPI): void {
  {
    pi.on("context", async (event: unknown, ctx?: { cwd?: string; sessionManager?: { getSessionId?: () => unknown } | null }) => {
      try {
        const e = (event ?? {}) as { messages?: unknown };
        const messages = Array.isArray(e.messages) ? (e.messages as Array<{ role: string; content?: unknown; timestamp?: number }>) : [];
        if (messages.length === 0) return;
        const sid = clmSessionId(ctx);
        const prev = getClmSnapshotForSession(sid);
        const revision = (prev?.revision ?? 0) + 1;
        const snap = renderContextDocument(
          messages.filter(isLiveContextMessage) as never,
          { revision, documentSeed: digestMessages(messages as never).slice(0, 12) },
        );
        setClmSnapshotForSession(sid, snap);
        // Persist to the real session-scoped mirror. Tests may inject a sink;
        // production always writes atomically under .agent/clm/<session>/.
        const testSink = (globalThis as { __clmMirrorWrite__?: (t: string) => Promise<void> }).__clmMirrorWrite__;
        const projectRoot = ctx?.cwd ?? process.cwd();
        const baseDir = process.env.POLYREPL_CLM_BASE_DIR ?? path.join(projectRoot, ".agent", "clm");
        if (testSink) await testSink(snap.text);
        else await writeMirrorForSession({ sessionId: sid, baseDir, text: snap.text });
      } catch (err) {
        console.warn("polyrepl: context hook failed", err);
      }
    });

    // RF-W4 + RF-W7: turn_end drains the per-session ClmEditBuffer via
    // applyContextDocument AND appends a 'live-context-state' entry to the
    // session so the state survives a reload.
    pi.on("turn_end", async (event: unknown, ctx?: { cwd?: string; sessionManager?: { getSessionId?: () => unknown } | null }) => {
      try {
        const eventSessionId = (event as { sessionId?: unknown } | null)?.sessionId;
        const sid = clmSessionId(ctx, eventSessionId);
        const projectRoot = ctx?.cwd ?? process.cwd();
        const baseDir = process.env.POLYREPL_CLM_BASE_DIR ?? path.join(projectRoot, ".agent", "clm");
        const flushed = await flushClmEdits(sid, {
          write: (text) => writeMirrorForSession({ sessionId: sid, baseDir, text }),
        });
        if (flushed?.reason) console.warn("polyrepl: CLM edit batch was not committed", flushed.reason);
        const snap = flushed?.snapshot ?? getClmSnapshotForSession(sid);
        const state = {
          ...initialLiveContextState(),
          // RF-CLMP-01: the persisted flag is NOT an independent source of truth —
          // when pi-clm owns the domain the whole subsystem stays off.
          enabled: detectClmProvider().polyreplClmActive,
          revision: snap?.revision ?? 0,
          sourceDigest: snap ? digestMessages(snap.messages as never) : undefined,
          messages: snap?.messages,
        };
        // Debug-mode log rotation (P-08): best-effort, no-op on errors.
        if (process.env.POLYREPL_DEBUG_LOG === "1") {
          try { rotateDebugLogSync(defaultDebugLogPath(projectRoot)); } catch { /* ignore */ }
        }
        // Emit the persistence entry.
        if (typeof (pi as { appendEntry?: (t: string, d: unknown) => void }).appendEntry === "function") {
          (pi as { appendEntry: (t: string, d: unknown) => void }).appendEntry(LIVE_CONTEXT_STATE, state);
        }
      } catch (err) {
        console.warn("polyrepl: turn_end hook failed", err);
      }
    });
  }
}
