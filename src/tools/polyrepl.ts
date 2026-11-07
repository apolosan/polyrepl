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
// is DEFAULT_REPL (SHREPL on Linux, RF-140 amended 2026-10-15). There is NO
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
import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { buildCollapsedPreview } from "../repl/envelope.js";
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
import { getPolyreplVersion } from "../version.js";
import { beginMcpTurn, endMcpTurn } from "../mcp/turn-budget.js";
import { DEFAULT_REPL } from "./repl-toggle.js";
// RF-1100/RF-1103: onlyTool mode — the model's action may be a TOOL CALL instead of a
// script. The flag is read fresh on every invocation (the state file is the single
// source of truth, RF-631 discipline); the payload grammar and the seam live in
// `src/repl/turn-payload.ts`.
import { recallOnlyTool } from "../repl/only-tool-flag.js";
import { buildDoctorReport, classifyOnlyToolDispatch } from "../repl/only-tool-dispatch.js";
// RF-ONLYTOOL-ANY-22/23/27 (JEV ruling, pane wM:p1B: lazy activation at dispatch time;
// list from loadout.registered only, bounded 20 names / 600 chars). Pure helpers —
// no fs, no process, no cycle back into this tool module.
import { getToolRegistryApi } from "../repl/builtin-guard.js";
import { familyOf, planActivation } from "../repl/only-tool-activation.js";
import { summarizeTools } from "../repl/only-tool-loadout.js";
import { parseToolCall, renderToolCall, type ToolTurn } from "../repl/turn-payload.js";
// RF-325: locale-reactive tool metadata (getters re-evaluated on every access).
import { t } from "../i18n/index.js";
// RF-188: static ESM imports — `require()` is undefined in ESM strict mode
// (the project is `"type": "module"`), so the old lazy require() pattern was
// a silent no-op under Node (the runtime that hosts the polyrepl extension).
import * as fs from "node:fs";
import * as path from "node:path";

// RF-67 / RF-HELPERS-ONCE: the one-shot [HELPERS] catalog gate is the SHARED
// session-scoped module (src/repl/helpers-gate.ts) so every backend consumes
// the SAME state. Re-exported here for backwards compatibility: src/index.ts
// re-arms it through this module on session_start / session_compact and
// src/tools/{luarepl,pyrepl,jsrepl,juliaRepl,sbclRepl}.ts consume it.
export {
  setHelpersSectionVisible,
  consumeHelpersSection,
} from "../repl/helpers-gate.js";

export type PolyreplLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";

/** Persisted "last-used" language so a session's next call picks up where it left off. */
const LAST_USED_KEY = "__polyrepl_last_used_language__";
/** RF-SH-005/RF-SH-023: explicit shell opt-in flag (default OFF per plan + audit). */
export const SHELL_ACTIVE_KEY = "__polyrepl_shell_active__";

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

/**
 * RF-polyrepl-state-preserve-siblings: read the SHARED Memento store
 * (`.agent/polyrepl-state.json`). Returns {} when the file is absent or
 * unreadable, and never throws — a corrupt file must not break the writer
 * (RF-188: the corruption is still reported through `console.warn`).
 */
function readStateFile(statePath: string): Record<string, unknown> {
  if (!fs.existsSync(statePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
  } catch (parseErr) {
    console.warn("polyrepl: polyrepl-state.json is corrupt; preserving what we can", parseErr);
    return {};
  }
}

/**
 * RF-polyrepl-state-preserve-siblings: write the state atomically (tmp + rename)
 * so an interrupted process can never leave a half-written file behind.
 */
function writeStateFileAtomic(statePath: string, state: Record<string, unknown>): void {
  const tmpPath = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state));
  fs.renameSync(tmpPath, statePath);
}

