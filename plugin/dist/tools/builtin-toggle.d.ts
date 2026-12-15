import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export interface BuiltinToggleApi {
    getActiveTools(): string[];
    getAllTools(): Array<{
        name: string;
        sourceInfo?: {
            source?: string;
        };
    }>;
    setActiveTools(names: string[]): void;
}
export interface ToggleResult {
    changed: boolean;
    message: string;
    /** RF-327: notify level override — undefined defers to the handler default. */
    level?: "info" | "warning";
}
/**
 * TOOLSURF-F06: subdomains the router handles but the menu intentionally does
 * NOT advertise. `caps` / `learn` are RF-510 read-only diagnostics (no state
 * write); they stay discoverable through this export instead of the menu.
 */
export declare const HIDDEN_POLYREPL_SUBDOMAINS: ReadonlyArray<string>;
export { handleToolActivationSubcommand } from "./repl-toggle.js";
export { handleExtensionSubcommand } from "./extension-toggle.js";
/** RF-110: remove built-ins from the active set; extensions/MCP/polyrepl stay. */
export declare function deactivateBuiltins(api: BuiltinToggleApi): ToggleResult;
export declare function applyToolActivationGuard(api: BuiltinToggleApi, projectRoot?: string, opts?: {
    /**
     * RF-12 boundary mode: ignore `/polyrepl builtin on` and force the shipped
     * default (builtins off) at the start of a session. The explicit opt-in is
     * still honoured by the per-turn hooks (before_agent_start / builtinGuard),
     * so `builtin on` persists for the rest of the session but a restart starts
     * from the product default.
     */
    ignoreBuiltinOptIn?: boolean;
    /**
     * jev D19(A): the slash-command path passes `false` so an explicit
     * `/polyrepl off` sticks (RF-911a) — the handler never re-adds polyrepl.
     * Per-turn hooks leave the default `true` so the L3 lockout invariant
     * (re-add + notice when the set would be empty) still holds there.
     */
    allowLockoutReadd?: boolean;
}): string | undefined;
export declare function polyreplToolCallGate(toolName: string | undefined, projectRoot?: string): {
    block: true;
    reason: string;
} | undefined;
export declare function buildMenu(api: BuiltinToggleApi, projectRoot?: string): string;
/** Registers the /polyrepl command. */
export declare function registerPolyreplCommand(api: ExtensionAPI): void;
export { getBuiltinGuard, runBuiltinGuard, setBuiltinGuard, type BuiltinGuardFn, } from "../repl/builtin-guard.js";
