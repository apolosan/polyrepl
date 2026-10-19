// src/mcp/catalog.ts
//
// RF-NMCP-010: the one-shot [MCP] envelope section + its session gate.
//
// Mirrors the RF-67 [HELPERS] gate (src/repl/helpers-gate.ts): armed at module
// load and re-armed by the host on session_start / session_compact, consumed
// by the first turn that renders it. Content is data-driven (server names,
// transports, tool counts, states) so the agent learns the call convention
// without an extra round trip.

import { t } from "../i18n/index.js";
import type { LocaleId } from "../i18n/index.js";
import type { McpServerStatus } from "./manager.js";

let sectionVisible = true;

/** Re-arm (true) or disarm (false) the one-shot [MCP] section. */
export function setMcpSectionVisible(visible: boolean): void {
  sectionVisible = visible;
}

/** Consume the gate: true exactly once per session. */
export function consumeMcpSection(): boolean {
  if (!sectionVisible) return false;
  sectionVisible = false;
  return true;
}

/** Test isolation helper. */
export function resetMcpSectionForTests(): void {
  sectionVisible = true;
}

function stateTag(status: McpServerStatus): string {
  if (!status.enabled) return t("mcp.section.state.off");
  if (status.needsAuth) return t("mcp.section.state.auth");
  if (status.directTools) return t("mcp.section.state.direct");
  return "";
}

/**
 * Render the [MCP] body. Hidden servers are omitted; disabled and needs-auth
 * servers stay visible so the agent can explain why a server is unreachable.
 */
/** RF-NMCP-019: max tool names rendered per server (envelope budget). */
export const MAX_TOOLS_PER_SERVER = 8;

export function renderMcpSection(
  statuses: readonly McpServerStatus[],
  locale?: LocaleId,
  toolsByServer?: ReadonlyMap<string, readonly string[]>,
): string {
  const visible = statuses.filter((s) => !s.hidden);
  if (visible.length === 0) return t("mcp.section.empty", undefined, locale);
  const header = t("mcp.section.header", { count: visible.length }, locale);
  const hint = t("mcp.section.hint", undefined, locale);
  const lines = visible.map((status) => {
    const tag = stateTag(status);
    const suffix = tag ? ` [${tag}]` : "";
    const names = toolsByServer?.get(status.name) ?? [];
    const shown = names.slice(0, MAX_TOOLS_PER_SERVER);
    const more = names.length > shown.length ? ", …" : "";
    const list = shown.length > 0 ? `: ${shown.join(", ")}${more}` : "";
    return `- ${status.name} (${status.transport}, tools=${status.toolCount})${list}${suffix}`;
  });
  return [header, hint, ...lines].join("\n");
}