export function rememberLanguage(language: PolyreplLanguage, projectRoot?: string): void {
  // RF-CACHE: update cache FIRST so callers see the new value even if the
  // disk write throws. Caller-side consistency takes priority over durability.
  const root = projectRoot ?? process.cwd();
  liveLanguageByRoot.set(root, language);
  try {
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, "polyrepl-state.json");
    // RF-polyrepl-state-preserve-siblings: the state file is SHARED with the UI
    // locale (RF-328), the learner flag (RF-630) and the tool-active flag
    // (RF-189). Merging keeps the keys this writer does not own — writing a
    // single-key object here would silently reset the user's locale and learner flag.
    //
    // User instruction 2026-10 (option b): language switch PRESERVES the learner flag
    // because learning is now a persistent PREFERENCE (not a runtime mode). The new
    // default (ON when no file exists) only takes effect on a fresh install or after
    // the user explicitly toggles /polyrepl learning on|off.
    const state = readStateFile(statePath);
    state[LAST_USED_KEY] = language;
    // RF-SH-005: the shell backend is opt-in. Switching to it flips the flag ON;
    // switching to any other language flips it OFF only when the project has
    // already opted in at least once — a project that never used shell keeps
    // its byte-identical legacy state file (RF-188 compat; no new key noise).
    if (language === "shell") state[SHELL_ACTIVE_KEY] = true;
    else if (SHELL_ACTIVE_KEY in state) state[SHELL_ACTIVE_KEY] = false;
    writeStateFileAtomic(statePath, state);
  } catch (e) {
    // RF-188: persistence errors MUST be visible (no silent swallow).
    // Log and continue — the cache is already set, so routing still works.
    console.warn(`polyrepl: failed to persist language hint "${language}"`, e);
  }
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

/** RF-189: persisted "is the polyrepl tool currently active?" flag. */
const TOOL_ACTIVE_KEY = "__polyrepl_tool_active__";

/**
 * RF-189: persist the polyrepl tool active flag.
 * Writes to `.agent/polyrepl-state.json`, preserving other keys (e.g. the
 * language hint from `rememberLanguage`). Visible errors (RF-188 contract).
 */
export function rememberToolActive(active: boolean, projectRoot?: string): void {
  try {
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, "polyrepl-state.json");
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        // RF-188: surface parse errors so a corrupt state file is visible.
        console.warn("polyrepl: polyrepl-state.json is corrupt; starting fresh", parseErr);
      }
    }
    existing[TOOL_ACTIVE_KEY] = active;
    fs.writeFileSync(statePath, JSON.stringify(existing));
  } catch (e) {
    console.warn(`polyrepl: failed to persist tool active state "${active}"`, e);
  }
}

/**
 * RF-189: read the persisted tool active flag. Defaults to `true` (active)
 * when the file is missing, unreadable, or the key is absent — the L3
 * guard MUST NOT fire by default; activation must be a deliberate toggle.
 */
export function recallToolActive(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return true;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[TOOL_ACTIVE_KEY] !== false;
  } catch (e) {
    console.warn("polyrepl: failed to read tool active state", e);
    return true;
  }
}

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
  try {
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, "polyrepl-state.json");
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        // RF-188: surface parse errors so a corrupt state file is visible.
        console.warn("polyrepl: polyrepl-state.json is corrupt; starting fresh", parseErr);
      }
    }
    existing[INTELLIGENCE_V1_KEY] = active;
    fs.writeFileSync(statePath, JSON.stringify(existing));
  } catch (e) {
    // RF-188: persistence errors MUST be visible (no silent swallow).
    // Log and continue -- the cache is already set, so the in-process read still works.
    console.warn(`polyrepl: failed to persist intelligence v1 flag "${active}"`, e);
  }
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
  try {
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, "polyrepl-state.json");
    const existing = readStateFile(statePath);
    existing[k] = active;
    writeStateFileAtomic(statePath, existing);
  } catch (e) {
    // RF-188: persistence errors MUST be visible.
    console.warn(`polyrepl: failed to persist user preference for ${k}=${active}`, e);
  }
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
// RF-ONLYTOOL-ANY-27/28 (JEV ruling, pane wM:p1B): last bounded dispatchable-list
// block stored by the prepareLoadout host hook. The description getter appends it
// from this in-module cache — the getter never calls host APIs, so older pi hosts
// that ignore prepareLoadout still get the static catalog text. Live-probe:
// `onlyTool: "read" is not exposed by this host`.
let lastOnlyToolListBlock = "";

