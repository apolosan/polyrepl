/** RF-189: persisted "is the polyrepl tool currently active?" flag. */
export declare const TOOL_ACTIVE_KEY = "__polyrepl_tool_active__";
/** RF-189: persist the tool active flag, preserving sibling state keys. */
export declare function rememberToolActive(active: boolean, projectRoot?: string): void;
/**
 * RF-189: read the flag. Absent file, unreadable file and absent key all mean
 * ACTIVE — an explicit `false` is the only off signal, including for the L3
 * lockout guard, which must not mutate user intent.
 */
export declare function recallToolActive(projectRoot?: string): boolean;
export declare const GOAL_OFF_NOTICE = "polyrepl is off \u2014 GOAL processing skipped";
/** True only when the user has not explicitly deactivated the polyrepl tool. */
export declare function isPolyreplActive(projectRoot?: string): boolean;
