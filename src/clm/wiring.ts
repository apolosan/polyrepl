// src/clm/wiring.ts
// Integration contract: installClmExtension(pi) wires the CLM into a pi ExtensionAPI.
// This is the function the integration test exercises end-to-end.
import { liveContextTool } from "./live-context-tool.js";
import { entryFromMessages } from "./last-entry.js";
import { writeIndexEntry } from "./index-store.js";
import { recallClmActive } from "./clm-flag.js";
import { liveContextAnnotateTool } from "./live-context-annotate.js";
import { liveContextRecallTool } from "./live-context-recall.js";
import { runAnnotationsCommand } from "./annotation-commands.js";
import { registerHook, dispatchHook } from "./hooks.js";
import { currentClmProvider } from "./provider.js";
import { canEditMirror, beginTurnGuard } from "./mirror-guard.js";
import { shouldCompactTurn, compactTurn } from "./per-turn-compact.js";
import { getCompactOverride } from "./native-override.js";
import { canEditBlock, isUserMessageProtected } from "./user-message-guard.js";
import { isStrictSteering, enforceStrictSteering, DEFAULT_STRICT_CONFIG } from "./strict-steering.js";
import { detectBlockMismatches } from "./block-integrity.js";
import { recordObservation } from "./observation-cap.js";
import { buildSteeringDocument, formatSteeringDocument } from "./steering.js";
import { loadSettings } from "./settings.js";
import { saveSessionState, loadSessionState } from "./session-persistence.js";
import { recoverSessionState, getContinuityMetric } from "./recovery.js";
import type { ContextDocumentSnapshot } from "./types.js";
import { clmSessionId, getClmSnapshotForSession, setClmSnapshotForSession } from "./live-context-tool.js";

/**
 * Minimal API surface the CLM extension needs. The real pi ExtensionAPI is
 * a structural superset; a test mock that satisfies this interface is enough
 * to drive the wiring.
 *
 * NB: the host's `ExtensionAPI.registerTool` (pi 1.1.0+) accepts the stricter
 * `ToolDefinition` shape, so the call site `installClmExtension(pi)` in
 * src/index.ts uses an explicit cast (`pi as unknown as MinimalExtensionAPI`)
 * to bypass the contravariant-parameter check on the host method.
 */
export interface MinimalExtensionAPI {
  registerTool(tool: { name: string; execute: (id: string, params: any) => Promise<any> | any }): void;
  registerCommand(name: string, cmd: { description?: string; handler: (args: any, ctx: any) => Promise<any> | any }): void;
  on(event: string, handler: (event: any, ctx?: any) => any): void;
}

/**
 * The CLM extension factory. Pass it to pi as the default export, or call it
 * from src/index.ts after the existing polyrepl extension to layer CLM on top.
 */
export function installClmExtension(pi: MinimalExtensionAPI): void {
  registerClmSurface(pi);
  installClmEarlyHooks(pi);
}

/**
 * RF-CLMP-D1: the CLM SURFACE (the 3 tools + the `clm` command + the hooks that
 * intercept the session).
 *
 * It is registered at `session_start` — NOT at extension load — so the pi loader
 * can never see a tool-name collision: the CLM ownership is decided against the
 * LIVE registry, where the other extension's tools are already registered. The
 * decision is therefore dynamic and identity-agnostic: a fork of pi-clm under any
 * name is recognized by the tool names it registers.
 */
