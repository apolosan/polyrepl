/** Persisted key in `.agent/polyrepl-state.json`. */
export declare const SHELL_UNSAFE_CONFIRM_KEY = "__polyrepl_unsafe_confirm__";
/** Arm the one-shot approval for the NEXT shell turn. */
export declare function rememberUnsafeConfirm(projectRoot?: string): void;
/** Read the armed flag without consuming it. */
export declare function recallUnsafeConfirm(projectRoot?: string): boolean;
/**
 * Consume the one-shot approval: returns true at most once per arming, then
 * clears the flag (even if the turn later fails — approval is per attempt).
 */
export declare function consumeUnsafeConfirm(projectRoot?: string): boolean;
