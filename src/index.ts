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
import { t } from "./i18n/index.js";
import {
  activateBuiltins,
  deactivateBuiltins,
  handleExtensionSubcommand,
  registerPolyreplCommand,
  setBuiltinGuard,
} from "./tools/builtin-toggle.js";
import { runLearningHook } from "./repl/session-hooks.js";
import { liveContextTool } from "./clm/live-context-tool.js";
import { installClmExtension } from "./clm/wiring.js";
import { isClmEnabled } from "./clm/config.js";
import {
  flushClmEdits,
  getClmSnapshotForSession,
  setClmSnapshotForSession,
  clmSessionId,
  getClmBufferSize,
  resetClmSessionForTests,
} from "./clm/live-context-tool.js";
import { renderContextDocument } from "./clm/context-document.js";
import { findLatestLiveContextState, initialLiveContextState, LIVE_CONTEXT_STATE } from "./clm/state.js";
import { digestMessages } from "./clm/projection.js";
import { isLiveContextMessage } from "./clm/types.js";
import { rotateDebugLogSync, defaultDebugLogPath } from "./clm/debug.js";
import { writeMirrorForSession } from "./clm/mirror-store.js";
import { recallClmActive } from "./clm/clm-flag.js";
import { recallLearningActive } from "./repl/learning-flag.js";
import {
  polyreplTool,
  recallToolActive,
  setHelpersSectionVisible as setPolyreplHelpersVisible,
} from "./tools/polyrepl.js";
import { ensureDefaultRepl } from "./tools/repl-toggle.js";


// ============================================================================
// RF-189: L3 lockout-prevention guard. When the polyrepl tool is OFF, this guard
// auto-activates builtins + extensions so the agent never lands in a zero-tools
// state. Called from `before_agent_start` after the regular `deactivateBuiltins`.
// ============================================================================

/**
 * Minimal API surface that the L3 guard needs: read/write the active tools list
 * and discover what tools exist. Compatible with the full `ExtensionAPI` (pi
 * host) AND with the narrower `BuiltinToggleApi` used in unit tests.
 */
export interface ToolToggleApi {
  getActiveTools(): string[];
  getAllTools(): Array<{ name: string; sourceInfo?: { source?: string } }>;
  setActiveTools(names: string[]): void;
}

export function applyToolActivationGuard(api: ToolToggleApi, projectRoot?: string): void {
  const toolActive = recallToolActive(projectRoot);
  if (toolActive) return; // polyrepl is ON — RF-12 invariant applies (builtins off)
  // polyrepl is OFF — auto-activate builtins + extensions so the agent keeps usable action surface.
  activateBuiltins(api as unknown as Parameters<typeof activateBuiltins>[0]);
  handleExtensionSubcommand(["extension", "activate"], api as unknown as Parameters<typeof handleExtensionSubcommand>[1]);
}

export default function polyreplExtension(pi: ExtensionAPI): void {
  // RF-99: the single registered tool — see ./tools/polyrepl.ts.
  pi.registerTool(polyreplTool);



  // RF-12: per-turn guard + initial state on the session
  setBuiltinGuard(() => deactivateBuiltins(pi));
  pi.on("session_start", async (_event, _ctx) => {
    // Resolve the real host session ID before any tools or panels query CLM state.
    clmSessionId(_ctx as { sessionManager?: { getSessionId?: () => unknown } | null } | undefined);
    deactivateBuiltins(pi);
    // RF-140: Python is the default REPL on first boot / fresh install
    ensureDefaultRepl(pi);
    // RF-67: fresh session (startup/new/resume/fork/reload) re-arms the hint
    setPolyreplHelpersVisible(true);
  // S6: install what was shipped into `polyrepl-skills/` — portability does NOT depend on the
  // learning toggle (a `cp -r` must work even with `/polyrepl learning off`). Detached, throttled,
  // and never awaited; a failure is journaled instead of breaking the session.
  try {
    runLearningHook("start", { learningActive: recallLearningActive(process.cwd()) });
  } catch {
    /* hooks must never break the session */
  }
    // RF-W6: rehydrate the in-memory CLM snapshot from the latest persisted
    // 'live-context-state' session entry. Fail-soft: any error leaves the
    // session with an empty buffer/snapshot, ready for a fresh first turn.
    if (isClmEnabled()) {
      try {
        const sm = (pi as { sessionManager?: { getBranch?: () => Array<{ customType?: string; data?: unknown }> } }).sessionManager;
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

  // RF-W3: every 'context' event from pi triggers a render of the messages into
  // a ContextDocumentSnapshot and persists it to the live mirror (best-effort).
  // The handler returns the rendered snapshot's digest as a no-op to the event
  // bus; it does NOT modify the messages array (pi would otherwise restore it).
  if (isClmEnabled()) {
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
    pi.on("turn_end", async (event: unknown, ctx?: { sessionManager?: { getSessionId?: () => unknown } | null }) => {
      try {
        const eventSessionId = (event as { sessionId?: unknown } | null)?.sessionId;
        const sid = clmSessionId(ctx, eventSessionId);
        const projectRoot = process.cwd();
        const baseDir = process.env.POLYREPL_CLM_BASE_DIR ?? path.join(projectRoot, ".agent", "clm");
        const flushed = await flushClmEdits(sid, {
          write: (text) => writeMirrorForSession({ sessionId: sid, baseDir, text }),
        });
        if (flushed?.reason) console.warn("polyrepl: CLM edit batch was not committed", flushed.reason);
        const snap = flushed?.snapshot ?? getClmSnapshotForSession(sid);
        const state = {
          ...initialLiveContextState(),
          enabled: recallClmActive() !== "off",
          revision: snap?.revision ?? 0,
          sourceDigest: snap ? digestMessages(snap.messages as never) : undefined,
          messages: snap?.messages,
        };
        // Debug-mode log rotation (P-08): best-effort, no-op on errors.
        if (process.env.POLYREPL_DEBUG_LOG === "1") {
          try { rotateDebugLogSync(defaultDebugLogPath(process.cwd())); } catch { /* ignore */ }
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
  // S5/S7: before the session closes, ship what it learned (export) and, only when the learner is
  // active, make one final consolidation attempt. Both are detached and bounded by the runtime budget.
  pi.on("session_shutdown", async () => {
    try {
      runLearningHook("shutdown", { learningActive: recallLearningActive(process.cwd()) });
    } catch {
      /* hooks must never break the session */
    }
  });

  // Idempotent reinforcement: defaults can re-activate built-ins AFTER session_start;
  // before EVERY agent turn we guarantee the product state.
  pi.on("before_agent_start", async () => {
    deactivateBuiltins(pi);
    // RF-189 L3: if the polyrepl tool is OFF, re-activate builtins + extensions
    // so the agent never lands in zero-tools state.
    applyToolActivationGuard(pi);
  });

  // RF-67: /compact and auto-compaction reset the model context — re-arm the
  // one-shot [HELPERS] section so the catalog is offered again.
  pi.on("session_compact", async () => {
    setPolyreplHelpersVisible(true);
  });

  // RF-100..RF-122: /polyrepl builtin|extension|lua|python activate|on|deactivate|off
  registerPolyreplCommand(pi);

  // RF-W1..W9: delegate the rest of the CLM wiring to installClmExtension, which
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
  if (isClmEnabled()) {
    installClmExtension(pi as unknown as Parameters<typeof installClmExtension>[0]);
  }

}
