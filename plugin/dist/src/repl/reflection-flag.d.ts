/** Reserved key inside `.agent/polyrepl-state.json`. */
export declare const REFLECTION_ACTIVE_KEY = "__polyrepl_reflection_active__";
/** State file shared with the language hint, the learner flag and the strict-follow switches. */
export type ReflectionToggle = {
    kind: "reflection";
    state: "on" | "off" | "status" | "invalid";
} | {
    kind: "none";
};
/**
 * Pure router for the `reflection` subdomain: `on`, `off`, bare (=status). Anything else
 * that starts with `reflection` is reported as invalid — never silently toggled. Any other
 * subdomain returns `none` so the existing command paths stay untouched.
 */
export declare function parseReflectionToggle(raw: string | undefined): ReflectionToggle;
/** Persist the flag, preserving every other key. Errors are visible (RF-188 contract). */
export declare function rememberReflectionActive(active: boolean, projectRoot?: string): void;
/**
 * Read the flag. Defaults to `true` (the reflection section is ON) when the file is
 * missing, unreadable, the key is absent or its value is not the boolean `true` — the
 * section is part of the shipped envelope, so a broken state file must not silence it.
 */
export declare function recallReflectionActive(projectRoot?: string): boolean;
