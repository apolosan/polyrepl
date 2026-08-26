// RF-10/RF-11/RF-12/RNF-07: toggle de tools built-in do pi via comando /luarepl.
// RF-28/RF-29/RF-30: domínio adicional `extensions` (tools de outras extensions/MCP),
// delegado a extension-toggle.ts. SEM estado em closure: modo deriva sempre de
// getActiveTools+getAllTools (idempotente e à prova de /reload). COMANDO ≠ TOOL `luarepl`.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { handleExtensionSubcommand } from "./extension-toggle.js";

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
  "uso: /luarepl builtin activate|deactivate | /luarepl extensions activate|deactivate";

const HELP = [
  "luarepl — gerenciador de tools do pi coding agent",
  "",
  "Uso:",
  "  /luarepl                          Mostra esta ajuda + desativa builtins e extensions",
  "  /luarepl builtin activate         Restaura tools built-in do pi",
  "  /luarepl builtin deactivate       Remove tools built-in (extensions + luarepl ficam)",
  "  /luarepl extensions activate      Restaura tools de outras extensions/MCP",
  "  /luarepl extensions deactivate    Remove tools de outras extensions/MCP (luarepl fica)",
  "",
  "Comportamento padrão (sem argumentos):",
  "  Desativa builtins + extensions — apenas a tool luarepl permanece ativa.",
  "",
  "A tool luarepl NUNCA é afetada por estes comandos.",
].join("\n");

/** Registra o comando /luarepl (COMANDO — não confundir com a tool `luarepl`). */
export function registerBuiltinToggleCommand(api: ExtensionAPI): void {
  api.registerCommand("luarepl", {
    description:
      "Controla tools do pi: '/luarepl builtin deactivate|activate' (tools built-in) ou '/luarepl extensions deactivate|activate' (tools de OUTRAS extensions/MCP; a tool luarepl é preservada).",
    handler: async (args, ctx) => {
      const parts = (args ?? "").trim().split(/\s+/).filter(Boolean);
      const notify = (msg: string, level?: string): void => {
        (ctx as { ui?: { notify(m: string, l?: string): void } } | undefined)?.ui?.notify(msg, level);
      };
      // Sem argumentos: help + defaults (RF-30: deactivate builtins + extensions)
      if (parts.length === 0) {
        notify(HELP, "info");
        const builtinResult = deactivateBuiltins(api);
        const extResult = handleExtensionSubcommand(["extensions", "deactivate"], api);
        const msgs = [builtinResult.message];
        if (extResult) msgs.push(extResult.message);
        notify(msgs.join("\n"), "info");
        return;
      }
      // RF-28/29/30: domínio "extensions" roteado para extension-toggle.
      if (parts[0] === "extensions") {
        try {
          // dominio ja filtrado acima; ?? cobre o tipo (null so ocorre fora de "extensions")
          const extResult = handleExtensionSubcommand(parts, api) ?? {
            changed: false,
            message: "uso: /luarepl extensions activate|deactivate",
          };
          notify(extResult.message, extResult.changed ? "info" : "warning");
        } catch (e) {
          notify((e as Error).message, "warning");
        }
        return;
      }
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