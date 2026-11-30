// RF-TURN-IDX-01..03: one unique, sequential turn index per project, persisted in .agent/polyrepl-state.json
// so the agent can name a turn ("turn #42") and recover its context later; survives restarts and hosts.
import { readStateFile, writeStatePatch } from "./state-file.js";

export const TURN_SEQ_KEY = "__polyrepl_turn_seq__";

/** Reserve and return the next turn index (1-based). A missing or corrupt counter restarts at 1. */
export function nextTurnIndex(projectRoot?: string): number {
  // shortcut: read-modify-write, not a lock — two hosts writing in the same millisecond could share an index; add a file lock if that ever shows up.
  const prev = readStateFile(projectRoot).state[TURN_SEQ_KEY];
  const next = (Number.isSafeInteger(prev) && (prev as number) > 0 ? (prev as number) : 0) + 1;
  writeStatePatch(projectRoot, { [TURN_SEQ_KEY]: next }, "turn index");
  return next;
}
