import type { BuiltinToggleApi, ToggleResult } from "./builtin-toggle.js";
/** RF-120: remove tools from other extensions/MCP from the active set; polyrepl tools + built-ins stay. */
export declare function deactivateExtensions(api: BuiltinToggleApi): ToggleResult;
/** RF-121: re-add the other-extension tools to the active set, preserving the current selection. */
export declare function activateExtensions(api: BuiltinToggleApi): ToggleResult;
/**
 * Routes the `extension` subcommand inside the /polyrepl command (singular per user spec).
 * Returns null if args do not belong to this domain (the caller decides fallback).
 * Throws with a usage message for invalid action (wrong args).
 */
export declare function handleExtensionSubcommand(parts: string[], api: BuiltinToggleApi): ToggleResult | null;
