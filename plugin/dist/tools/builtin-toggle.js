// RF-10/RF-11/RF-12/RF-100..RF-105/RF-110..RF-112/RF-120..RF-122/RF-130/RF-189
// /RF-322/RF-323/RF-324/RF-327/RF-330/RF-335: meta-command /polyrepl.
//
// Subdomains:
//   - builtin    activate|on | deactivate|off     (pi built-in tools)
//   - extension  activate|on | deactivate|off     (tools from OTHER extensions/MCP)
//   - <lang>     on | off                        (REPL mode switch: lua/python/js/julia/lisp/shell;
//                                                  the language pair is auto-exclusive)
//   - locale     [<id>]                           (list or switch UI locale — RF-322/323)
//   - learning   on|off | top-k <N> | min-samples <N> | mode <knn|xmeans> | weights <s> <t> <si>
//                                                  (RF-630/633/636, RF-785, RF-2005/2007, RF-OS-25)
//   - reflection on|off                           (the [REFLECTION] section — RF-NARR-REG §5.4)
//   - async      on|off                           (40 s window + job lane — PLAN_ASYNC_MODE, RF-ASYNC-10)
//   - strict-follow [reflection|recommended_actions] on|off                   (RF-SF-01..04)
//   - libraries  install|status                   (synchronous provisioning — RF-902/RF-903)
//   - binaries   install|status                   (toolchain provisioning — RF-BIN-01..07)
//   - caps       [learn|json]                     (capability index — RF-CAPS)
//   - clm        on|off                           (CLM learner flag)
//   - on|off|activate|deactivate                  (the polyrepl TOOL itself — RF-189)
//
// RF-324/RF-330: every user-facing string is routed through t() (the i18n
// resolver in src/i18n/index.ts) so the command output honors the active
// locale on every turn. RF-330: bare `/polyrepl` renders a localized MENU
// (title, version, live status, full subdomain list, locale switch hint).
import { recallAsyncMode } from "../repl/state-file.js";
import { t, recallLocale, normalizeLocaleId, rememberLocale, listLocales } from "../i18n/index.js";
import { handleExtensionSubcommand } from "./extension-toggle.js";
import { handleReplSubcommand, handleToolActivationSubcommand, } from "./repl-toggle.js";
import { rememberUnsafeConfirm } from "../repl/unsafe-confirm.js";
import { recallLanguage, rememberBuiltinUserPref, rememberExtensionUserPref, recallToolActive, recallBuiltinUserPref, recallExtensionUserPref } from "./polyrepl.js";
import { activateExtensions, deactivateExtensions } from "./extension-toggle.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { mirrorPathForSession } from "../clm/mirror-store.js";
import { parseLearningToggle, rememberLearningKnob, recallLearningTopK, recallLearningMinSamples, TOP_K_KEY, MIN_SAMPLES_KEY, recallLearningActive, rememberLearningActive, rememberLearningMode, rememberLearningWeights } from "../repl/learning-flag.js";
import { parseReflectionToggle, recallReflectionActive, rememberReflectionActive } from "../repl/reflection-flag.js";
import { clipBytes, transitionGoal, validateGoalText } from "../repl/goal-state.js";
import { appendGoalEvent, clearGoal, parseGoalCommand, recallGoal, rememberGoal, resolveAgentKey } from "../repl/goal-store.js";
import { effectiveStrictFollow, parseStrictFollowToggle, recallStrictFollow, rememberStrictFollow } from "../repl/strict-follow-flag.js";
import { KNOWN_PACKS, buildCapabilityIndex, parseCapabilitySubcommand, } from "../repl/capabilities.js";
import { POLYREPL_VERSION } from "../version.js";
// RF-330-PANEL: the interactive panel (TUI) with `/clm` parity.
import { POLYREPL_PANEL_TABS, shouldOpenPolyreplPanel, showPolyreplPanel, } from "./polyrepl-panel.js";
/**
 * TOOLSURF-F06: subdomains the router handles but the menu intentionally does
 * NOT advertise. `caps` / `learn` are RF-510 read-only diagnostics (no state
 * write); they stay discoverable through this export instead of the menu.
 */
