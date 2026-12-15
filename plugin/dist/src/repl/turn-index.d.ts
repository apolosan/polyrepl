export declare const TURN_SEQ_KEY = "__polyrepl_turn_seq__";
/** Reserve and return the next turn index (1-based). A missing or corrupt counter restarts at 1. */
export declare function nextTurnIndex(projectRoot?: string): number;
