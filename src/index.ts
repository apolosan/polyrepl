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
import {
  deactivateBuiltins,
  registerPolyreplCommand,
  setBuiltinGuard,
} from "./tools/builtin-toggle.js";
import {
  polyreplTool,
  setHelpersSectionVisible as setPolyreplHelpersVisible,
} from "./tools/polyrepl.js";
import { ensureDefaultRepl } from "./tools/repl-toggle.js";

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
  });

  // Idempotent reinforcement: defaults can re-activate built-ins AFTER session_start;
  // before EVERY agent turn we guarantee the product state.
  pi.on("before_agent_start", async () => {
    deactivateBuiltins(pi);
  });

  // RF-67: /compact and auto-compaction reset the model context — re-arm the
  // one-shot [HELPERS] section so the catalog is offered again.
  pi.on("session_compact", async () => {
    setPolyreplHelpersVisible(true);
  });

  // RF-100..RF-122: /polyrepl builtin|extension|lua|python activate|on|deactivate|off
  registerPolyreplCommand(pi);
}