/** Test isolation helper — clears the stored loadout snapshot. */
export function resetOnlyToolLoadoutSnapshotForTests(): void {
  lastOnlyToolListBlock = "";
}

export const polyreplTool = {
  name: "polyrepl",
  label: "Polyrepl",
  // RF-325: locale-reactive getter — pi re-reads the tool definition whenever it
  // builds the system prompt, so a locale switch takes effect on the next turn.
  get description(): string {
    // RF-1112/RF-1113 + RF-ONLYTOOL-ANY-28: the description is the MODE-AWARE contract
    // the model reads. The session root (not the process cwd) decides the mode — a
    // session opened in another directory must read its own state. The list block
    // comes from the prepareLoadout snapshot above, never from a host call here.
    const onlyTool = recallOnlyTool();
    const base = onlyTool ? t("tool.description.onlyTool") : t("tool.description");
    return onlyTool && lastOnlyToolListBlock !== "" ? base + lastOnlyToolListBlock : base;
  },
  // RF-325 + RF-ONLYTOOL-ANY-28: mode-aware guidelines (JEV ruling, pane wM:p1B).
  // onlyTool mode states the TOOL-CALL contract; script mode keeps the 8 keys above
  // EXACTLY as shipped. EVERY entry names polyrepl (pinned by
  // tests/integration/registration.test.ts). Keys tool.guideline.onlyTool.1..8 exist
  // in both catalogs (RF-ONLYTOOL-ANY-29).
  get promptGuidelines(): string[] {
    if (recallOnlyTool()) {
      return [
        t("tool.guideline.onlyTool.1"),
        t("tool.guideline.onlyTool.2"),
        t("tool.guideline.onlyTool.3"),
        t("tool.guideline.onlyTool.4"),
        t("tool.guideline.onlyTool.5"),
        t("tool.guideline.onlyTool.6"),
        t("tool.guideline.onlyTool.7"),
        t("tool.guideline.onlyTool.8"),
      ];
    }
    return [
      t("tool.guideline.1"),
      t("tool.guideline.2"),
      t("tool.guideline.3"),
      t("tool.guideline.4"),
      t("tool.guideline.5"),
      t("tool.guideline.6"),
      t("tool.guideline.7"),
      t("tool.guideline.8"),
    ];
  },
  // RF-ONLYTOOL-ANY-27 (JEV ruling, pane wM:p1B: hide every declared tool except
  // polyrepl; list from loadout.registered only, bounded 20 names / 600 chars).
  // The host calls this when present and ignores it on older pi. ONLY in onlyTool
  // mode (read from the session root like the description getter) — otherwise
  // undefined, so script mode keeps the static contract untouched.
  prepareLoadout(loadout: {
    declared: ReadonlyArray<{ name: string }>;
    callable: ReadonlyArray<{ name: string }>;
    registered: ReadonlyArray<{
      name: string;
      parameters?: unknown;
      sourceInfo?: { source?: string };
    }>;
    getExposure?: (name: string) => unknown;
    getNamespace?: (name: string) => string | undefined;
    getPromptGuidelines?: (name: string) => readonly string[];
  }):
    | { descriptions?: Record<string, string>; hiddenDeclarations?: readonly string[] }
    | undefined {
    if (!recallOnlyTool()) return undefined;
    const hiddenDeclarations = loadout.declared.map((d) => d.name).filter((n) => n !== "polyrepl");
    // Family classification comes from the injected registry's sourceInfo.source;
    // loadout.registered's own sourceInfo (same host facts) and getNamespace cover
    // hosts whose injected snapshot lags the declared set.
    const injected = getToolRegistryApi()?.getAllTools();
    const registered = loadout.registered;
    const familyOfName = (name: string) => {
      if (injected) {
        const fromInjected = familyOf(injected, name);
        if (fromInjected !== undefined) return fromInjected;
      }
      const entry = registered.find((e) => e.name === name);
      const source = entry?.sourceInfo?.source ?? loadout.getNamespace?.(name);
      if (source === "builtin") return "builtin" as const;
      if (source === "extension" || source === "sdk") return "extension" as const;
      return entry !== undefined ? ("generic" as const) : undefined;
    };
    // polyrepl can never dispatch to itself — listing it would invite self-recursion.
    const dispatchable = registered.filter((entry) => entry.name !== "polyrepl");
    const { lines } = summarizeTools({ registered: dispatchable, familyOf: familyOfName });
    const base = t("tool.description.onlyTool");
    lastOnlyToolListBlock = lines.length > 0 ? `\n\nDispatchable tools:\n${lines.join("\n")}` : "";
    return { descriptions: { polyrepl: base + lastOnlyToolListBlock }, hiddenDeclarations };
  },
  parameters: Type.Object({
    code: Type.String({ description: "Script to execute on the active REPL backend." }),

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
    params: { code: string; timeout_ms?: number },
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
    //   2. DEFAULT_REPL    (SHREPL on Linux per RF-140; python elsewhere)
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

    // RF-1103/RF-1104: onlyTool mode — the action is a TOOL CALL, not a script.
    // The mode is read fresh; the REPL path below is untouched.
    const onlyTool = recallOnlyTool(projectRoot);
    const delegateParams: {
      code: string;
      timeout_ms?: number;
      __toolTurn?: ToolTurn;
    } = { code: params.code, timeout_ms: params.timeout_ms };

    let toolTurn: ToolTurn | undefined;
    let toolCallSpec: ReturnType<typeof parseToolCall> | undefined = undefined;
    if (onlyTool && params.code.trim() === "@doctor") {
      // RF-ANY-19: session health report — a SUCCESS tool turn that executes no
      // target tool (reachability only; doctor never runs a third-party tool).
      const allTools = typeof ctx?.getAllTools === "function" ? ctx.getAllTools() : undefined;
      delegateParams.__toolTurn = {
        tool: "@doctor",
        argsJson: "{}",
        inputText: "@doctor",
        outputText: buildDoctorReport({
          executeToolAvailable: typeof ctx?.executeTool === "function",
          callable: (ctx?.tools ?? []).map((t) => t.name),
          allTools,
        }),
        isError: false,
        durationMs: 0,
      };
      delegateParams.code = "";
    } else if (onlyTool) {
      toolCallSpec = parseToolCall(params.code);
      if (!toolCallSpec) {
        // A script in TOOL-CALL MODE is reported as a FAILED TURN (an error envelope),
        // not as a thrown error — the same surface a failed script has always had. The
        // routing still happens; NOTHING is executed.
        delegateParams.__toolTurn = {
          tool: "(rejected)",
          argsJson: "{}",
          inputText: params.code,
          outputText:
            "TOOL-CALL MODE (the default): `code` must be a tool call — first line " +
            '`@tool <name> {"arg":value}` (or a JSON object {"tool":"<name>","args":{...}}). ' +
            "A script is not accepted in this mode; `/polyrepl onlyTool off` restores the REPL script mode.",
          isError: true,
          durationMs: 0,
        };
        delegateParams.code = "";
      } else {
        // RF-ONLYTOOL-ANY-06/07/09/11/12 + RF-ONLYTOOL-ANY-22/23 (JEV ruling, pane wM:p1B:
        // lazy activation at dispatch time; the builtin/extension veto is
        // declaration-only, never reachability): pre-flight classification instead of
        // throws. The registry prefers the injected extension API (pi 1.5.0 exposes no
        // ctx.getAllTools); the ctx fallback stays harmless. A registered-but-inactive
        // target activates its family IN MEMORY ONLY before the nested call; unknown
        // targets keep the bounded in-envelope error path. Live-probe: `onlyTool:
        // "read" is not exposed by this host`. A failure becomes an in-envelope FAILED
        // TURN (bounded, actionable) and `toolCallSpec` is cleared so neither the MCP
        // budget opens nor the pipeline executes.
        const executeToolAvailable = typeof ctx?.executeTool === "function";
        const api = getToolRegistryApi();
        const registry =
          api?.getAllTools() ??
          (typeof ctx?.getAllTools === "function" ? ctx.getAllTools() : undefined) ??
          [];
        const callableNames = (ctx?.tools ?? []).map((t) => t.name);
        if (executeToolAvailable && api) {
          const plan = planActivation({ target: toolCallSpec.tool, callable: callableNames, registry });
          if (plan && plan.names.length > 0) {
            api.setActiveTools([...new Set([...api.getActiveTools(), ...plan.names])]);
            for (const name of plan.names) {
              if (!callableNames.includes(name)) callableNames.push(name);
            }
          }
        }
        const failure = classifyOnlyToolDispatch({
          tool: toolCallSpec.tool,
          callable: callableNames,
          allTools: registry,
          executeToolAvailable,
        });
        if (failure !== undefined) {
          delegateParams.__toolTurn = {
            tool: toolCallSpec.tool,
            argsJson: JSON.stringify(toolCallSpec.args ?? {}),
            inputText: renderToolCall(toolCallSpec.tool, toolCallSpec.args ?? {}),
            outputText: failure,
            isError: true,
            durationMs: 0,
          };
          delegateParams.code = "";
          toolCallSpec = undefined;
        }
      }
    }

    // Forward to the underlying tool; AbortSignal passes through.
    // RF-NMCP-020: one polyrepl invocation = one MCP tool execution. The
    // budget opens INSIDE the serialized section (never while queued) and is
    // closed in a finally block, so a failed/timed-out turn cannot leak it.
    //
    // RF-1103/RNF-1108: in onlyTool mode the nested call runs BEFORE the
    // session queue is taken — inside the MCP turn budget (the broker consumes
    // exactly one `tools/call` per invocation) but OUTSIDE `serializeSession`.
    // Holding the queue while a nested call runs would deadlock a nested
    // polyrepl call: the queue waits on the previous tail with NO wait timeout.
    const toolBudget = onlyTool && toolCallSpec ? beginMcpTurn({ projectRoot }) : null;
    try {
      if (onlyTool && toolCallSpec) {
        const spec = toolCallSpec;
        const startedAt = Date.now();
        const outcome = await ctx!.executeTool!(spec.tool, spec.args, { signal });
        const blocks = outcome?.result?.content ?? [];
        const outputText = blocks
          .filter((c) => c.type === "text")
          .map((c) => c.text ?? "")
          .join("\n");
        toolTurn = {
          tool: spec.tool,
          argsJson: JSON.stringify(spec.args),
          inputText: renderToolCall(spec.tool, spec.args),
          outputText,
          isError: outcome?.isError === true,
          durationMs: Date.now() - startedAt,
        };
        delegateParams.__toolTurn = toolTurn;
        delegateParams.code = "";
      }
      const delegateResult = (await serializeSession(
        projectRoot,
        async () => {
          const turn = beginMcpTurn({ projectRoot });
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
        },
        { signal, timeoutMs: params.timeout_ms ?? 1_200_000 },
      )) as { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };
      // Thread the chosen language into result.details so renderResult can
      // render the correct collapsed preview header WITHOUT any detection:
      // it simply observes the same hint variable (`/polyrepl <lang> on|off`)
      // that already decided the routing.
      return {
        content: delegateResult.content,
        details: {
          ...delegateResult.details,
          polyreplLanguage: language,
          ...(toolTurn ? { polyreplMode: "tool", toolName: toolTurn.tool } : {}),
        },
      };
    } finally {
      if (toolBudget) endMcpTurn(toolBudget);
    }
  },

  renderCall(_args: { code?: string; language?: PolyreplLanguage }, _theme: Theme): Component {
    return new Text("polyrepl", 0, 0);
  },

  renderResult(
    result: AgentToolResult<Record<string, unknown>>,
    options: ToolRenderResultOptions | undefined,
    theme: Theme,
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
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, language),
      1,
      1,
      markdownTheme(),
    );
  },
};

export const POLYREPL_VERSION: string = getPolyreplVersion();