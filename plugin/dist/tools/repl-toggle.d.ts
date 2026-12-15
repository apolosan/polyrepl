import type { BuiltinToggleApi } from "./builtin-toggle.js";
export type ReplLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
export declare const REPL_TOOL_NAME: Record<ReplLanguage, string>;
/**
 * The default REPL language on first boot / fresh install.
 *
 * User decision 2026-11-20: the shipped default is **lua** on every platform (supersedes
 * RF-NARR-REG's js default of 2026-11-03, itself superseding RF-140). Every other backend
 * stays reachable with `/polyrepl <lang> on`.
 */
export declare const DEFAULT_REPL: ReplLanguage;
/** RF-185: the auto-exclusive complement of each language. */
export declare const COMPLEMENT_REPL: Record<ReplLanguage, ReplLanguage>;
export interface ReplToggleResult {
    changed: boolean;
    message: string;
    activeRepl?: ReplLanguage;
}
/**
 * RF-99/RF-185: activate the chosen REPL language. The toggle persists the
 * language hint via rememberLanguage() and ensures `polyrepl` is in the active
 * set. The message is rendered in the ACTIVE locale so the user reads about
 * the switch in their own language; the builtin-toggle handler prefixes the
 * tag [LUAREPL]/[PYREPL] (RF-335).
 */
export declare function activateRepl(api: BuiltinToggleApi, lang: ReplLanguage, projectRoot?: string): ReplToggleResult;
/**
 * RF-140/RF-186: session_start boot helper. Idempotent.
 *  - polyrepl tool active   → no-op: the persisted hint (user's explicit
 *                             choice) is PRESERVED — session_start never
 *                             rewrites it (RF-186).
 *  - polyrepl tool inactive → activate the default (SHREPL on Linux; see
 *                             DEFAULT_REPL) and bootstrap the hint (RF-140).
 */
export declare function ensureDefaultRepl(api: BuiltinToggleApi): ReplToggleResult;
export declare function handleReplSubcommand(parts: string[], api: BuiltinToggleApi, projectRoot?: string): ReplToggleResult | null;
export declare function handleToolActivationSubcommand(parts: string[], api: BuiltinToggleApi, projectRoot?: string): ReplToggleResult | null;