export const HIDDEN_POLYREPL_SUBDOMAINS = ["caps", "learn", "probe"];
export { handleToolActivationSubcommand } from "./repl-toggle.js";
export { handleExtensionSubcommand } from "./extension-toggle.js";
import { parseClmToggle, recallClmActive, rememberClmActive } from "../clm/clm-flag.js";
import { summarizeClmState } from "../clm/status-summary.js";
import { getClmSnapshotForSession, getClmBufferSize, clmSessionId } from "../clm/live-context-tool.js";
import { isClmDebug } from "../clm/config.js";
import { currentClmProvider } from "../clm/provider.js";
import { defaultDebugLogPath } from "../clm/debug.js";
function builtinNames(api) {
    return new Set(api
        .getAllTools()
        .filter((t) => t.sourceInfo?.source === "builtin")
        .map((t) => t.name));
}
/** RF-110: remove built-ins from the active set; extensions/MCP/polyrepl stay. */
export function deactivateBuiltins(api) {
    const builtins = builtinNames(api);
    const active = api.getActiveTools();
    const next = active.filter((n) => !builtins.has(n));
    if (next.length === active.length) {
        return { changed: false, message: t("builtin.alreadyOff") };
    }
    api.setActiveTools(next);
    const removed = active.length - next.length;
    return {
        changed: true,
        message: t("builtin.deactivated", { count: removed, remaining: next.length }),
    };
}
/** RF-111: re-add built-ins to the active set, preserving the current selection. */
function activateBuiltins(api) {
    const builtins = builtinNames(api);
    const active = new Set(api.getActiveTools());
    const missing = [...builtins].filter((n) => !active.has(n));
    if (missing.length === 0) {
        return { changed: false, message: t("builtin.nothingToRestore") };
    }
    const next = [...active, ...missing];
    api.setActiveTools(next);
    return {
        changed: true,
        message: t("builtin.restored", { count: missing.length, remaining: next.length }),
    };
}
// ============================================================================
// RF-189 + RF-TOGGLE-IMMEDIATE: the per-turn tool-activation guard.
//
// Lives here (not in src/index.ts) so the /polyrepl command can apply it in the
// SAME frame as the toggle AND the hooks (session_start / before_agent_start /
// builtinGuard inside each polyrepl call) enforce the product invariants. This
// module already owns the family writers (builtins) and imports the extension
// writers, so the guard needs no circular dependency on the entry point.
//
// Contract (encoded by tests/unit/polyrepl-orthogonal-toggle.test.ts and
// tests/unit/polyrepl-tool-toggle.test.ts):
//   - polyrepl ON  → builtins: honor an explicit user pref (true=on, false=off);
//                    with no pref recorded, the guard is a NO-OP (the user's
//                    explicit toggles are the sole writer of the family state).
//                    extensions: honor an explicit pref; otherwise no-op.
//   - polyrepl OFF → L3 lockout prevention: activate builtins + extensions
//                    UNLESS the user explicitly turned that family off.
// ============================================================================
export function applyToolActivationGuard(api, projectRoot, opts) {
    const root = projectRoot ?? process.cwd();
    const toolActive = recallToolActive(root);
    const builtinPref = recallBuiltinUserPref(root);
    const extensionPref = recallExtensionUserPref(root);
    // RF-TOGGLE-IMMEDIATE (hard invariant): the persisted tool flag is the
    // single source of truth for the `polyrepl` tool's presence in the active
    // set. Enforce presence/absence HERE (not only in the slash command) so a
    // tool-set rebuild by the host (registration, transcript restore, tree
    // navigation) can never silently undo `/polyrepl on|off`.
    const activeNow = api.getActiveTools();
    const hasPolyrepl = activeNow.includes("polyrepl");
    if (toolActive && !hasPolyrepl) {
        api.setActiveTools([...activeNow, "polyrepl"]);
    }
    else if (!toolActive && hasPolyrepl) {
        api.setActiveTools(activeNow.filter((name) => name !== "polyrepl"));
    }
    if (toolActive) {
        // polyrepl is ON — honour an explicit user choice, otherwise keep the
        // active set exactly as the user left it (RF-901..RF-912 orthogonality).
        if (!opts?.ignoreBuiltinOptIn && builtinPref === true) {
            activateBuiltins(api);
        }
        else if (opts?.ignoreBuiltinOptIn || builtinPref === false) {
            deactivateBuiltins(api);
        }
        if (extensionPref === false) {
            deactivateExtensions(api);
        }
        else if (extensionPref === true) {
            activateExtensions(api);
        }
        return;
    }
    // polyrepl is OFF — L3 lockout prevention: builtins + extensions are ON
    // unless the user explicitly turned that family off (honoring the choice).
    if (builtinPref === false) {
        deactivateBuiltins(api);
    }
    else {
        activateBuiltins(api);
    }
    if (extensionPref === false) {
        deactivateExtensions(api);
    }
    else {
        activateExtensions(api);
    }
    // TOOLSURF-F01: the all-families-off case. When the user turned polyrepl
    // off AND explicitly turned both families off, the set above ends up EMPTY
    // and the agent loses its only action surface. Re-add polyrepl so the set
    // is never empty — WITHOUT persisting intent (no rememberToolActive call),
    // so `/polyrepl on` is still required to mark the tool active again. The
    // returned string is the localized user-visible notice (tool.lockoutReadded);
    // before_agent_start surfaces it via ui.notify; the slash-command path
    // passes allowLockoutReadd:false (jev D19(A)) so an explicit off sticks.
    if (opts?.allowLockoutReadd !== false && api.getActiveTools().length === 0) {
        api.setActiveTools(["polyrepl"]);
        return t("tool.lockoutReadded", undefined, recallLocale(root));
    }
    return undefined;
}
// RF-189 + RF-TOGGLE-IMMEDIATE: hard gate for the tool_call hook. Returns a
// block result when the persisted flag says polyrepl is OFF. The host may still
// declare a stale tool list in the same turn the user ran `/polyrepl off`;
// this gate makes the switch effective IMMEDIATELY (the model cannot execute a
// blocked call). Never throws.
export function polyreplToolCallGate(toolName, projectRoot) {
    if (toolName !== "polyrepl")
        return undefined;
    try {
        if (!recallToolActive(projectRoot)) {
            return {
                block: true,
                reason: "polyrepl is OFF (disabled with /polyrepl off). No tool execution was performed. " +
                    "The user can re-enable it with /polyrepl on; do not retry until then.",
            };
        }
    }
    catch {
        // Fail-safe: a read failure must not block a legitimate call.
        return undefined;
    }
    return undefined;
}
// RF-322: bare `language` (no id) — list every available locale, mark the active one,
// localized. Performs NO state write.
function handleLanguageList() {
    const active = recallLocale();
    const locales = listLocales();
    const lines = [t("language.listHeader"), ""];
    for (const loc of locales) {
        const marker = loc.id === active ? " * " : "   ";
        const suffix = loc.id === active ? ` (${t("language.activeMarker")})` : "";
        lines.push(`${marker}${loc.id}  ${loc.label}${suffix}`);
    }
    lines.push("", t("language.available"));
    return { changed: false, message: lines.join("\n") };
}
// RF-323/RF-327: handle `language <id>` — switch + persist + confirm in the NEW locale.
// Errors come back as ToggleResult with changed=false so the caller can warn.
function handleLanguageSwitch(rawId) {
    const norm = normalizeLocaleId(rawId);
    if (!norm) {
        const ids = listLocales().map((l) => l.id).join(", ");
        return {
            changed: false,
            level: "warning", // RF-327: invalid id is a usage error
            message: `${t("language.invalid", { id: String(rawId ?? "") })} ${t("language.invalidAvailable", { ids })}`,
        };
    }
    const current = recallLocale();
    if (current === norm) {
        const loc = listLocales().find((l) => l.id === norm);
        return {
            changed: false,
            level: "info", // RF-323: idempotent no-op, NOT a warning
            message: t("language.already", { id: norm, label: loc.label }),
        };
    }
    rememberLocale(norm);
    // Confirm in the NEW locale (so the message itself reflects the switch).
    const loc = listLocales().find((l) => l.id === norm);
    return {
        changed: true,
        level: "info",
        message: t("language.switched", { id: norm, label: loc.label }, norm),
    };
}
// RF-330 (TODO-aesthetic redesign, v3 — conservative): build the extension MENU
// as a TODO-style listing — header, STATUS block (with ✓/✗ status indicators
// and 2-column label/value pairs inside a box-drawing frame), COMMANDS block
// (each subdomain as a `[ ] /polyrepl <sub> <args> — <detail>` line).
//
// Layout fixes over v2 (2026-09-25):
//   - LABEL_W is computed from the longest localized label (was hard-coded 14,
//     which overflowed on labels like pt-br "Backend REPL ativo" = 19 chars).
//   - Box widths are computed from content (were hard-coded magic 71/81).
//   - STATUS rows use a uniform `${label} · ${value}` pattern.
//
// Preserves RNF-818 (TODO [ ] checkboxes — documented project requirement) and
// the `### Status` / `### Commands` H3 headers used by the test suite.
const MENU_BACKENDS = ['lua', 'python', 'js', 'julia', 'lisp', 'shell'];
// RF-TOOLS-01..13: aggregate tools toggle — one command, both families.
// Facade over the builtin + extension primitives: it NEVER re-implements
// family logic; it persists BOTH user preferences (RF-12) under the caller's
// project root and then delegates to the same functions the sibling
// subcommands use. `parts[1]` accepts on|activate|off|deactivate; anything
// else throws the usage error (rendered as a warning by the router) without
// touching any state.
const TOOLS_USAGE = "usage: /polyrepl tools on|off (activates or deactivates BOTH tool families — builtin and extension — in one command; equivalent to /polyrepl builtin on|off followed by /polyrepl extension on|off)";
function handleToolsSubcommand(parts, api, projectRoot) {
    const action = parts[1];
    if (action !== "on" && action !== "activate" && action !== "off" && action !== "deactivate") {
        throw Object.assign(new Error(TOOLS_USAGE), { usage: true });
    }
    const want = action === "on" || action === "activate";
    rememberBuiltinUserPref(want, projectRoot);
    rememberExtensionUserPref(want, projectRoot);
    const builtin = want ? activateBuiltins(api) : deactivateBuiltins(api);
    const extension = want ? activateExtensions(api) : deactivateExtensions(api);
    return {
        changed: builtin.changed || extension.changed,
        message: want ? t("tools.enabled") : t("tools.disabled"),
    };
}
function frameBlock(header, innerLines, minInner = 56, 
// RF-795/RNF-818: `sideBorders: false` renders the COMMANDS block without the
// `│ ` / ` │` side borders so each command line begins directly with
// `  [ ] /polyrepl ...` (the anchored RNF-818 regex in
// polyrepl-js-dispatch.test.ts requires a line-start `[ ]` marker). The top
// and bottom rules are kept, so the menu-js suite still counts 2 frames.
opts) {
    const sideBorders = opts?.sideBorders ?? true;
    const contentMax = Math.max(...innerLines.map((l) => l.length), header.length + 4);
    const inner = Math.max(contentMax, minInner);
    const rule = "\u2500".repeat(inner);
    const top = `\u250C\u2500\u2500 ${header} ${rule.slice(header.length + 6)}\u2510`;
    const bottom = `\u2514${rule}\u2518`;
    return {
        width: inner + 2,
        lines: sideBorders
            ? [
                top,
                ...innerLines.map((l) => `\u2502 ${l.padEnd(inner, " ").slice(0, inner)} \u2502`),
                bottom,
            ]
            : [top, ...innerLines, bottom],
    };
}
export function buildMenu(api, projectRoot) {
    const active = api.getActiveTools();
    const all = api.getAllTools();
    const builtins = all.filter((tt) => tt.sourceInfo?.source === "builtin").map((tt) => tt.name);
    const others = all.filter((tt) => tt.sourceInfo?.source !== "builtin" && tt.name !== "polyrepl").map((tt) => tt.name);
    const builtinActiveCount = active.filter((n) => builtins.includes(n)).length;
    const builtinTotal = builtins.length;
    const otherActiveCount = active.filter((n) => others.includes(n)).length;
    const otherTotal = others.length;
    const replLang = recallLanguage() ?? "python";
    const polyreplActive = active.includes("polyrepl");
    const uiLocale = recallLocale();
    const learningOn = recallLearningActive();
    const asyncOn = recallAsyncMode(projectRoot);
    const topK = recallLearningTopK();
    const minSamples = recallLearningMinSamples();
    const clmMode = recallClmActive(projectRoot);
    // RF-CLM-FLAG-ROOT-01: resolve against the same root the command writes to.
    const clmProvider = currentClmProvider(projectRoot);
    const clmModeLabel = clmProvider.owner === "pi-clm" ? t("menu.status.clmDelegated") : clmMode;
    // WCAG 1.4.1: status indicators use icon + text (color-blind safe).
    const yes = "\u2713"; // ✓
    const no = "\u2717"; // ✗
    const yn = (b) => b ? `${yes} ${t("menu.status.yes")}` : `${no} ${t("menu.status.no")}`;
    const statusRows = [
        [
            { label: t("menu.status.clm"), value: clmModeLabel },
            { label: t("menu.status.clmTool"), value: yn(clmProvider.polyreplClmActive) },
        ],
        [
            { label: t("menu.status.activeRepl"), value: replLang },
            { label: t("menu.status.tool"), value: yn(polyreplActive) },
        ],
        [
            { label: t("menu.status.learning"), value: yn(learningOn) },
            { label: t("menu.status.learningTopK"), value: String(topK) },
        ],
        [
            { label: t("menu.status.learningMinSamples"), value: String(minSamples) },
            { label: t("menu.status.async"), value: yn(asyncOn) },
        ],
        [
            // Mixed format matches polyrepl-menu-js.test.ts regex expectations:
            //   - Builtins row: "3 active/total" (prose, from `menu.status.activeOfTotal`)
            //   - Extensions row: "2/2" (inline slash, compact)
            // The slash format is more compact for the shorter extensions column;
            // the prose format is more readable for the longer builtins column.
            { label: t("menu.status.builtins"), value: `${builtinActiveCount} ${t("menu.status.activeOfTotal", { active: String(builtinActiveCount), total: String(builtinTotal) })}` },
            { label: t("menu.status.extensions"), value: `${otherActiveCount}/${otherTotal}` },
        ],
        [{ label: t("menu.status.locale"), value: uiLocale }],
    ];
    // Compute LABEL_W from the longest localized label (was hard-coded 14).
    const MAX_LABEL_W = 28;
    const MAX_VALUE_W = 18;
    const allLabels = statusRows.flat().map((p) => p.label);
    const allValues = statusRows.flat().map((p) => p.value);
    const LABEL_W = Math.min(Math.max(...allLabels.map((l) => l.length), 8), MAX_LABEL_W);
    const VALUE_W = Math.min(Math.max(...allValues.map((v) => v.length), 3), MAX_VALUE_W);
    const COL_GAP = 4;
    const renderPair = (p) => p.label.padEnd(LABEL_W, " ") + " \u00B7 " + p.value.padEnd(VALUE_W, " ");
    const renderRow = (row) => {
        if (row.length === 1)
            return renderPair(row[0]);
        return renderPair(row[0]) + " ".repeat(COL_GAP) + renderPair(row[1]);
    };
    const statusLines = statusRows.map(renderRow);
    const commands = [
        { token: t("menu.cmd.builtin"), detail: t("menu.cmd.builtin.detail") },
        { token: t("menu.cmd.extension"), detail: t("menu.cmd.extension.detail") },
        { token: t("menu.cmd.tools"), detail: t("menu.cmd.tools.detail") },
        { token: t("menu.cmd.lua"), detail: t("menu.cmd.lua.detail") },
        { token: t("menu.cmd.python"), detail: t("menu.cmd.python.detail") },
        { token: t("menu.cmd.js"), detail: t("menu.cmd.js.detail") },
        { token: t("menu.cmd.julia"), detail: t("menu.cmd.julia.detail") },
        { token: t("menu.cmd.lisp"), detail: t("menu.cmd.lisp.detail") },
        { token: t("menu.cmd.shell"), detail: t("menu.cmd.shell.detail") },
        { token: t("menu.cmd.unsafe"), detail: t("menu.cmd.unsafe.detail") },
        { token: t("menu.cmd.language"), detail: t("menu.cmd.language.detail") },
        { token: t("menu.cmd.learning"), detail: t("menu.cmd.learning.detail") },
        { token: t("menu.cmd.reflection"), detail: t("menu.cmd.reflection.detail") },
        { token: t("menu.cmd.async"), detail: t("menu.cmd.async.detail") },
        { token: t("menu.cmd.strictFollow"), detail: t("menu.cmd.strictFollow.detail") },
        { token: t("menu.cmd.goal"), detail: t("menu.cmd.goal.detail") },
        { token: t("menu.cmd.learning.knobs"), detail: t("menu.cmd.learning.knobs.detail") },
        { token: t("menu.cmd.clm"), detail: t("menu.cmd.clm.detail") },
        { token: t("menu.cmd.libraries"), detail: t("menu.cmd.libraries.detail") },
        { token: t("menu.cmd.binaries"), detail: t("menu.cmd.binaries.detail") },
        { token: t("menu.cmd.toolOnOff"), detail: t("menu.cmd.toolOnOff.detail") },
        { token: t("menu.cmd.panel"), detail: t("menu.cmd.panel.detail") },
    ];
    // RNF-818: each command line begins with `[ ] ` (uniform TODO style, decorative).
    const cmdLines = commands.map((c) => `  [ ] /polyrepl ${c.token}    \u2014 ${c.detail}`);
    const statusFrame = frameBlock(t("menu.statusHeading"), statusLines);
    const cmdFrame = frameBlock(t("menu.commandsHeading"), cmdLines, 56, { sideBorders: false });
    const lines = [
        // ----- Header (RF-330: title + version + subtitle) -----
        `## ${t("menu.title")} \u00B7 ${t("menu.version")} ${POLYREPL_VERSION}`,
        `_${t("menu.subtitle", { backends: MENU_BACKENDS.join("|") })}_`,
        "",
        // ----- STATUS block (RNF-330 + RNF-818: H3 heading before box) -----
        `### ${t("menu.statusHeading")}`,
        ...statusFrame.lines,
        "",
        // ----- COMMANDS block -----
        `### ${t("menu.commandsHeading")}`,
        ...cmdFrame.lines,
        "",
        // ----- Footer: usage + tip with `▸` markers for visual hierarchy (NN/g #6) -----
        `▸ ${t("usage.root")}`,
        `▸ ${t("menu.tip")}`,
    ];
    return lines.join("\n");
}
/** Registers the /polyrepl command. */
export function registerPolyreplCommand(api) {
    api.registerCommand("polyrepl", {
        description: "polyrepl command — description resolved lazily at registration time. " +
            "Live localized copy available via t('cmd.description').",
        handler: async (args, ctx) => {
            const parts = (args ?? "").trim().split(/\s+/).filter(Boolean);
            const notify = (msg, level) => {
                ctx?.ui?.notify(msg, level);
            };
            // RF-510 (R2): `/polyrepl caps` and `/polyrepl learn <sub>` are READ-ONLY diagnostics and
            // are routed before the language/tool/subdomain dispatch. Unknown input falls through to
            // the existing menu path (no side effects, no new writer of tool state).
            // RF-CLM-MENU: `/polyrepl clm on|off|debug|status` — the CLM (mirror+tool) toggle. OFF by default.
            if (parts[0] === "clm") {
                const clmRoot = ctx?.cwd ?? process.cwd();
                // RF-CLMP-02: when pi-clm owns the CLM domain, `/polyrepl clm` stays
                // registered as a READ-ONLY status reporter — the user keeps one
                // discoverable entry point and sees who owns the domain.
                if (currentClmProvider(clmRoot).owner === "pi-clm") {
                    notify(t("notice.clm.delegated"), "info");
                    return;
                }
                const clmCmd = parseClmToggle(args ?? "");
                if (clmCmd.kind === "clm") {
                    if (clmCmd.state === "on" || clmCmd.state === "off" || clmCmd.state === "debug") {
                        rememberClmActive(clmCmd.state, clmRoot);
                        notify(t("notice.clm.set", { mode: clmCmd.state }), "info");
                        return;
                    }
                    if (clmCmd.state === "status") {
                        const mode = recallClmActive(clmRoot);
                        const sessionId = clmSessionId();
                        const snap = getClmSnapshotForSession(sessionId);
                        const pendingOps = getClmBufferSize(sessionId);
                        const debugLogPath = isClmDebug(undefined, clmRoot) ? defaultDebugLogPath(clmRoot) : undefined;
                        const locale = recallLocale(clmRoot);
                        // RNF-CLM-TOKENS-MIRROR: always compute the physical mirror path so
                        // the user can locate LIVE_CONTEXT.md for the current session. Same
                        // base-dir resolution used by the write path (env override → project).
                        const clmBaseDir = process.env.POLYREPL_CLM_BASE_DIR ?? path.join(clmRoot, ".agent", "clm");
                        const liveContextPath = mirrorPathForSession({ sessionId, baseDir: clmBaseDir });
                        const summary = summarizeClmState({
                            mode, sessionId,
                            snapshot: snap,
                            pendingBufferOps: pendingOps,
                            liveContextPath,
                            debugLogPath,
                            locale,
                        });
                        notify(summary.text, "info");
                        return;
                    }
                    if (clmCmd.state === "invalid") {
                        notify(t("notice.clm.invalid"), "warning");
                        return;
                    }
                }
            }
            // RF-630: `/polyrepl learning on|off` - the unsupervised learner toggle. OFF by default
            // (RF-636 amended 2026-09-19);
            // the choice is persisted in .agent/polyrepl-state.json and applies to the VERY NEXT
            // polyrepl invocation (the file is the single source of truth - no cache, RF-631).
            // RF-902/RF-903: `/polyrepl libraries install|status` — synchronous provisioning. `install`
            // BLOCKS until the child returns (the user waits, by design); `status` is read-only.
            if ((parts[0] ?? "").toLowerCase() === "libraries") {
                const root = ctx?.cwd ?? process.cwd();
                const uiCtx = ctx;
                const statusKey = "polyrepl-libraries";
                const startedAt = Date.now();
                // RF-WASM-01: provisioning modules load on demand — the entry's static graph stays small.
                const [{ handleLibrariesSubcommand }, { applyEvent, createProgress, formatStatusBar, shouldRedraw }] = await Promise.all([
                    import("../repl/libhub-autoinstall.js"),
                    import("../repl/install-progress.js"),
                ]);
                let state = createProgress(startedAt);
                let lastDraw;
                // RF-1009/RNF-1004: one throttled footer line per progress event (the child streams NDJSON).
                const onEvent = (event) => {
                    const now = Date.now();
                    state = applyEvent(state, event, now);
                    if (shouldRedraw(lastDraw, now)) {
                        lastDraw = now;
                        uiCtx?.ui?.setStatus?.(statusKey, formatStatusBar(state, now));
                    }
                };
                try {
                    const out = await handleLibrariesSubcommand(parts.slice(1), {
                        projectRoot: root,
                        onEvent: (parts[1] ?? "").toLowerCase() === "install" ? onEvent : undefined,
                    });
                    uiCtx?.ui?.setStatus?.(statusKey, undefined);
                    notify(out.message, "info");
                }
                catch {
                    uiCtx?.ui?.setStatus?.(statusKey, undefined);
                    notify(t("libraries.usage"), "info");
                }
                return;
            }
            // RF-BIN-CMD: `/polyrepl binaries install|status` — provision the Julia and
            // SBCL toolchains (or report their state). `install` is synchronous and
            // shows progress in the status bar; the automatic bootstrap stays active
            // unless POLYREPL_AUTOINSTALL_BINARIES=0.
            if ((parts[0] ?? "").toLowerCase() === "binaries") {
                const uiCtx = ctx;
                const statusKey = "polyrepl-binaries";
                const { handleBinariesSubcommand } = await import("../repl/toolchain-bootstrap.js");
                try {
                    const out = await handleBinariesSubcommand(parts.slice(1), {
                        projectRoot: ctx?.cwd ?? process.cwd(),
                        onProgress: (event) => {
                            const pct = event.fraction !== undefined ? ` ${(event.fraction * 100).toFixed(0)}%` : "";
                            uiCtx?.ui?.setStatus?.(statusKey, `${event.tool}: ${event.phase}${pct} — ${event.message}`);
                        },
                    });
                    uiCtx?.ui?.setStatus?.(statusKey, undefined);
                    notify(out.message, out.ok ? "info" : "warning");
                }
                catch {
                    uiCtx?.ui?.setStatus?.(statusKey, undefined);
                    notify(t("binaries.usage"), "info");
                }
                return;
            }
            // RF-SH-020: `/polyrepl unsafe` arms the ONE-SHOT explicit approval for
            // the next destructive SHELL turn (RF-184 freezes the consolidated tool
            // schema, so the confirmation rides the command surface instead). The
            // shell backend consumes and clears the flag on that turn.
            if ((parts[0] ?? "").toLowerCase() === "unsafe") {
                const unsafeRoot = ctx?.cwd ?? process.cwd();
                rememberUnsafeConfirm(unsafeRoot);
                notify(t("notice.unsafe.armed"), "warning");
                return;
            }
            // RF-630/633: the unsupervised learner toggle. The choice is persisted in
            // .agent/polyrepl-state.json and is effective on the very next polyrepl invocation.
            const learningCmd = parseLearningToggle(args ?? "");
            if (learningCmd.kind === "learning") {
                const learningRoot = ctx?.cwd ?? process.cwd();
                if (learningCmd.state === "on" || learningCmd.state === "off") {
                    rememberLearningActive(learningCmd.state === "on", learningRoot);
                }
                if (learningCmd.state === "top-k") {
                    const applied = rememberLearningKnob(TOP_K_KEY, learningCmd.value, learningRoot);
                    notify(t("learning.topK.set", { n: String(applied) }), "info");
                    return;
                }
                if (learningCmd.state === "min-samples") {
                    const applied = rememberLearningKnob(MIN_SAMPLES_KEY, learningCmd.value, learningRoot);
                    notify(t("learning.minSamples.set", { n: String(applied) }), "info");
                    return;
                }
                if (learningCmd.state === "weights") {
                    const w = rememberLearningWeights(learningCmd.weights, learningRoot);
                    notify(t("learning.weights.set", { score: String(w.score), throughput: String(w.throughput),
                        similarity: String(w.similarity) }), "info");
                    return;
                }
                if (learningCmd.state === "mode") {
                    const applied = rememberLearningMode(learningCmd.mode, learningRoot);
                    notify(t("learning.mode.set", { mode: applied }), "info");
                    return;
                }
                if (learningCmd.state === "invalid") {
                    notify(t("notice.learning.invalid"), "info");
                    return;
                }
                notify(recallLearningActive(learningRoot) ? t("notice.learning.on") : t("notice.learning.off"), "info");
                return;
            }
            // RF-NARR-REG (§5.4): `/polyrepl reflection on|off` — activate/deactivate the
            // [REFLECTION]/[REFLEXÃO] section for this project. OFF renders NO [REFLECTION]
            // section at all and stops the (environment, action, score) pair feed.
            const reflectionCmd = parseReflectionToggle(args ?? "");
            if (reflectionCmd.kind === "reflection") {
                const reflectionRoot = ctx?.cwd ?? process.cwd();
                if (reflectionCmd.state === "on" || reflectionCmd.state === "off") {
                    rememberReflectionActive(reflectionCmd.state === "on", reflectionRoot);
                    notify(reflectionCmd.state === "on" ? t("notice.reflection.on") : t("notice.reflection.off"), "info");
                    return;
                }
                if (reflectionCmd.state === "invalid") {
                    notify(t("notice.reflection.invalid"), "info");
                    return;
                }
                notify(recallReflectionActive(reflectionRoot) ? t("notice.reflection.on") : t("notice.reflection.off"), "info");
                return;
            }
            // RF-ASYNC-10 (PLAN_ASYNC_MODE §1): `/polyrepl async on|off`, born OFF.
            const asyncCmd = /^\s*async(\s|$)/i.test(args ?? "")
                ? (await import("../repl/async-mode.js")).parseAsyncToggle(args ?? "")
                : { kind: "none" };
            if (asyncCmd.kind === "async") {
                const { recallAsyncMode, rememberAsyncMode } = await import("../repl/async-mode.js");
                const asyncRoot = ctx?.cwd ?? process.cwd();
                if (asyncCmd.state === "invalid") {
                    notify(t("notice.async.invalid"), "info");
                    return;
                }
                if (asyncCmd.state !== "status")
                    rememberAsyncMode(asyncCmd.state === "on", asyncRoot);
                notify(recallAsyncMode(asyncRoot) ? t("notice.async.on") : t("notice.async.off"), "info");
                return;
            }
            // RF-SF-01..04: /polyrepl strict-follow [reflection|recommended_actions] on|off
            // hardens the closing notice of the [REFLECTION] and [RECOMMENDED_ACTIONS]
            // sections: the agent must then act on AT LEAST ONE item of the section.
            const strictCmd = parseStrictFollowToggle(args ?? "");
            if (strictCmd.kind === "strict-follow") {
                const strictRoot = ctx?.cwd ?? process.cwd();
                // RF-SF-10: the recommendations strictness is only meaningful while the
                // unsupervised learner is ON — with it off there is nothing to follow, so
                // the switch is REFUSED (and stays advisory until the learner is on).
                const learnerOn = recallLearningActive(strictRoot);
                const needsLearner = strictCmd.target === "recommended_actions"
                    || (strictCmd.target === "all" && strictCmd.state === "on");
                if (strictCmd.state === "on" && needsLearner && !learnerOn) {
                    if (strictCmd.target === "recommended_actions") {
                        notify(t("notice.strictFollow.learningRequired"), "info");
                        return;
                    }
                    // "all" with the learner off: the reflection switch still applies.
                    rememberStrictFollow("reflection", true, strictRoot);
                    notify(t("notice.strictFollow.onReflectionOnly"), "info");
                    return;
                }
                if (strictCmd.state === "on" || strictCmd.state === "off") {
                    rememberStrictFollow(strictCmd.target, strictCmd.state === "on", strictRoot);
                    notify(strictCmd.state === "on" ? t("notice.strictFollow.on") : t("notice.strictFollow.off"), "info");
                    return;
                }
                if (strictCmd.state === "invalid") {
                    notify(t("notice.strictFollow.invalid"), "info");
                    return;
                }
                // RF-SF-03: report BOTH layers. `effectiveStrictFollow` masks a switch that was
                // persisted while the learner was ON and then turned OFF, so the status would
                // hide the user's stored choice; the persisted state is the one on disk, the
                // effective one is what the next turn actually renders.
                const persistedStrict = recallStrictFollow(strictRoot);
                const effectiveStrict = effectiveStrictFollow(strictRoot);
                notify(t("notice.strictFollow.status", {
                    reflection: persistedStrict.reflection ? "on" : "off",
                    recommended_actions: persistedStrict.recommended_actions ? "on" : "off",
                    effective_recommended_actions: effectiveStrict.recommended_actions ? "on" : "off",
                }), "info");
                return;
            }
            const goalCmd = parseGoalCommand(args ?? "");
            if (goalCmd.kind === "goal") {
                const goalRoot = ctx?.cwd ?? process.cwd();
                // A command without a host session manager keeps the legacy slot, even
                // when an unrelated HC_TERMINAL_ID happens to be inherited by the process.
                const goalSession = ctx?.sessionManager;
                const goalAgentKey = resolveAgentKey({
                    sessionId: goalSession?.getSessionId?.(),
                    terminalId: goalSession ? process.env.HC_TERMINAL_ID : undefined,
                });
                if (goalCmd.state === "set") {
                    const checked = validateGoalText(goalCmd.text);
                    if (!checked.ok) {
                        notify(t("goal.invalid"), "warning");
                        return;
                    }
                    const criteria = ["objective satisfied: " + clipBytes(checked.value, 240)];
                    const goal = transitionGoal(null, {
                        type: "set", text: checked.value, origin: "explicit", criteria,
                        turnId: "cmd-" + Date.now(), at: new Date().toISOString(),
                    });
                    rememberGoal(goal, goalRoot, goalAgentKey);
                    appendGoalEvent(goalRoot, "goal_set", checked.value, { criteria: criteria.length, agentKey: goalAgentKey });
                    notify(t("goal.set", { text: checked.value }), "info");
                    return;
                }
                if (goalCmd.state === "clear") {
                    clearGoal(goalRoot, goalAgentKey);
                    appendGoalEvent(goalRoot, "goal_cleared", "", { agentKey: goalAgentKey });
                    notify(t("goal.clear"), "info");
                    return;
                }
                if (goalCmd.state === "invalid") {
                    notify(t("goal.invalid"), "warning");
                    return;
                }
                const active = recallGoal(goalRoot, goalAgentKey);
                notify(active ? t("goal.status", { text: active.text, criteria: active.criteria.join("; ") }) : t("goal.status_absent"), "info");
                return;
            }
            const capsCmd = parseCapabilitySubcommand(args ?? "");
            if (capsCmd.kind === "caps") {
                const index = buildCapabilityIndex({ packs: KNOWN_PACKS, locale: recallLocale() });
                notify(capsCmd.json ? JSON.stringify({ index }) : index, "info");
                return;
            }
            if (capsCmd.kind === "learn") {
                const storeDir = `${ctx?.cwd ?? process.cwd()}/.agent/learning`;
                notify(`learn sub=${capsCmd.sub}${capsCmd.arg ? ` arg=${capsCmd.arg}` : ""} store=${storeDir} ` +
                    `${fs.existsSync(storeDir) ? "present" : "absent"}`, "info");
                return;
            }
            // RF-NARR-PROBE-01: `/polyrepl probe narrative` — run the provider matrix
            // (P1..P8) once through the production path and write the report to
            // .agent/probe/<ts>.json. READ-ONLY for the learning lane: the pair index
            // is never touched.
            if (parts[0] === "probe") {
                if ((parts[1] ?? "").toLowerCase() !== "narrative") {
                    notify(t("usage.probe"), "warning");
                    return;
                }
                const probeRoot = ctx?.cwd ?? process.cwd();
                const registry = ctx?.modelRegistry;
                const model = ctx?.model;
                if (!registry || !model) {
                    notify(t("notice.probe.noModel"), "warning");
                    return;
                }
                try {
                    // RF-NARR-PROBE-01 (report written OUTSIDE the learning lane, .agent/probe/); RF-WASM-01: loaded on demand — the entry's static graph stays small.
                    const { buildProbePrompts, cheapestModelId, modelKeyOf, runHostNarrativeProbe, writeNarrativeProbeReport } = await import("../repl/narrative-probe.js");
                    const prompts = buildProbePrompts(probeRoot);
                    const available = registry.getAvailable?.() ?? [];
                    const activeModelId = modelKeyOf(model);
                    const cheapest = cheapestModelId(available.map((m) => ({
                        id: m.id,
                        provider: m.provider,
                        price: { input: m.cost?.input, output: m.cost?.output },
                    })), activeModelId);
                    const cheapestModel = cheapest
                        ? available.find((m) => modelKeyOf(m) === cheapest)
                        : undefined;
                    const report = await runHostNarrativeProbe({
                        registry,
                        model,
                        activeModelId,
                        cheapestModelId: cheapest,
                        ...(cheapestModel ? { cheapestModel } : {}),
                        prompts,
                    });
                    const file = writeNarrativeProbeReport(probeRoot, report);
                    notify(t("notice.probe.done", {
                        cells: String(report.cells.length),
                        file,
                        decision: report.decision.rationale,
                    }), "info");
                }
                catch (e) {
                    notify(`probe failed: ${e.message}`, "warning");
                }
                return;
            }
            // No arguments: render the MENU (RF-330) ONLY — bare /polyrepl is a pure
            // read-only status display (RF-906). It MUST NOT silently toggle either
            // builtin or extension tool families; the user's explicit
            //   /polyrepl builtin off | on
            //   /polyrepl extension off | on
            // are the sole writers of that state. The RF-12 invariant (builtins off by
            // default at every agent turn) is enforced by the session_start and
            // before_agent_start hooks in src/index.ts — the bare command does not need
            // to duplicate that responsibility. UX history: the prior code applied a
            // "deactivate everything except polyrepl" side-effect on bare invocation,
            // which silently undid explicit user choices like
            //   /polyrepl builtin off + /polyrepl extension off → [polyrepl]
            // followed by an innocent bare /polyrepl to view the menu. The user reported
            // this as "se eu colocar builtin off, extension é ativada e vice-versa"
            // (2026-09-05). Removing the side-effect is the fix.
            // RF-330-PANEL-8..10: bare `/polyrepl` (and `/polyrepl panel [<page>]`) opens the
            // interactive TUI panel when the host can render an overlay; every other mode keeps
            // the RF-330 text menu, so headless/print runs behave exactly as before.
            if (parts.length === 0 || (parts[0] ?? "").toLowerCase() === "panel") {
                const isPanel = parts.length > 0;
                const requested = isPanel ? (parts[1] ?? "").toLowerCase() : "";
                if (requested && !POLYREPL_PANEL_TABS.includes(requested)) {
                    notify(t("usage.panel"), "warning");
                    return;
                }
                const panelRoot = ctx?.cwd ?? process.cwd();
                if (shouldOpenPolyreplPanel(ctx)) {
                    const opened = await showPolyreplPanel(api, ctx, requested || POLYREPL_PANEL_TABS[0], {
                        projectRoot: panelRoot,
                    });
                    if (opened)
                        return;
                }
                notify(buildMenu(api), "info");
                return;
            }
            // RF-322/RF-323/RF-327: language subdomain — list or switch.
            if (parts[0] === "language") {
                try {
                    const r = parts[1] === undefined ? handleLanguageList() : handleLanguageSwitch(parts[1]);
                    // RF-327: invalid locale id (no changed) => warning; valid (changed OR
                    // already-active idempotent no-op) => info.
                    notify(r.message, r.changed ? "info" : (r.level ?? "warning"));
                }
                catch (e) {
                    notify(e.message, "warning");
                }
                return;
            }
            // RF-189: bare on|off|activate|deactivate subdomain (tool activation toggle).
            // RF-911: /polyrepl on/off is PURELY orthogonal — only the polyrepl tool's
            // own presence in the active set changes. The cross-family side effects
            // (RF-12 invariant, L3 lockout prevention) live in `applyToolActivationGuard`
            // which is the per-turn hook. The slash command just does what the user asked.
            if (parts[0] === "on" || parts[0] === "off" || parts[0] === "activate" || parts[0] === "deactivate") {
                try {
                    // RF-TOGGLE-IMMEDIATE: thread ctx.cwd so the persisted flag is read
                    // and written in the SAME project root the per-turn guard uses.
                    const toolRoot = ctx?.cwd ?? process.cwd();
                    const r = handleToolActivationSubcommand(parts, api, toolRoot);
                    if (!r)
                        throw Object.assign(new Error(t("usage.unknown")), { usage: true });
                    // RF-TOGGLE-IMMEDIATE: apply the guard in the SAME frame as the
                    // toggle so the effect (L3 lockout prevention on `off`; the user's
                    // explicit builtin/extension preferences on `on`) is visible before
                    // the next agent turn starts.
                    if (r.changed) {
                        // jev D19(A): an explicit /polyrepl off must stick (RF-911a) —
                        // never re-add polyrepl here. The L3 re-add + notice live in
                        // before_agent_start (src/index.ts), which keeps the default.
                        applyToolActivationGuard(api, toolRoot, { allowLockoutReadd: false });
                    }
                    notify(r.message, r.changed ? "info" : "info");
                }
                catch (e) {
                    notify(e.message, "warning");
                }
                return;
            }
            // RF-100..RF-105/RF-335/RF-790..793: REPL subdomain (lua|python|js, auto-exclusive).
            // RF-100..RF-105/RF-335/RF-790..793: REPL subdomain (lua|python|js).
            // Auto-exclusive: turning <lang> on/off switches to the 3-way complement.
            // RF-794: "javascript" alias for "js" — handleReplSubcommand maps the alias.
            if (parts[0] === "lua" || parts[0] === "python" || parts[0] === "js" || parts[0] === "javascript" || parts[0] === "julia" || parts[0] === "lisp" || parts[0] === "shell" || parts[0] === "bash" || parts[0] === "sh") {
                try {
                    const projectRoot = ctx?.cwd ?? process.cwd();
                    const r = handleReplSubcommand(parts, api, projectRoot);
                    if (!r)
                        throw Object.assign(new Error(t("repl.usage")), { usage: true });
                    notify(`${r.message}`, "info");
                }
                catch (e) {
                    notify(e.message, "warning");
                }
                return;
            }
            // RF-120..RF-122: extension subdomain (singular "extension" per user spec).
            if (parts[0] === "extension") {
                try {
                    // RF-TOGGLE-IMMEDIATE: persist the user's explicit preference so the
                    // per-turn guard honors it instead of overwriting it on every turn.
                    const projectRootForBuiltin = ctx?.cwd ?? process.cwd();
                    const wantExt = parts[1] === "activate" || parts[1] === "on";
                    rememberExtensionUserPref(wantExt, projectRootForBuiltin);
                    const extResult = handleExtensionSubcommand(parts, api) ?? {
                        changed: false,
                        message: t("usage.unknown"),
                    };
                    notify(extResult.message, extResult.changed ? "info" : "warning");
                }
                catch (e) {
                    notify(e.message, "warning");
                }
                return;
            }
            // RF-TOOLS-01..13: aggregate tools toggle — builtin + extension at once.
            if (parts[0] === "tools") {
                try {
                    const projectRootForTools = ctx?.cwd ?? process.cwd();
                    const toolsResult = handleToolsSubcommand(parts, api, projectRootForTools);
                    notify(toolsResult.message, toolsResult.changed ? "info" : "warning");
                }
                catch (err) {
                    notify(err.message, "warning");
                }
                return;
            }
            // RF-110..RF-112: builtin subdomain (with on/off aliases).
            if (parts[0] !== "builtin" ||
                (parts[1] !== "activate" &&
                    parts[1] !== "on" &&
                    parts[1] !== "deactivate" &&
                    parts[1] !== "off")) {
                notify(t("usage.unknown"), "warning");
                return;
            }
            const projectRootForBuiltin = ctx?.cwd ?? process.cwd();
            // RF-TOGGLE-IMMEDIATE: persist the user's explicit preference so the per-turn
            // guard (applyToolActivationGuard in before_agent_start + builtinGuard)
            // honors it instead of overwriting it on every turn.
            const wantBuiltin = parts[1] === "activate" || parts[1] === "on";
            rememberBuiltinUserPref(wantBuiltin, projectRootForBuiltin);
            const result = wantBuiltin
                ? activateBuiltins(api)
                : deactivateBuiltins(api);
            notify(result.message, result.changed ? "info" : "warning");
        },
    });
}
// =============================================================================
// RF-12: per-turn guard injected by the factory — applies `deactivate` on every
// turn. Set once at session_start and fired on every `before_agent_start` (and,
// for parity with the docs, by each backend tool through runBuiltinGuard).
// The implementation lives in the dependency-free ./repl/builtin-guard.js so
// tool modules can call it without an import cycle.
// =============================================================================
export { getBuiltinGuard, runBuiltinGuard, setBuiltinGuard, } from "../repl/builtin-guard.js";
