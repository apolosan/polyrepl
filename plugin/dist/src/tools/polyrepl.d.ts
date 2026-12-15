import type { AgentToolResult, Theme, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { Type } from "typebox";
export { recallToolActive, rememberToolActive } from "../repl/tool-active-state.js";
export { setHelpersSectionVisible, consumeHelpersSection, } from "../repl/helper-catalog.js";
export type PolyreplLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
/** RF-CACHE: test isolation helper — clears the entire cache. */
export declare function resetLiveLanguageForTests(): void;
/** Persist the language hint. Returns true when the switch also turned async mode off (RF-ASYNC-16). */
export declare function rememberLanguage(language: PolyreplLanguage, projectRoot?: string): boolean;
/** RF-SH-005: read the persisted shell opt-in flag (absent → false). */
export declare function recallShellActive(projectRoot?: string): boolean;
export declare function recallLanguage(projectRoot?: string): PolyreplLanguage | null;
/** RF-309: test isolation helper -- clears the entire intelligence v1 cache. */
export declare function resetLiveIntelligenceV1ForTests(): void;
/**
 * RF-309: persist the intelligence v1 flag. Writes to
 * `.agent/polyrepl-state.json`, preserving other keys (e.g. the language hint
 * from `rememberLanguage` and the UI locale from RF-I18N-EXC). Visible errors
 * (RF-188 contract: never silently swallow).
 */
export declare function rememberIntelligenceV1(active: boolean, projectRoot?: string): void;
/**
 * RF-309: read the persisted intelligence v1 flag. Defaults to `false` (the
 * intelligence layer ships disabled-by-default per the rollout plan) when the
 * file is missing, unreadable, or the key is absent. The L3 kill-switch guard
 * in `src/index.ts` is independent of this flag and MUST NOT fire by default.
 */
export declare function recallIntelligenceV1(projectRoot?: string): boolean;
export declare function rememberBuiltinUserPref(active: boolean, projectRoot?: string): void;
export declare function rememberExtensionUserPref(active: boolean, projectRoot?: string): void;
/**
 * RF-TOGGLE-IMMEDIATE: read the user's explicit preference for builtins.
 * Returns `null` when the user has not yet toggled (or the file is missing/
 * unreadable) so the caller can apply the RF-12 invariant default.
 */
export declare function recallBuiltinUserPref(projectRoot?: string): boolean | null;
/** RF-TOGGLE-IMMEDIATE: read the user's explicit preference for extensions. */
export declare function recallExtensionUserPref(projectRoot?: string): boolean | null;
/** RF-99: the SINGLE tool registered with pi. One tool, two backends. */
export declare const polyreplTool: {
    name: string;
    label: string;
    readonly description: string;
    readonly promptGuidelines: string[];
    parameters: Type.TObject<{
        code: Type.TString;
        memory_query: Type.TOptional<Type.TString>;
        timeout_ms: Type.TOptional<Type.TInteger>;
    }>;
    execute(_toolCallId: string, params: {
        code: string;
        timeout_ms?: number;
        memory_query?: string;
    }, signal?: AbortSignal, _onUpdate?: unknown, ctx?: {
        cwd?: string;
        sessionManager?: {
            getSessionId?: () => unknown;
        };
        /** Tools the host lets a tool call (RF-1104: the only discovery source). */
        tools?: ReadonlyArray<{
            name: string;
        }>;
        /** The host's full registry when it exposes one (RF-ANY-06: family hints). */
        getAllTools?: () => ReadonlyArray<{
            name: string;
            sourceInfo?: {
                source?: string;
            };
        }>;
        /** Run another tool through the host pipeline (RF-1103). */
        executeTool?: (name: string, args: unknown, options?: {
            signal?: AbortSignal;
        }) => Promise<{
            result?: {
                content?: ReadonlyArray<{
                    type?: string;
                    text?: string;
                }>;
            };
            isError?: boolean;
        }>;
    }): Promise<{
        content: Array<{
            type: "text";
            text: string;
        }>;
        details: Record<string, unknown>;
    }>;
    renderCall(_args: {
        code?: string;
        language?: PolyreplLanguage;
    }, _theme: Theme): Component;
    renderResult(result: AgentToolResult<Record<string, unknown>>, options: ToolRenderResultOptions | undefined, _theme: Theme): Component;
};
export declare const POLYREPL_VERSION: string;
