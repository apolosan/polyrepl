// RF-28/RF-29/RF-30/RNF-07: toggle de tools de OUTRAS extensions/MCP via /luarepl extensions.
// Espelha builtin-toggle.ts: SEM estado em closure — deriva sempre de
// getActiveTools+getAllTools (idempotente e à prova de /reload).
// Classificação (evidência SDK v0.84.3):
//   - builtins:  sourceInfo.source === "builtin"            (agent-session.js L2050)
//   - extensões: qualquer outro source ("local", pacote...) (loader.js L447)
// Anti-lockout (RF-30): a própria tool `luarepl` nunca é alvo.
import type { BuiltinToggleApi, ToggleResult } from "./builtin-toggle.js";

/** Tools protegidas do toggle de extensions — lockout impediria o próprio controle. */
const PROTECTED = new Set(["luarepl"]);

function otherExtensionNames(api: BuiltinToggleApi): Set<string> {
  return new Set(
    api
      .getAllTools()
      .filter((t) => t.sourceInfo?.source !== "builtin" && !PROTECTED.has(t.name))
      .map((t) => t.name),
  );
}

/** RF-28: remove tools de outras extensions/MCP das ativas; luarepl e builtins ficam. */
export function deactivateExtensions(api: BuiltinToggleApi): ToggleResult {
  const targets = otherExtensionNames(api);
  const active = api.getActiveTools();
  const next = active.filter((n) => !targets.has(n));
  if (next.length === active.length) {
    return { changed: false, message: "luarepl extensions: nada a desativar — todas já inativas." };
  }
  api.setActiveTools(next);
  const removed = active.length - next.length;
  return {
    changed: true,
    message: `luarepl extensions: ${removed} tool(s) de outras extensions DESATIVADA(S); ${next.length} ativa(s) (luarepl + builtins).`,
  };
}

/** RF-29: une as tools das outras extensions de volta às ativas, preservando a seleção atual. */
export function activateExtensions(api: BuiltinToggleApi): ToggleResult {
  const targets = otherExtensionNames(api);
  const active = new Set(api.getActiveTools());
  const missing = [...targets].filter((n) => !active.has(n));
  if (missing.length === 0) {
    return { changed: false, message: "luarepl extensions: nada a restaurar — todas já ativas." };
  }
  const next = [...active, ...missing];
  api.setActiveTools(next);
  return {
    changed: true,
    message: `luarepl extensions: ${missing.length} tool(s) de outras extensions RESTAURADA(S); ${next.length} ativa(s) no total.`,
  };
}

const EXT_USAGE =
  "uso: /luarepl extensions activate|deactivate (ativa/restaura ou desativa as tools de OUTRAS extensions/MCP; luarepl e builtins não são afetados)";

/**
 * Roteia o subcomando `extensions` dentro do comando /luarepl.
 * Retorna null se args não pertencer a este domínio (caller decide o fallback).
 * Lança erro com mensagem de uso para ação inválida (args incorretos).
 */
export function handleExtensionSubcommand(
  parts: string[],
  api: BuiltinToggleApi,
): ToggleResult | null {
  if (parts[0] !== "extensions") return null;
  if (parts[1] !== "activate" && parts[1] !== "deactivate") {
    throw Object.assign(new Error(EXT_USAGE), { usage: true });
  }
  return parts[1] === "deactivate"
    ? deactivateExtensions(api)
    : activateExtensions(api);
}
