import type { LocaleId } from "../i18n/index.js";
import type { McpServerStatus } from "./manager.js";
/** Re-arm (true) or disarm (false) the one-shot [MCP] section. */
export declare function setMcpSectionVisible(visible: boolean): void;
/** Consume the gate: true exactly once per session. */
export declare function consumeMcpSection(): boolean;
/** Test isolation helper. */
export declare function resetMcpSectionForTests(): void;
export declare function renderMcpSection(statuses: readonly McpServerStatus[], locale?: LocaleId, toolsByServer?: ReadonlyMap<string, readonly string[]>): string;
