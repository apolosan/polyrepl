// src/repl/strict-follow-flag.ts
//
// RF-SF-01..04 / RF-SF-07: the /polyrepl strict-follow mode.
//
// The mode hardens the CLOSING NOTICE of two envelope sections:
//
//   strict-follow reflection on           -> [REFLECTION] closes with a MANDATORY notice
//   strict-follow recommended_actions on  -> [RECOMMENDED_ACTIONS] closes with a MANDATORY notice
//   strict-follow on|off                  -> both switches at once
//
// The state lives in .agent/polyrepl-state.json — the SAME file that holds the
// language hint, the learner flag and the reflection flag. Every writer merges
// (sibling keys are preserved); the reader fails SAFE (both switches OFF, the
// shipped advisory behaviour) so a corrupt file can never silently force the agent.
//
// Pattern: Feature Flag (pure parser + the shared `state-file.ts` read/write seam,
// the same shape as learning-flag.ts and reflection-flag.ts).
import { readStateFile, writeStatePatch } from "./state-file.js";
import { recallLearningActive } from "./learning-flag.js";
/** Reserved key inside .agent/polyrepl-state.json. */
export const STRICT_FOLLOW_KEY = "__polyrepl_strict_follow__";
/** Corrupt state fails SAFE: advisory. */
const ADVISORY_STATE = { reflection: false, recommended_actions: false };
/** Fresh install (absent file or key): strict-follow ON by user decision 2026-11-20. */
const FRESH_STATE = { reflection: true, recommended_actions: true };
/**
 * Pure router for the strict-follow subdomain:
 *   "strict-follow"                              -> status of both switches
 *   "strict-follow on|off"                       -> both switches
 *   "strict-follow reflection on|off"            -> the reflection switch
 *   "strict-follow recommended_actions on|off"   -> the recommendations switch
 *
 * An unknown target or verb is reported as invalid — never silently toggled.
 * Any other subdomain returns none so the existing command paths stay untouched.
 */
export function parseStrictFollowToggle(raw) {
    const tokens = (raw ?? "").trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0 || tokens[0]?.toLowerCase() !== "strict-follow")
        return { kind: "none" };
    if (tokens.length === 1)
        return { kind: "strict-follow", state: "status", target: "all" };
    const second = tokens[1].toLowerCase();
    // "strict-follow on|off" flips BOTH switches — the verb may come first.
    if (second === "on" || second === "off") {
        if (tokens.length === 2)
            return { kind: "strict-follow", state: second, target: "all" };
        return { kind: "strict-follow", state: "invalid", target: "all" };
    }
    const target = second;
    if (target !== "reflection" && target !== "recommended_actions") {
        return { kind: "strict-follow", state: "invalid", target: "all" };
    }
    if (tokens.length === 2)
        return { kind: "strict-follow", state: "status", target };
    if (tokens.length === 3) {
        const verb = tokens[2].toLowerCase();
        if (verb === "on")
            return { kind: "strict-follow", state: "on", target };
        if (verb === "off")
            return { kind: "strict-follow", state: "off", target };
    }
    return { kind: "strict-follow", state: "invalid", target };
}
function readStrictFollowFrom(state) {
    const raw = state[STRICT_FOLLOW_KEY];
    if (!raw || typeof raw !== "object")
        return { ...FRESH_STATE };
    const switches = raw;
    return {
        reflection: switches["reflection"] === true,
        recommended_actions: switches["recommended_actions"] === true,
    };
}
/** Persist one switch (or both), preserving every other key. Errors are visible. */
export function rememberStrictFollow(target, enabled, projectRoot) {
    const existing = readStateFile(projectRoot);
    const current = existing.status === "corrupt" ? { ...ADVISORY_STATE } : readStrictFollowFrom(existing.state);
    const next = target === "all"
        ? { reflection: enabled, recommended_actions: enabled }
        : { ...current, [target]: enabled };
    writeStatePatch(projectRoot, { [STRICT_FOLLOW_KEY]: next }, "strict-follow state");
}
/**
 * RF-SF-14: the EFFECTIVE strictness. The recommendations switch only bites while the
 * unsupervised learner is ON: with the learner off there are no recommendations to
 * follow, so the closing notice stays advisory even when the switch was persisted.
 * The reflection switch is independent of the learner.
 */
export function effectiveStrictFollow(projectRoot) {
    const persisted = recallStrictFollow(projectRoot);
    const learnerOn = recallLearningActive(projectRoot ?? process.cwd());
    return {
        reflection: persisted.reflection,
        recommended_actions: persisted.recommended_actions && learnerOn,
    };
}
/** Read the persisted state. A corrupt file fails SAFE (advisory); a missing one is a fresh install (ON). */
export function recallStrictFollow(projectRoot) {
    const read = readStateFile(projectRoot);
    if (read.status === "corrupt")
        return { ...ADVISORY_STATE };
    return readStrictFollowFrom(read.state);
}
