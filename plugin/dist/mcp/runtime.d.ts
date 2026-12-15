import type { ToolLoopHooks } from "../rlm/backend.js";
import { McpManager } from "./manager.js";
/** RF-NMCP-013: `POLYREPL_MCP=0` disables the whole native layer. */
export declare function isMcpEnabled(env?: Record<string, string | undefined>): boolean;
export declare function getMcpManager(projectRoot: string): McpManager;
/** Test isolation: drop every manager (closes nothing by itself). */
export declare function resetMcpManagersForTests(): void;
export declare function shutdownMcpManagers(): Promise<void>;
/** Default per-turn cap of native MCP calls issued by sub-LLMs. */
export declare const DEFAULT_MAX_MCP_CALLS_PER_TURN = 1;
/**
 * RF-NMCP-008/009 + RNF-NMCP-006: tool hooks for the sub-LLM backend.
 * Returns undefined when the layer is disabled so `createHostRegistryBackend`
 * keeps its legacy shape (no tools declared, no extra round trips).
 */
export declare function buildSubLlmToolHooks(projectRoot: string, opts?: {
    manager?: McpManager;
}): ToolLoopHooks | undefined;
/**
 * RF-NMCP-010: render the one-shot [MCP] section for a turn, or undefined when
 * the gate is closed / the layer is disabled. Hidden servers never leak.
 */
export declare function mcpSectionForTurn(projectRoot: string): string | undefined;
/** Re-arm the [MCP] gate on session boundaries (mirrors the [HELPERS] gate). */
export declare function rearmMcpSection(): void;
