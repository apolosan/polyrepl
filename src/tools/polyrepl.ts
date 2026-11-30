// RF-99: consolidated `polyrepl` tool — one tool that handles BOTH Lua and Python.
//
// Routing rule (RF-184 strict revision, 2026-08-31): the active backend is
// decided EXCLUSIVELY by the persisted language hint in .agent/
// polyrepl-state.json, written ONLY by `/polyrepl <lang> on|off`
// (repl-toggle.ts → activateRepl → rememberLanguage → recallLanguage).
// The per-call `language` parameter was REMOVED from the schema. Legacy
// callers that still pass it get a silent ignore — agents and sub-agents
// MUST NOT execute Lua when the persisted hint is Python, and MUST NOT
// execute Python when the hint is Lua. The fallback when no hint exists
// is DEFAULT_REPL (lua, user decision 2026-11-20). There is NO
// content-based detection: sending Lua syntax to a Python-active REPL is the
// agent's mistake and
// returns a syntax error from the Python kernel, by design.
//
// The tool forwards execute() to the underlying luareplTool / pyreplTool so
// envelope semantics, RLM wiring, journal events, and AGENT_STATE persistence
// are shared (no duplicated logic). The tool NAME is `polyrepl`; the
// per-backend tools `luarepl` and `pyrepl` are no longer registered. After
// `/polyrepl lua on` or `/polyrepl python on`, the agent keeps invoking
// `polyrepl` — only the backend it routes to changes. This eliminates the
// model confusion reported in the field: when the agent is in Lua mode it
// was sometimes still invoking `pyrepl` (or vice-versa) because two tools
// shared an identical contract.
//
// The slash command path is IMMEDIATE: `activateRepl` updates both the
// in-memory cache (liveLanguageByRoot) AND .agent/polyrepl-state.json in
// the same call, so the very next `polyrepl` invocation routes correctly
// without a session restart (RF-LIVE-SWITCH-v2, RF-CWD-WRITER).
//
// The chosen language is threaded into result.details.polyreplLanguage so
// renderResult can use it for the collapsed preview header without any
// detection or envelope re-parsing.
//
// Feature flags (env vars):
//   - POLYREPL_BRIDGE_STDERR=1 (P-08): capture the Python bridge subprocess
//     stderr to <kernelDir>/bridge.stderr.log. Default off (and forced off
//     on win32) — Linux default keeps the M3b "ignore" behavior to avoid an
//     undrained pipe.


import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { piTui } from "./pi-host.js";
import { Type } from "typebox";
import { buildCollapsedPreview, conditionsLine, envelopeSectionText, FramedEnvelope, hasEnvelopeSections, insertEnvConditions, insertGoalSection, insertQueueSection, insertSectionBeforeEnd } from "../repl/envelope.js";

import { goalSectionBody } from "../repl/goal-state.js";
import { appendGoalEvent, clearGoal, recallGoal, resolveAgentKey } from "../repl/goal-store.js";
import { nextTurnIndex } from "../repl/turn-index.js";
import { recallClmActive } from "../clm/clm-flag.js";
import { recallLearningActive, recallLearningMode } from "../repl/learning-flag.js";
import { recallStrictFollow } from "../repl/strict-follow-flag.js";
import { recallAsyncMode } from "../repl/state-file.js";
import { finalizeGoalTurn } from "../repl/goal-runtime.js";
// RF-WASM-01 (Phase 4): the pi HOST runtime is NEVER imported statically.
// A static `import { getMarkdownTheme } from "@earendil-works/pi-coding-agent"`
// costs ~940 ms under pi's loader (jiti resolves it into its own registry,
// dragging jiti + Babel + pi's barrel in a second time). The theme is resolved
// through the lazy accessor instead and warmed in the background.
import { markdownTheme } from "./pi-host.js";
// RF-WASM-01 (Phase 1): the six backend tools are NOT imported statically any
// more. Each backend module pulls in the whole REPL world (session, envelope,
// learning, CLM, MCP, RLM), so a static import made the extension entry cost
// 1,265 ms to import — the largest single-extension import cost in the pi
// installation. `./backend-loader.js` resolves them with a memoized DYNAMIC
// import on first use instead; the routing below is unchanged.
import { loadBackendTool } from "./backend-loader.js";
import { serializeSession } from "./_session_queue.js";
// RF-NARR-ACCT-02: the turn accounts for its own wall clock, the queue wait
// and the effective ceiling (the consolidated tool is the ONLY registered
// entry point since RF-99, so it is the single owner of the turn accounting).
import {
  appendTurnEnd,
  appendTurnEntry,
  resolveTurnCeilingMs,
  scriptDeadlineMs,
} from "../repl/turn-timing.js";

