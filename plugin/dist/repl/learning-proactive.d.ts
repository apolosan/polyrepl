/**
 * RF-680..RF-684 (S3) — the gate that turns a proactive candidate into a REAL, once-only surface.
 *
 * `consolidate.surface()` and `store.mark_surfaced()` existed but nothing in production called them, so
 * the same proposal was re-derived on every run. This module is the caller's half of the contract:
 *
 *   - at most ONE proposal per session is taken from the [LEARNING] card;
 *   - the signature is UNTRUSTED input (it comes from a JSON file any instance can ship) and is
 *     validated before rendering or spawning (failsafe patch P-01) — no leading dash, no newline, no
 *     shell metacharacter, no overlong token;
 *   - the request is de-duplicated in-process because the persisted mark lands asynchronously
 *     (failsafe patch P-15);
 *   - the marker command is an argv ARRAY: the signature is one element, never interpolated into a
 *     shell string.
 *
 * Rendering itself stays where it was (inside the existing [LEARNING] body) so the frozen envelope
 * contract (RF-06) is untouched.
 */
/** Envelope-bound text budget for the proposal label. */
export declare const PROPOSAL_LABEL_MAX = 48;
/** Canonical signature charset: packs/verbs joined by `|`, `:` or `.`, optionally versioned with `+`. */
export declare const SIGNATURE_RE: RegExp;
/** Test isolation helper: forget which signatures were already requested. */
export declare function resetProactiveRequestsForTests(): void;
/** True when the token is safe to render, to pass as a single argv element and to persist. */
export declare function isValidSignature(raw: unknown): boolean;
export interface ProactiveProposal {
    sig: string;
    label: string;
}
/**
 * Take the first valid, not-yet-requested proposal. Returns `undefined` when the learner is off, when
 * the card has no proposal, or when every entry was rejected/handled — in which case nothing is
 * rendered and nothing is spawned.
 */
export declare function takeProactiveProposal(card: {
    proactive?: Array<{
        sig?: string;
        label?: string;
    }>;
} | undefined, opts: {
    active: boolean;
}): ProactiveProposal | undefined;
/**
 * RF-CONF-13: the ONE card transform used by every backend. Appends the taken proposal to the
 * card's `proactive` list so `formatLearningBody` renders the line inside [LEARNING] — the same
 * pure transform that luarepl/pyrepl used to carry as two separate copies.
 */
export declare function withProactiveProposal<C extends {
    proactive?: Array<{
        sig?: string;
        label?: string;
    }>;
}>(card: C | undefined, proposal: {
    sig: string;
    label?: string;
} | null | undefined): C | undefined;
/** argv for `python -m learning.consolidate --project-root <root> --mark-surfaced <sig>`. */
export declare function buildSurfaceMarkArgs(projectRoot: string, signature: string): string[];
