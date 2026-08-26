// RF-10/RF-11/RF-12/RNF-07: toggle de tools built-in do pi via comando /luarepl.
// SEM estado em closure: modo deriva sempre de getActiveTools+getAllTools
// (idempotente e à prova de /reload). COMANDO ≠ TOOL `luarepl`.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface BuiltinToggleApi {
  getActiveTools(): string[];
  getAllTools(): Array<{ name: string; sourceInfo?: { source?: string } }>;
  setActiveTools(names: string[]): void;
}

export interface ToggleResult {
  changed: boolean;
  message: string;
}

function builtinNames(api: BuiltinToggleApi): Set<string> {
  return new Set(
    api
      .getAllTools()
      .filter((t) => t.sourceInfo?.source === "builtin")
      .map((t) => t.name),
  );
}

/** RF-10: remove builtins das ativas; extensions/MCP/luarepl ficam. */
export function deactivateBuiltins(api: BuiltinToggleApi): ToggleResult {
  const builtins = builtinNames(api);
  const active = api.getActiveTools();
  const next = active.filter((n) => !builtins.has(n));
  if (next.length === active.length) {
    return { changed: false, message: "luarepl builtin: já desativadas — nada a fazer." };
  }
  api.setActiveTools(next);
  const removed = active.length - next.length;
  return {
    changed: true,
    message: `luarepl builtin: ${removed} tool(s) built-in DESATIVADA(S); ${next.length} ativa(s) (luarepl + extensions/MCP).`,
  };
}

/** RF-11: une builtins de volta às ativas, preservando seleção atual. */
export function activateBuiltins(api: BuiltinToggleApi): ToggleResult {
  const builtins = builtinNames(api);
  const active = new Set(api.getActiveTools());
  const missing = [...builtins].filter((n) => !active.has(n));
  if (missing.length === 0) {
    return { changed: false, message: "luarepl builtin: nada a restaurar — todas já ativas." };
  }
  const next = [...active, ...missing];
  api.setActiveTools(next);
  return {
    changed: true,
    message: `luarepl builtin: ${missing.length} tool(s) built-in RESTAURADA(S); ${next.length} ativa(s) no total.`,
  };
}

const USAGE =
  "uso: /luarepl builtin activate|deactivate (ativa/restaura ou desativa as tools built-in do pi)";

/** Registra o comando /luarepl (COMANDO — não confundir com a tool `luarepl`). */
export function registerBuiltinToggleCommand(
  api: Pick<ExtensionAPI, "registerCommand"> & BuiltinToggleApi,
): void {
  api.registerCommand("luarepl", {
    description:
      "Controla tools built-in do pi: '/luarepl builtin deactivate' deixa somente luarepl (+extensions/MCP); 'activate' restaura.",
    handler: async (args, ctx) => {
      const parts = (args ?? "").trim().split(/\s+/).filter(Boolean);
      const notify = (msg: string, level?: string): void => {
        (ctx as { ui?: { notify(m: string, l?: string): void } } | undefined)?.ui?.notify(msg, level);
      };
      if (parts[0] !== "builtin" || (parts[1] !== "activate" && parts[1] !== "deactivate")) {
        notify(USAGE, "warning");
        return;
      }
      const result =
        parts[1] === "deactivate" ? deactivateBuiltins(api) : activateBuiltins(api);
      notify(result.message, result.changed ? "info" : "warning");
    },
  });
}
