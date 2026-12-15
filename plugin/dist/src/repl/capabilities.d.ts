/**
 * RF-500/501/506/520/521 + RNF-520 — capability-surface rules (R1 of the v2 plan).
 *
 * Pure functions only: no REPL, no filesystem, no i18n catalogs. The payload is deliberately
 * ASCII/English so the byte budget holds identically in en-US and pt-BR (P-03/P-04), and it is
 * rendered INSIDE the existing `[HELPERS]` section so the canonical six-label order (RF-06)
 * stays untouched.
 */
export declare const CAPS_INDEX_MAX_BYTES = 420;
/** Fleet snapshot used when the live registry is not available yet (kept in sync by tests). */
export declare const KNOWN_PACKS: string[];
export interface CapsIndexInput {
    /** Pack names as reported by the live registry (never hardcoded by callers). */
    packs: string[];
    /** Kept for parity checks; the payload is intentionally locale-invariant. */
    locale?: string;
}
export interface CapabilityRecord {
    packs: string[];
    libs: string[];
    verbs: string[];
}
/** Packs carried by a bulk catalog body (`## <pack>` section headers). */
export declare function packsFromCatalog(bulkCatalog: string): string[];
/**
 * Builds the compact always-on index. Assembly order is by leverage (tasks → libhub → flagship →
 * packs) so that when the budget bites, the highest-value lines survive and the pack list is
 * trimmed last — and never beyond CAPS_INDEX_MAX_BYTES.
 */
export declare function buildCapabilityIndex(input: CapsIndexInput): string;
/**
 * I.1 (Plan §6 Passo 3.2): one `prompt_aware` entry of the `[HELPERS]` envelope.
 * `score` is rank-derived (1/rank) so the ordering is explainable by code alone.
 */
export interface PromptAwareEntry {
    pack: string;
    score: number;
    reason: string;
}
/** How many prompt-aware packs the envelope advertises (Plan §6 Passo 3.2). */
export declare const PROMPT_AWARE_MAX = 3;
/** The planner returns `pack.function` names; the envelope advertises packs. */
export declare function packOf(helperName: string): string;
/**
 * Convert the I.1 planner's ordered steps into envelope entries (pure).
 * Several steps may live in the same pack: the best rank wins and the earlier
 * reason is kept, so the envelope never repeats a pack.
 */
export declare function promptAwareFromPlan(steps: ReadonlyArray<{
    name?: string;
    why?: string;
}>, max?: number): PromptAwareEntry[];
/**
 * Render the `prompt_aware` sub-block (Plan §6 Passo 3.2). Returns "" when there
 * is nothing to advertise, so callers can append it unconditionally.
 */
export declare function formatPromptAware(entries: readonly PromptAwareEntry[]): string;
export interface ResolveOptions {
    mode: "bulk" | "index";
    packs: string[];
    locale?: string;
    /**
     * I.1 (Passo 3.2): planner output to advertise. Rendered ONLY in `index` mode
     * and only when `POLYREPL_JEV_PLANNER=1` — the `bulk` payload stays
     * byte-identical because RF-501 defines it as the kill switch.
     */
    promptAware?: readonly PromptAwareEntry[];
}
/**
 * RF-501: resolves what the `[HELPERS]` section carries. `bulk` is a byte-identical kill switch;
 * `index` replaces the 15 KB catalog with the compact index (never both).
 */
export declare function resolveHelpersPayload(bulkCatalog: string, opts: ResolveOptions): string;
/**
 * I.1 (Plan §6 Passo 3.2): the additive `prompt_aware` sub-block. Returns "" when
 * the planner is disabled or produced nothing, which keeps the envelope
 * byte-identical for every existing caller (backwards-compat requirement).
 */
export declare function promptAwareSection(entries: readonly PromptAwareEntry[] | undefined, env?: NodeJS.ProcessEnv): string;
/**
 * RF-506: one-line, error-time affordance. Returns `null` for anything that is not a helper
 * namespace error — noise is a failure mode of its own.
 */
export declare function suggestHelperForError(output: string, registry: string[]): string | null;
/** RF-520: capability fingerprint of a script — what was used, not what was meant. */
export declare function extractCapabilities(code: string): CapabilityRecord;
/** RF-521: the §3.4 capability taxonomy, kept identical to the audit that produced the plan. */
export declare function capabilityClass(code: string): string[];
/** RF-510: `/polyrepl caps` and `/polyrepl learn <sub>` routing — pure, total, no side effects. */
export type CapabilitySubcommand = {
    kind: "caps";
    json: boolean;
} | {
    kind: "learn";
    sub: string;
    arg?: string;
} | {
    kind: "unknown";
};
export declare function parseCapabilitySubcommand(raw: string): CapabilitySubcommand;
