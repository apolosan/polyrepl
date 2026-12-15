/** Kind taxonomy for a registered action context. */
export type ContextKind = "inspection" | "edit" | "test" | "execution" | "analysis" | "plan" | "register" | "other";
/** Full execution context (held transiently; NEVER stored in AGENT_STATE). */
export interface ContextPayload {
    /** Action category. */
    kind: ContextKind;
    /** ISO-8601 UTC timestamp of capture. */
    captured_at: string;
    /** Human-readable summary of the action. Used to derive the mnemonic key
     *  and as the basis for semantic topic matching on re-registration. */
    intent: string;
    /** Full text of what was done — elided on register (only the hash survives). */
    body: string;
    /** Optional RF id (e.g. "RF-93") — also surfaced under meta.rf for
     *  topic-match filtering. */
    rf?: string;
    /** Optional structured meta (file paths, duration, etc.). When `rf` is
     *  present, it is also mirrored here for the meta-filter. */
    meta?: Record<string, unknown>;
}
/** Compact form stored in AGENT_STATE (JSON-serializable). */
export interface CompactedContext {
    kind: ContextKind;
    captured_at: string;
    /** SHA-256 hex (16+ chars) of the original body for cross-reference + integrity. */
    body_hash: string;
    /** First N chars (preview head) so the agent can read what was done without a body lookup. */
    preview: string;
    /** Last M chars (preview tail) — captures the "where it landed" in long bodies. */
    preview_tail: string;
    /** Original body length — used to decide whether to recover externally. */
    body_length: number;
    /** Mnemonic intent — used for topic-matching (RF-208) and as a search seed. */
    intent: string;
    /** Optional structured meta preserved from the payload. */
    meta?: Record<string, unknown>;
}
/** Generate a mnemonic snake_case key from an intent string + optional prefix/RF.
 *  Mirrors state.suggest_key (Lua + Python helpers) so the same key contract
 *  holds across backends. RF-201: no upper cap; pad to KEY_MIN only. */
export declare function suggestMnemonicKey(intent: string, prefix?: string, rf?: string): string;
/** Compact a full payload: drop body, keep preview + hash + meta + intent. */
export declare function compactContext(payload: ContextPayload): CompactedContext;
/** Decompress for recovery.
 *  - When `fullBody` is provided AND its hash matches the stored hash, the
 *    original payload is reconstructed with the full body.
 *  - When `fullBody` is provided but the hash mismatches, throw (corruption
 *    guard — the caller is trying to attach the wrong body to the entry).
 *  - When `fullBody` is NOT provided, the preview+preview_tail is exposed
 *    as the body so the agent still sees a meaningful summary. */
export declare function decompressContext(compact: CompactedContext, fullBody?: string): ContextPayload;
/** Find an existing context entry whose intent overlaps the given topic.
 *  Default overlap threshold = 0.4 (Jaccard). */
export declare function findContextByTopic(state: Record<string, unknown>, topic: string, options?: {
    minOverlap?: number;
    rfTag?: string;
}): {
    key: string;
    compact: CompactedContext;
} | null;
/** Register or update a context entry.
 *  - If a near-twin topic match exists (>= minOverlap OR same RF tag), UPDATE
 *    the existing entry in place (replace the compact form).
 *  - Otherwise CREATE a new key derived from the payload intent. */
export declare function registerContext(state: Record<string, unknown>, payload: ContextPayload, options?: {
    rf?: string;
    minOverlap?: number;
}): {
    key: string;
    action: "created" | "updated";
};
/** Iterate every context entry (skips system/reserved keys).
 *  Returned entries are sorted by key for deterministic iteration. */
export declare function iterateContexts(state: Record<string, unknown>): Array<{
    key: string;
    compact: CompactedContext;
}>;
/** Recover all context entries as full payloads.
 *  - `fullBodies` is an optional hash -> body map; when present, the original
 *    body is restored for any entry whose body_hash matches.
 *  - When absent, the preview is exposed as the body (graceful degradation). */
export declare function recoverAllContexts(state: Record<string, unknown>, fullBodies?: Record<string, string>): Array<{
    key: string;
    payload: ContextPayload;
}>;
/** Heuristic derivation of an execution context from the script.
 *  - intent: first non-blank, non-comment line of the script, prefixed with "ran:".
 *  - kind: classification by content (inspection/edit/execution/analysis/test).
 *  - meta: { script_bytes, language } (callers can extend). */
export declare function deriveContextFromScript(script: string, meta?: {
    language?: "lua" | "python";
    rf?: string;
    files?: string[];
    durationMs?: number;
}): {
    kind: ContextKind;
    intent: string;
    meta?: Record<string, unknown>;
};
/** Build a Lua snippet that registers ONE context via state.context_register.
 *  The snippet writes the compact form under a mnemonic key derived from the
 *  intent; match-based update is performed by the Lua helper itself. */
export declare function buildContextRegisterSnippet(payload: {
    kind: ContextKind;
    intent: string;
    body: string;
    meta?: Record<string, unknown>;
}, options?: {
    rf?: string;
    capturedAt?: string;
}): string;
/** Build a Lua snippet that recovers all contexts (base64 lines). */
/** Parse the read-snippet output back into a list of {key, body_hash, intent}. */
/** Build a Python snippet that registers ONE context via state.context_register. */
export declare function buildPythonContextRegisterSnippet(payload: {
    kind: ContextKind;
    intent: string;
    body: string;
    meta?: Record<string, unknown>;
}, options?: {
    rf?: string;
    capturedAt?: string;
}): string;
/** Build a Python snippet that recovers all contexts (base64 lines). */ 