// RF-WASM-01: the pre-script narrative loader is DYNAMIC and memoized — a
// static import would pull the whole narrative world into the extension's
// load graph (the same regression backend-loader.ts fixed for the six
// backends). The loader pays per module, once.
let preScriptNarrativeModule: Promise<{
  startPreScriptNarrative: typeof import("../repl/learner-pipeline.js").startPreScriptNarrative;
}> | null = null;
function loadPreScriptNarrative(): Promise<{
  startPreScriptNarrative: typeof import("../repl/learner-pipeline.js").startPreScriptNarrative;
}> {
  preScriptNarrativeModule ??= import("../repl/learner-pipeline.js").then((m) => ({
    startPreScriptNarrative: m.startPreScriptNarrative,
  }));
  return preScriptNarrativeModule;
}
import { journalPathFor } from "../repl/journal.js";
import { getPolyreplVersion } from "../version.js";
import { beginMcpTurn, endMcpTurn } from "../mcp/turn-budget.js";
import { DEFAULT_REPL } from "./repl-toggle.js";
import { helperCard, type HelperLanguage } from "../repl/helper-catalog.js";

/** PolyreplLanguage → helper-catalog language (the catalog names Common Lisp `sbcl`). */
const CARD_LANGUAGE: Record<PolyreplLanguage, HelperLanguage> = { lua: "lua", python: "python", js: "js", julia: "julia", lisp: "sbcl", shell: "shell" };
// RF-1100/RF-1103: the turn payload seam — a script (default) or an executed tool
// call. The payload grammar and the seam live in `src/repl/turn-payload.ts`.
// RF-325: locale-reactive tool metadata (getters re-evaluated on every access).
import { recallLocale, t } from "../i18n/index.js";
// RF-188: static ESM imports — `require()` is undefined in ESM strict mode
// (the project is `"type": "module"`), so the old lazy require() pattern was
// a silent no-op under Node (the runtime that hosts the polyrepl extension).
import * as fs from "node:fs";
import { ASYNC_MODE_KEY, readStateFile, writeStatePatch } from "../repl/state-file.js";
export { recallToolActive, rememberToolActive } from "../repl/tool-active-state.js";
import * as path from "node:path";

// RF-67 / RF-HELPERS-ONCE: the one-shot [HELPERS] catalog gate is the SHARED
// session-scoped module (src/repl/helper-catalog.ts, via helpers-gate.ts) so every backend consumes
// the SAME state. Re-exported here for backwards compatibility: src/index.ts
// re-arms it through this module on session_start / session_compact and
// src/tools/{luarepl,pyrepl,jsrepl,juliaRepl,sbclRepl}.ts consume it.
export {
  setHelpersSectionVisible,
  consumeHelpersSection,
} from "../repl/helper-catalog.js";

export type PolyreplLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";

/** Persisted "last-used" language so a session's next call picks up where it left off. */
const LAST_USED_KEY = "__polyrepl_last_used_language__";
/** RF-SH-005/RF-SH-023: explicit shell opt-in flag (default OFF per plan + audit). */
const SHELL_ACTIVE_KEY = "__polyrepl_shell_active__";

// RF-CACHE: in-memory cache layer, keyed by project root.
// The cache mirrors file semantics: each projectRoot has its own cached
// language. The cache is updated BEFORE the disk write so callers see a
// consistent view even if persistence fails (write-through + cache-first
// recall semantics). Per-cwd keying means the cache does NOT leak across
// projects within the same process.
const liveLanguageByRoot: Map<string, PolyreplLanguage> = new Map();

/** RF-CACHE: test isolation helper — clears the entire cache. */
export function resetLiveLanguageForTests(): void {
  liveLanguageByRoot.clear();
}

/** RF-ASYNC-16: backends that write AGENT_STATE inside the turn, so a promoted job could not be fenced. */
const IN_TURN_DUMP_LANGUAGES: ReadonlySet<PolyreplLanguage> = new Set(["shell", "julia", "lisp"]);

/** Persist the language hint. Returns true when the switch also turned async mode off (RF-ASYNC-16). */
export function rememberLanguage(language: PolyreplLanguage, projectRoot?: string): boolean {
  // RF-CACHE: update cache FIRST so callers see the new value even if the
  // disk write throws. Caller-side consistency takes priority over durability.
  const root = projectRoot ?? process.cwd();
  liveLanguageByRoot.set(root, language);
  // RF-3104: the shared seam merges (siblings survive: locale, learner flag, tool-active),
  // writes atomically and never throws. Language switch PRESERVES the learner flag
  // (user instruction 2026-10, option b).
  const patch: Record<string, unknown> = { [LAST_USED_KEY]: language };
  // RF-SH-005: the shell backend is opt-in. Switching to it flips the flag ON;
  // switching to any other language flips it OFF only when the project has
  // already opted in at least once (no new key noise for projects that never used shell).
  const state = readStateFile(root).state;
  if (language === "shell") patch[SHELL_ACTIVE_KEY] = true;
  else if (SHELL_ACTIVE_KEY in state) patch[SHELL_ACTIVE_KEY] = false;
  // RF-ASYNC-16: written only when async was on, so projects that never used it get no new key.
  const asyncOff = IN_TURN_DUMP_LANGUAGES.has(language) && state[ASYNC_MODE_KEY] === true;
  if (asyncOff) patch[ASYNC_MODE_KEY] = false;
  writeStatePatch(root, patch, `language hint "${language}"`);
  return asyncOff;
}
/** RF-SH-005: read the persisted shell opt-in flag (absent → false). */
export function recallShellActive(projectRoot?: string): boolean {
  const root = projectRoot ?? process.cwd();
  try {
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return false;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[SHELL_ACTIVE_KEY] === true;
  } catch (e) {
    console.warn("polyrepl: failed to read shell active state", e);
    return false;
  }
}