export function registerClmSurface(pi: MinimalExtensionAPI): void {
  // RF-CLM-GUARD-07: defense in depth — the subsystem itself refuses to
  // register when pi-clm owns the domain, even if a caller forgets the guard.
  if (!currentClmProvider().polyreplClmActive) return;
  // 1. Register the 3 tools (IT-1).
  pi.registerTool(liveContextTool);
  pi.registerTool(liveContextAnnotateTool);
  pi.registerTool(liveContextRecallTool);

  // 2. Register the /polyrepl clm command (IT-2). The router dispatches
  //    compact to runManualCompact and annotations ... to runAnnotationsCommand.
  pi.registerCommand("clm", {
    description: "CLM operations: compact | annotations <list|create|resolve|archive|show|clear>",
    handler: async (rawArgs: string, ctx?: { sessionManager?: { getSessionId?: () => unknown } | null }) => {
      const trimmed = String(rawArgs ?? "").trim();
      const space = trimmed.indexOf(" ");
      const sub = space < 0 ? trimmed : trimmed.slice(0, space);
      const rest = space < 0 ? "" : trimmed.slice(space + 1);
      if (sub === "compact") {
        const sid = clmSessionId(ctx);
        const snap = getClmSnapshotForSession(sid);
        if (!snap) return { ok: false, text: "compact: no snapshot for this session yet" };
        const { runManualCompact } = await import("./manual-compact.js");
        const r = runManualCompact(snap, { clmEnabled: true });
        if (!r.ok || !r.snapshot) return { ok: false, text: `compact: ${r.reason ?? "nothing to compact"}` };
        setClmSnapshotForSession(sid, r.snapshot);
        return { ok: true, text: `compact: ${r.beforeBlocks} -> ${r.afterBlocks} blocks` };
      }
      if (sub === "annotations") {
        return runAnnotationsCommand(rest, clmSessionId(ctx));
      }
      return { ok: false, text: "usage: compact | annotations <action>" };
    },
  });

  // 3. turn_end hook: per-turn auto-compact when blocks > MAX.
  pi.on("turn_end", async (event: { snapshot?: ContextDocumentSnapshot; clmEnabled?: boolean; sessionId?: unknown }, ctx?: { sessionManager?: { getSessionId?: () => unknown } | null }) => {
    const sid = clmSessionId(ctx, event?.sessionId);
    const snapshot = event?.snapshot ?? getClmSnapshotForSession(sid);
    if (!snapshot) return;
    if (!shouldCompactTurn(snapshot, { clmEnabled: event?.clmEnabled ?? true })) return;
    const compacted = compactTurn(snapshot, { clmEnabled: true });
    setClmSnapshotForSession(sid, compacted);
    await dispatchHook("turn_end", { snapshot: compacted });
  });

  // 4. session_before_compact hook: native override.
  pi.on("session_before_compact", async (event: { clmEnabled?: boolean; snapshot?: ContextDocumentSnapshot; strictSteering?: boolean }) => {
    const result = getCompactOverride({
      clmEnabled: event?.clmEnabled ?? true,
      snapshot: event?.snapshot,
      strictSteering: event?.strictSteering ?? false,
    });
    await dispatchHook("session_before_compact", event);
    return result;
  });

  // 5. before_agent_start hook: inject steering doc.
  pi.on("before_agent_start", async (event: { clmEnabled?: boolean; strictSteering?: boolean }) => {
    const settings = loadSettings();
    if (!settings.clmEnabled && !(event?.clmEnabled ?? true)) return;
    const doc = buildSteeringDocument();
    return {
      steering: formatSteeringDocument(doc),
      strictSteering: isStrictSteering({ ...DEFAULT_STRICT_CONFIG, enabled: event?.strictSteering ?? false }),
    };
  });

  // 7. session_end hook: persist state.
  pi.on("session_end", async (event: { sessionId?: string; state?: any }, ctx?: { sessionManager?: { getSessionId?: () => unknown } | null }) => {
    const sid = clmSessionId(ctx, event?.sessionId);
    if (event?.state) {
      saveSessionState(sid, event.state);
    }
    return { continuity: getContinuityMetric(sid) };
  });

  // 8. tool_call hook: enforce mirror-guard, user-message-guard, strict-steering.
  pi.on("tool_call", async (event: { turnId?: string; toolName?: string; blockId?: string; intent?: string; strictSteering?: boolean }) => {
    if (!event) return { ok: true };
    const turnId = event.turnId ?? "default";
    if (event.toolName) {
      beginTurnGuard(turnId);
    }
    if (event.toolName !== "polyrepl" && event.toolName && event.intent === "edit" && event.blockId) {
      const guard = canEditMirror(turnId, event.toolName as string);
      if (!guard) return { ok: false, reason: "mirror-guard: one tool per turn" };
      const block = { id: event.blockId, role: "user", protected: false };
      if (isUserMessageProtected(block) && !canEditBlock(block, "edit")) {
        return { ok: false, reason: "user-message-guard: cannot edit user block" };
      }
    }
    if (event.strictSteering) {
      try {
        enforceStrictSteering({ action: "edit-user" }, DEFAULT_STRICT_CONFIG);
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    }
    return { ok: true };
  });

  // 9. Pre-register a no-op agent_start hook so dispatchHook doesn't warn.
  registerHook("agent_start", () => undefined);
}

/**
 * RF-CLMP-D1: the EARLY hook — the `session_start` continuity/recovery handler.
 *
 * It is registered at extension LOAD time (it registers no tool and no command, so
 * it can never collide) and it must fire for the very first session, which a
 * session_start-time registration could not do.
 */
export function installClmEarlyHooks(pi: MinimalExtensionAPI): void {
  if (!currentClmProvider().polyreplClmActive) return;
  // 6. session_start hook: recover state, load settings.
  pi.on("session_start", async (event: { sessionId?: string; snapshot?: ContextDocumentSnapshot }, ctx?: { sessionManager?: { getSessionId?: () => unknown } | null }) => {
    const sid = clmSessionId(ctx, event?.sessionId);
    const settings = loadSettings();
    const report = recoverSessionState(sid);
    if (report.status === "ok" && report.state) {
      const loaded = loadSessionState(sid);
      // Integrity check: if the rehydrated snapshot has block header mismatches,
      // record an observation.
      if (event?.snapshot?.blocks) {
        const mismatches = detectBlockMismatches(event.snapshot.blocks);
        if (mismatches.length > 0) {
          recordObservation(sid, `integrity: ${mismatches.length} block mismatch(es)`);
        }
      }
      return { continuity: getContinuityMetric(sid), state: loaded, settings };
    }
    return { continuity: { status: report.status, revision: 0, lastSaved: 0 }, settings };
  });

}

/**
 * Convenience: apply size trailer to all blocks in a snapshot that exceed
 * the limits. Returns a new snapshot (does not mutate).
 */
// RF-CLM-IDX-09: the [CLM] index collector. Registered UNCONDITIONALLY and gated only by the
// persisted /clm switch — never by CLM ownership, which is what made the section empty whenever
// pi-clm claimed the domain. It writes the last assistant text of every turn to one registry.
const clmCollectorMounted = new WeakSet<object>();

export function registerClmCollector(pi: MinimalExtensionAPI, projectRoot: string = process.cwd()): void {
  const key: object = pi as unknown as object;
  if (clmCollectorMounted.has(key)) return;
  clmCollectorMounted.add(key);
  pi.on("context", async (event: { messages?: unknown }, ctx?: { sessionManager?: { getSessionId?: () => unknown } | null }) => {
    if (recallClmActive(projectRoot) !== "on") return;
    const text = entryFromMessages(event?.messages);
    if (text === "") return;
    writeIndexEntry(projectRoot, clmSessionId(ctx), { role: "assistant", text, source: "polyrepl" });
  });
}
