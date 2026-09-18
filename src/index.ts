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
import { t } from "./i18n/index.js";
import {
  activateBuiltins,
  deactivateBuiltins,
  handleExtensionSubcommand,
  registerPolyreplCommand,
  setBuiltinGuard,
} from "./tools/builtin-toggle.js";
import { runLearningHook } from "./repl/session-hooks.js";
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
  pi.on("session_start", async () => {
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
  });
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

}