export function recallLanguage(projectRoot?: string): PolyreplLanguage | null {
  // RF-CACHE: cache takes precedence over file. Per-cwd keying means cache
  // for project A does not satisfy a recall for project B.
  const root = projectRoot ?? process.cwd();
  const cached = liveLanguageByRoot.get(root);
  if (cached !== undefined) return cached;
  try {
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return null;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    const hint = data[LAST_USED_KEY];
    // Every supported backend must survive a cold cache; dropping a hint here silently
    // routes subsequent `polyrepl` calls to DEFAULT_REPL after a restart.
    return hint === "lua" || hint === "python" || hint === "js" || hint === "julia" || hint === "lisp" || hint === "shell"
      ? (hint as PolyreplLanguage)
      : null;
  } catch (e) {
    // RF-188: read errors MUST be visible (no silent swallow).
    // Log and return null so the caller falls back to DEFAULT_REPL.
    console.warn("polyrepl: failed to read language hint", e);
    return null;
  }
}

// ============================================================================
// RF-189: tool activation toggle (5th subdomain of /polyrepl)
// ============================================================================

// RF-189 state now lives in src/repl/tool-active-state.ts; re-exported above
// so existing importers of polyrepl.js keep the same public surface.

// ============================================================================
// RF-309: intelligence v1 flag -- opt-in switch for the entire intelligence layer
// (L1..L10; see docs/EXECUCAO_INTELIGENTE_PYREPL_PLANO.md). Defaults to OFF.
// ESM-clean (no `require()`; per RF-188 the compiled dist is `"type": "module"`).
// ============================================================================

/** RF-309: persisted "is the polyrepl intelligence v1 layer active?" flag. */
const INTELLIGENCE_V1_KEY = "__polyrepl_intelligence_v1__";

/**
 * RF-309: in-memory cache of the intelligence v1 flag, keyed by project root.
 * Same per-cwd semantics as `liveLanguageByRoot` (RF-CACHE) so a write in one
 * project does not leak into another within the same process.
 */
const liveIntelligenceV1ByRoot: Map<string, boolean> = new Map();

/** RF-309: test isolation helper -- clears the entire intelligence v1 cache. */
export function resetLiveIntelligenceV1ForTests(): void {
  liveIntelligenceV1ByRoot.clear();
}

/**
 * RF-309: persist the intelligence v1 flag. Writes to
 * `.agent/polyrepl-state.json`, preserving other keys (e.g. the language hint
 * from `rememberLanguage` and the UI locale from RF-I18N-EXC). Visible errors
 * (RF-188 contract: never silently swallow).
 */
export function rememberIntelligenceV1(active: boolean, projectRoot?: string): void {
  // RF-CACHE: update cache FIRST so callers see the new value even if the
  // disk write throws. Caller-side consistency takes priority over durability.
  const root = projectRoot ?? process.cwd();
  liveIntelligenceV1ByRoot.set(root, active);
  writeStatePatch(root, { [INTELLIGENCE_V1_KEY]: active }, `intelligence v1 flag "${active}"`);
}

/**
 * RF-309: read the persisted intelligence v1 flag. Defaults to `false` (the
 * intelligence layer ships disabled-by-default per the rollout plan) when the
 * file is missing, unreadable, or the key is absent. The L3 kill-switch guard
 * in `src/index.ts` is independent of this flag and MUST NOT fire by default.
 */
export function recallIntelligenceV1(projectRoot?: string): boolean {
  // RF-CACHE: cache takes precedence over file. Per-cwd keying means cache
  // for project A does not satisfy a recall for project B.
  const root = projectRoot ?? process.cwd();
  const cached = liveIntelligenceV1ByRoot.get(root);
  if (cached !== undefined) return cached;
  try {
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return false;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[INTELLIGENCE_V1_KEY] === true;
  } catch (e) {
    // RF-188: read errors MUST be visible (no silent swallow).
    // Log and return the default-OFF so the caller behaves as a fresh install.
    console.warn("polyrepl: failed to read intelligence v1 flag", e);
    return false;
  }
}

