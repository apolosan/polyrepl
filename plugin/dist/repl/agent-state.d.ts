export declare const AGENT_STATE_VERSION: 1;
export declare const AGENT_STATE_BACKENDS: readonly ["lua", "python", "js", "julia", "lisp", "shell"];
export type AgentStateBackend = (typeof AGENT_STATE_BACKENDS)[number];
export interface AgentStateDocument {
    version: typeof AGENT_STATE_VERSION;
    backend: AgentStateBackend;
    created_at: string;
    data: Record<string, unknown>;
}
export interface TypeTaggedValue<T extends string = string> {
    __type: T;
    [key: string]: unknown;
}
/** Build a type-tagged wrapper for a non-JSON value. */
export declare function typeTag<T extends string>(type: T, payload?: Record<string, unknown>): TypeTaggedValue<T>;
/** Persist the canonical document atomically (tmp + rename). */
export declare function writeCanonical(target: string, doc: AgentStateDocument): Promise<void>;
/** Read + validate the canonical document. */
export declare function readCanonical(target: string): Promise<AgentStateDocument>;
/**
 * RF-XLANG-04: cross-format shared-state reader. The canonical exchange file
 * `.agent/snapshots/agent_state.json` may be either a raw `{key:value}` map
 * (what shell, lua, python, js backends emit) or a wrapped document
 * (`{version, backend, created_at, data: {key:value}}` — what julia/sbcl emit
 * after the cross-REPL merge). Returns a unified `AgentStateDocument` whose
 * `data` field is the merged key map regardless of source format.
 *
 * Missing file → empty document (matches the long-standing bridge behavior
 * where the first turn after a cold start initializes the state).
 * Corrupt file → returns an empty document (fail-safe; raw readers across
 * the other backends already swallow JSON.parse errors and fall through).
 *
 * NOTE: this helper does NOT enforce schema integrity (version/backend checks
 * are skipped) because the raw-shape path is a legitimate on-disk format. If
 * the strict schema check is required, callers should use `readCanonical`
 * directly on a known-canonical file.
 */
export declare function readShared(target: string): Promise<AgentStateDocument>;
/** RF-AGENT-STATE-04: detect legacy Lua-style `AGENT_STATE={...}` dumps. */
export declare function isLegacyFormat(raw: string): boolean;
/** RF-AGENT-STATE-05: parse legacy `AGENT_STATE={k=v,list={...}}` dump. */
export declare function parseLegacyDump(raw: string): Record<string, unknown>;
/** RF-AGENT-STATE-06: migrate a legacy dump to canonical format in place. */
export declare function migrateLegacyToCanonical(target: string, backend: AgentStateBackend): Promise<AgentStateBackend>;