// ============================================================================
// RF-TOGGLE-IMMEDIATE: explicit user preference for builtins/extensions.
//
// The slash command `/polyrepl builtin on|off` and `/polyrepl extension on|off`
// must take effect IMMEDIATELY (no need for the next agent turn) and the
// preference must PERSIST across subsequent agent turns — the unconditional
// `deactivateBuiltins` and L3 guards in `before_agent_start` previously undid
// the user's explicit choice every turn. The fix: when the user toggles, the
// choice is persisted under `__polyrepl_builtin_user_pref__` and
// `__polyrepl_extension_user_pref__` in `.agent/polyrepl-state.json`. The
// per-turn guards read this preference and honor it instead of overwriting it.
//
// Semantics:
//   - null / absent  → no explicit preference yet. When polyrepl is ON the
//                      guard keeps the active set exactly as the user left it
//                      (user control wins); when polyrepl is OFF it applies the
//                      L3 lockout default (builtins + extensions on).
//   - true / false   → the user has spoken, the guard enforces the choice on
//                      every turn and session boundary.
//
// Defaults when the file is missing or the keys are absent:
//   - builtin:    ON when polyrepl is off (L3 lockout prevention).
//   - extension:  ON when polyrepl is off (L3 lockout prevention).
// ============================================================================

/** RF-TOGGLE-IMMEDIATE: persisted key for the explicit builtin user preference. */
const BUILTIN_USER_PREF_KEY = "__polyrepl_builtin_user_pref__";
const EXTENSION_USER_PREF_KEY = "__polyrepl_extension_user_pref__";

/**
 * RF-TOGGLE-IMMEDIATE: in-memory cache of user preferences, keyed by project root.
 * Same per-cwd semantics as `liveLanguageByRoot` so writes do not leak across
 * projects. The value is `boolean | null` (null = no explicit preference yet).
 */
const userBuiltinPrefByRoot: Map<string, boolean | null> = new Map();
const userExtensionPrefByRoot: Map<string, boolean | null> = new Map();

/** RF-TOGGLE-IMMEDIATE: test isolation helper — clears both pref caches. */
/**
 * RF-TOGGLE-IMMEDIATE: persist an explicit user preference for builtins or
 * extensions. Writes to `.agent/polyrepl-state.json`, preserving other keys.
 * Visible errors (RF-188 contract: never silently swallow).
 */
function rememberUserPref(key: "BUILTIN" | "EXTENSION", active: boolean, projectRoot?: string): void {
  const k = key === "BUILTIN" ? BUILTIN_USER_PREF_KEY : EXTENSION_USER_PREF_KEY;
  const cache = key === "BUILTIN" ? userBuiltinPrefByRoot : userExtensionPrefByRoot;
  // Cache first, durability in priority over file. Per-cwd keying.
  const root = projectRoot ?? process.cwd();
  cache.set(root, active);
  writeStatePatch(root, { [k]: active }, `user preference for ${k}=${active}`);
}

export function rememberBuiltinUserPref(active: boolean, projectRoot?: string): void {
  rememberUserPref("BUILTIN", active, projectRoot);
}

export function rememberExtensionUserPref(active: boolean, projectRoot?: string): void {
  rememberUserPref("EXTENSION", active, projectRoot);
}

/**
 * RF-TOGGLE-IMMEDIATE: read the user's explicit preference for builtins.
 * Returns `null` when the user has not yet toggled (or the file is missing/
 * unreadable) so the caller can apply the RF-12 invariant default.
 */
export function recallBuiltinUserPref(projectRoot?: string): boolean | null {
  const root = projectRoot ?? process.cwd();
  const cached = userBuiltinPrefByRoot.get(root);
  if (cached !== undefined) return cached;
  try {
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return null;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    const v = data[BUILTIN_USER_PREF_KEY];
    if (v === true) return true;
    if (v === false) return false;
    return null;
  } catch (e) {
    // RF-188: read errors MUST be visible.
    console.warn("polyrepl: failed to read builtin user preference", e);
    return null;
  }
}

/** RF-TOGGLE-IMMEDIATE: read the user's explicit preference for extensions. */
export function recallExtensionUserPref(projectRoot?: string): boolean | null {
  const root = projectRoot ?? process.cwd();
  const cached = userExtensionPrefByRoot.get(root);
  if (cached !== undefined) return cached;
  try {
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return null;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    const v = data[EXTENSION_USER_PREF_KEY];
    if (v === true) return true;
    if (v === false) return false;
    return null;
  } catch (e) {
    // RF-188: read errors MUST be visible.
    console.warn("polyrepl: failed to read extension user preference", e);
    return null;
  }
}



/** RF-99: the SINGLE tool registered with pi. One tool, two backends. */

export const polyreplTool = {
  name: "polyrepl",
  label: "Polyrepl",
  // RF-325: locale-reactive getter — pi re-reads the tool definition whenever it
  // builds the system prompt, so a locale switch takes effect on the next turn.
  get description(): string {
    return t("tool.description");
  },
  // RF-325: locale-reactive promptGuidelines — pi re-reads the tool definition
  // whenever it builds the system prompt, so a locale switch takes effect on the
  // next turn. EVERY entry names polyrepl (pinned by
  // tests/integration/registration.test.ts).
  get promptGuidelines(): string[] {
    return [
      t("tool.guideline.1"),
      t("tool.guideline.2"),
      t("tool.guideline.3"),
      // RF-HLP-CARD-07: the helper card of the ACTIVE backend, generated from the catalog.
      t("tool.guideline.4", { card: helperCard(CARD_LANGUAGE[recallLanguage() ?? DEFAULT_REPL]) }),
      t("tool.guideline.5"),
      t("tool.guideline.6"),
      t("tool.guideline.7"),
      t("tool.guideline.8"),
    ];
  },
  parameters: Type.Object({
    code: Type.String({ description: "Script to execute on the active REPL backend." }),
    // RF-MEM-11: an explicit question to the memory sub-LLM, answered in [MEMORY] on this same turn.
    memory_query: Type.Optional(
      Type.String({
        maxLength: 500,
        description:
          "Optional question about anything stored in the AGENT_STATE memory (decisions, findings, paths, status). " +
          "The memory sub-LLM answers it in the [MEMORY] section of this same turn, citing the stored memories in full. " +
          "Use it whenever you need a fact you saw earlier or that another session stored.",
      }),
    ),

    timeout_ms: Type.Optional(
      Type.Integer({
        minimum: 100,
        maximum: 1_800_000,
        description:
          "Per-turn timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
          "Raise this when the agent has analysed the instruction's complexity and expects a long-running script " +
          "(e.g. multi-step Python pipelines, npm/cargo/maven installs, large test suites).",
      }),
    ),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string; timeout_ms?: number; memory_query?: string },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: {
      cwd?: string;
      sessionManager?: { getSessionId?: () => unknown };
      /** Tools the host lets a tool call (RF-1104: the only discovery source). */
      tools?: ReadonlyArray<{ name: string }>;
      /** The host's full registry when it exposes one (RF-ANY-06: family hints). */
      getAllTools?: () => ReadonlyArray<{ name: string; sourceInfo?: { source?: string } }>;
      /** Run another tool through the host pipeline (RF-1103). */
      executeTool?: (
        name: string,
        args: unknown,
        options?: { signal?: AbortSignal },
      ) => Promise<{
        result?: { content?: ReadonlyArray<{ type?: string; text?: string }> };
        isError?: boolean;
      }>;
    },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }> {
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-GOAL-KEY-01: the envelope must read THIS agent's objective only.
    const goalAgentKey = resolveAgentKey({
      sessionId: (ctx as { sessionManager?: { getSessionId?: () => unknown } | null } | undefined)?.sessionManager?.getSessionId?.(),
      terminalId: process.env.HC_TERMINAL_ID,
      pid: process.pid,
    });
    // RF-NARR-ACCT-02: the turn accounts for ITSELF. The arrival timestamp
    // anchors the wall clock; the ceiling is resolved BEFORE the script runs,
    // so the journal shows what the turn was bound to (and whether it carried
    // the timeout-tolerance label).
    // RF-ASYNC-10..14 (PLAN_ASYNC_MODE): read fresh each call; OFF = byte-identical legacy path.
    // Lazy (RF-WASM-01): the job lane stays out of the extension's static graph.
    const { SYNC_WINDOW_MS, drainJobRequests, jobManagerFor, notePendingProbe, queueView, raceSyncWindow, recallAsyncMode } =
      await import("../repl/async-mode.js");
    const asyncOn = recallAsyncMode(projectRoot);
    if (asyncOn) {
      const { findTestExecutorCall } = await import("../repl/test-guard.js");
      notePendingProbe((ctx as { hasPendingMessages?: unknown } | undefined)?.hasPendingMessages);
      const caught = findTestExecutorCall(params.code ?? "");
      if (caught) throw new Error(t("queue.refused_test", { detected: caught }));
    }
    const turnArrivalMs = Date.now();
    const turnCeiling = resolveTurnCeilingMs({ timeoutMs: params.timeout_ms });
    const turnJournalPath = journalPathFor(projectRoot);
    appendTurnEntry(turnJournalPath, turnCeiling);
    let turnQueueWaitMs = 0;
    let turnStatus = "err";
    const hinted = recallLanguage(projectRoot);
    // RF-184 (strict revision, 2026-08-31): the persisted hint in
    // .agent/polyrepl-state.json is the SOLE source of truth for which
    // backend receives a polyrepl call. The per-call `language` parameter
    // was REMOVED from the schema; legacy callers that still pass it
    // are silently ignored. There is NO content-based detection: sending
    // Lua syntax to a Python-active REPL is the agent's mistake and the
    // Python REPL returns a syntax error (which is correct). The
    // priority chain is:
    //   1. persisted hint  (set by /polyrepl <lang> on)
    //   2. DEFAULT_REPL    (lua on every platform)
    const language: PolyreplLanguage = hinted ?? DEFAULT_REPL;
    // RF-184 (strict revision, 2026-08-31): the /polyrepl toggle is the
    // SOLE writer of the persisted hint. The per-call `language` parameter
    // was REMOVED from the schema. The only write here is the first-run
    // bootstrap when no hint file exists yet, and even then the value
    // written is the resolved routing language (hinted ?? DEFAULT_REPL),
    // NEVER a caller's per-call arg. A legacy caller passing `language`
    // gets a silent ignore: routing is decided exclusively by the hint.
    if (hinted === null) rememberLanguage(language, projectRoot);
    // RF-WASM-01: the backend is resolved lazily. `jsreplTool` is the default
    // arm (the JS backend); the language arms mirror the pre-reset routing
    // exactly: language === "lua" -> luareplTool, language === "python" ->
    // pyreplTool, language === "julia" -> juliaReplTool, language === "lisp" ->
    // sbclReplTool, language === "shell" -> shellreplTool.
    const delegate = await loadBackendTool(
      language === "lua" ? "lua"
              : language === "python" ? "python"
              : language === "julia" ? "julia"
              : language === "lisp" ? "lisp"
              : language === "shell" ? "shell"
              : "js",
    );
    // RF-309 + audit patch P-09: Branch by Abstraction. When the
    // intelligence v1 flag is ON, route to the new path; otherwise the
    // legacy delegate path is used. The flag is read fresh on every call
    // (audit F-D02).
    const intelligenceV1 = recallIntelligenceV1(projectRoot);
    if (intelligenceV1) {
      // Intelligence layer enabled: invoke the v2 dispatch.
      // For V1 the v2 path is provided by `delegate` (which already routes
      // to pyreplTool); future versions will add a strategy decorator.
      // No code change to envelope semantics here.
    }

    // RF-NARR-TOLERANCE-01 (PRE-1): the script deadline is bounded by the turn
    // ceiling (unlabelled) or honours the explicit grant (labelled).
    const scriptTimeoutMs = scriptDeadlineMs(turnCeiling, params.timeout_ms);
    // RF-NARR-OVERLAP-01: the [SITUATION] capture and the reflection stage A
    // prose start at turn entry, IN PARALLEL with the script that is about to
    // run; post-script, ONLY the [reinforcement] verdict is processed.
    const { startPreScriptNarrative } = await loadPreScriptNarrative();
    const preNarrative = await startPreScriptNarrative({
      projectRoot,
      language,
      code: params.code,
      ctx: ctx ?? {},
      turnEntryMs: turnArrivalMs,
      ceilingMs: turnCeiling.ceilingMs,
      ...(signal !== undefined ? { signal } : {}),
    });

    const delegateParams: {
      code: string;
      timeout_ms?: number;
      preNarrative?: import("../repl/learner-pipeline.js").PreScriptNarrative;
    } = {
      code: params.code,
      timeout_ms: scriptTimeoutMs,
      ...(preNarrative !== undefined ? { preNarrative } : {}),
    };

    // Forward to the underlying tool; AbortSignal passes through.
    // RF-NMCP-020: one polyrepl invocation = one MCP tool execution. The
    // budget opens INSIDE the serialized section (never while queued) and is
    // closed in a finally block, so a failed/timed-out turn cannot leak it.
    let delegateResult: { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };
    let thrownEnvelope: Error | undefined;
    // RF-ASYNC-12/14: only backends whose AGENT_STATE dump the host controls (ReplSession) are
    // promoted; shell/julia/lisp dump inside the turn, so a late job would overwrite newer state.
    const promotable = asyncOn && (language === "lua" || language === "python" || language === "js");
    const windowMs = Math.max(50, Number(process.env.POLYREPL_SYNC_WINDOW_MS) || SYNC_WINDOW_MS);
    let promotedJobId: string | null = null;
    try {
      delegateResult = (await serializeSession(
        projectRoot,
        async () => {
          const turn = beginMcpTurn({ projectRoot });
          // The MCP budget closes when the turn really ends, also when it ends as a job.
          const runTurn = async () => {
            try {
              return await (delegate.execute as any)(
                _toolCallId,
                delegateParams,
                signal,
                _onUpdate,
                ctx as any,
              );
            } finally {
              endMcpTurn(turn);
            }
          };
          if (!promotable) return await runTurn();
          const outcome = await raceSyncWindow(jobManagerFor(projectRoot), runTurn, { windowMs, timeoutMs: scriptTimeoutMs });
          if (!outcome.promoted) return outcome.value;
          promotedJobId = outcome.job.id;
          return { content: [], details: { ok: true, asyncJob: outcome.job.id } };
        },
        {
          signal,
          timeoutMs: params.timeout_ms ?? 1_200_000,
          // RF-NARR-ACCT-02: the queue wait precedes the turn's own clock, so
          // it is measured here and reported with the turn.
          onQueueWait: (waitMs) => {
            turnQueueWaitMs = waitMs;
          },
        },
      )) as { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };
      turnStatus =
        (delegateResult.details as { ok?: boolean } | undefined)?.ok === false ? "err" : "ok";
    } catch (err) {
      // RF-3225: a backend that THROWS its error envelope (Lua/Python...) still gets the host
      // sections below; anything that is not an envelope (cancellation, crash) passes untouched.
      const message = err instanceof Error ? err.message : String(err);
      if (!message.includes("## [" + t("env.section.END") + "]")) throw err;
      thrownEnvelope = err instanceof Error ? err : new Error(message);
      delegateResult = { content: [{ type: "text", text: message }], details: {} };
      turnStatus = "err";
    } finally {
      appendTurnEnd(turnJournalPath, turnCeiling, {
        wallMs: Date.now() - turnArrivalMs,
        queueWaitMs: turnQueueWaitMs,
        status: turnStatus,
      });
    }
    if (asyncOn) {
      const jm = jobManagerFor(projectRoot);
      const notes = await drainJobRequests(jm, projectRoot);
      const view = { ...(await queueView(jm)), notes };
      if (promotedJobId !== null) {
        // RF-ASYNC-12: the agent gets the job id now; memory/goal run when it reads the result.
        const message = t("queue.promoted", { id: promotedJobId, seconds: Number((windowMs / 1000).toFixed(1)) });
        const text = insertQueueSection(insertSectionBeforeEnd("## [" + t("env.section.END") + "]\n", "OUTPUT", message), view);
        return {
          content: [{ type: "text", text }],
          details: { ok: true, asyncJob: promotedJobId, envelope: text, polyreplLanguage: language },
        };
      }
      const withQueue = (text: string) => insertQueueSection(text, view);
      delegateResult = {
        ...delegateResult,
        content: delegateResult.content.map((c, i) => (i === 0 ? { ...c, text: withQueue(c.text) } : c)),
        details: typeof delegateResult.details?.envelope === "string"
          ? { ...delegateResult.details, envelope: withQueue(delegateResult.details.envelope) }
          : delegateResult.details,
      };
    }
    // Thread the chosen language into result.details so renderResult can
    // render the correct collapsed preview header WITHOUT any detection:
    // it simply observes the same hint variable (`/polyrepl <lang> on|off`)
    // that already decided the routing.
    const activeGoal = recallGoal(projectRoot, goalAgentKey);
    let resultContent = delegateResult.content as Array<{ type: "text"; text: string }>;
    let envelope = (delegateResult.details as { envelope?: string } | undefined)?.envelope;
    // Evidence/output are taken from the REAL turn output, before host sections (which quote goal criteria) are attached.
    const evidence = resultContent.map((c) => c.text).join(String.fromCharCode(10));
    let query: ((p: string, o?: Record<string, unknown>) => Promise<string>) | undefined;
    try {
      const { buildSessionRlm } = await import("../repl/rlm-wiring.js");
      const rlm = buildSessionRlm(ctx as never, projectRoot);
      query = rlm ? (p: string, o?: Record<string, unknown>) => rlm.llmQuery(p, o as never) : undefined;
    } catch (err) {
      console.warn("polyrepl: sub-LLM unavailable for memory/goal", err);
    }
    // RF-MEM-08 + RNF-MEM-01: one curator call names this turn's memory and recalls the best stored context;
    // it runs concurrently with the goal completion check. Both are best-effort: the script already ran.
    // Lazy: keeps the extension's static module graph small (RF-WASM-01).
    const [{ applyMemoryTurn, answerMemoryTurn, memoryScope }, { renderMemoryAnswer, renderMemorySection }, { resolveSessionId }] = await Promise.all([
      import("../repl/memory-turn.js"),
      import("../repl/memory-curator.js"),
      import("../repl/learning-telemetry.js"),
    ]);
    const question = typeof params.memory_query === "string" ? params.memory_query.trim() : "";
    const [curation, , memoryAnswer] = await Promise.all([
      applyMemoryTurn(
        projectRoot,
        { goal: activeGoal?.text ?? "", script: params.code ?? "", output: envelopeSectionText(evidence, "OUTPUT") || evidence },
        query,
        // RF-MEM-10: one recall per memory index per (session, GOAL instance).
        memoryScope(resolveSessionId(ctx as never).session, activeGoal),
      ).catch((err) => {
        console.warn("polyrepl: memory curation failed", err);
        return { saved: null, recall: [], degraded: t("memory.notice.curateFailed", { err: err instanceof Error ? err.message : String(err) }, recallLocale(projectRoot)) };
      }),
      activeGoal
        ? finalizeGoalTurn(activeGoal, evidence, {
            projectRoot,
            query,
            clear: () => clearGoal(projectRoot, goalAgentKey),
            append: (ev, text, meta) => appendGoalEvent(projectRoot, ev as never, text, { ...meta, agentKey: goalAgentKey }),
          }).catch((err) => {
            console.warn("polyrepl: goal evaluation failed", err);
          })
        : undefined,
      // RF-MEM-11: answered concurrently; never throws (degrades to term overlap with a notice).
      question !== "" ? answerMemoryTurn(projectRoot, question, query) : undefined,
    ]);
    const memoryBody = [renderMemorySection(curation, recallLocale(projectRoot)), memoryAnswer ? renderMemoryAnswer(memoryAnswer, recallLocale(projectRoot)) : ""]
      .filter((b) => b !== "")
      .join("\n");
    const goalBody = goalSectionBody(activeGoal);
    // Host sections go before [END]; a non-envelope result (no [END]) passes through untouched.
    const endHeader = "## [" + t("env.section.END") + "]";
    // RF-ENV-COND-03 / RF-TURN-IDX: one index per executed turn; the conditions line names it.
    const conditions = conditionsLine({
      turn: nextTurnIndex(projectRoot),
      locale: recallLocale(projectRoot),
      clm: recallClmActive(projectRoot),
      learning: recallLearningActive(projectRoot) && recallLearningMode(projectRoot),
      strictFollow: recallStrictFollow(projectRoot),
      async: recallAsyncMode(projectRoot),
      goal: activeGoal?.status === "active",
    });
    // RF-CLM-IDX-06: [CLM] = the last entry of this session's CLM index + its content (first 500 bytes); one path for pi and the Claude Code host.
    const clmMode = recallClmActive(projectRoot);
    const clmBody = clmMode === "on"
      ? await Promise.all([import("../clm/index-section.js"), import("../clm/live-context-tool.js")])
          .then(async ([{ clmSectionBody }, lc]) => {
            const sid = lc.clmSessionId(ctx as never);
            const { readIndexEntry } = await import("../clm/index-store.js");
            const { entryFromSessionEntries } = await import("../clm/last-entry.js");
            const live = readIndexEntry(projectRoot, sid)?.text
              ?? entryFromSessionEntries((ctx as { sessionManager?: { getEntries?: () => unknown } } | undefined)?.sessionManager?.getEntries?.());
            return clmSectionBody(clmMode, lc.getClmSnapshotForSession(sid), recallLocale(projectRoot), live || undefined);
          })
          .catch((err) => { console.warn("polyrepl: CLM index unavailable", err); return undefined; })
      : undefined;
    const decorate = (text: string): string => {
      if (!text.includes(endHeader)) return text;
      let out = insertEnvConditions(text, conditions);
      out = memoryBody ? insertSectionBeforeEnd(out, "MEMORY", memoryBody) : out;
      if (goalBody) out = insertGoalSection(out, goalBody);
      if (clmBody) out = insertSectionBeforeEnd(out, "CLM", clmBody);
      return out;
    };
    resultContent = resultContent.map((c, i) => (i === 0 ? { ...c, text: decorate(c.text) } : c));
    if (envelope !== undefined) envelope = decorate(envelope);
    if (thrownEnvelope !== undefined) {
      // The failure stays a failure for pi and the agent; only its text gains the host sections.
      thrownEnvelope.message = resultContent[0]?.text ?? thrownEnvelope.message;
      throw thrownEnvelope;
    }
    return {
      content: resultContent,
      details: {
        ...delegateResult.details,
        ...(envelope !== undefined ? { envelope } : {}),
        polyreplLanguage: language,
      },
    };
  },

  renderCall(_args: { code?: string; language?: PolyreplLanguage }, _theme: Theme): Component {
    return new (piTui().Text)("polyrepl", 0, 0);
  },

  renderResult(
    result: AgentToolResult<Record<string, unknown>>,
    options: ToolRenderResultOptions | undefined,
    _theme: Theme,
  ): Component {
    // Read the language directly from details — the same hint variable that
    // drove the routing decision in execute() — and pass it to the preview
    // builder. No detection, no envelope parsing, no re-derivation.
    const details = result.details as
      | { envelope?: string; polyreplLanguage?: PolyreplLanguage }
      | undefined;
    const envelope: string =
      details?.envelope ??
      result.content.find((c) => c.type === "text")?.text ??
      "";
    // RF-335 + LLM-feedback: prefer details.polyreplLanguage (threaded by execute() from the same
    // hint that drove routing); if absent (e.g., synthetic error result from pi's framework), fall
    // back to the persisted hint via recallLanguage (same source as execute()'s routing) so the
    // header always reflects the active backend. Final fallback 'lua' is a neutral default that
    // does NOT mislead about Python. The previous DEFAULT_REPL='python' fallback reproduced
    // [PYREPL] under LUAREPL mode.
    const language: PolyreplLanguage =
      details?.polyreplLanguage ??
      recallLanguage(process.cwd()) ??
      "lua";
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    const shown = expanded ? envelope : buildCollapsedPreview(envelope, language);
    // RF-PI-FRAME-08: an envelope draws as colored section frames (as in Claude Code); anything else stays Markdown.
    if (hasEnvelopeSections(shown)) return new FramedEnvelope(shown);
    return new (piTui().Markdown)(shown, 1, 1, markdownTheme());
  },
};

export const POLYREPL_VERSION: string = getPolyreplVersion();