import { type LocaleId } from "../i18n/index.js";
export declare const MEMORY_MARK = "__memory__";
/** Closed vocabulary for the LAST key segment: what kind of fact is remembered. */
export declare const MEMORY_ASPECTS: readonly ["decision", "finding", "status", "plan", "fix", "bug", "risk", "config", "result", "todo", "api", "path", "spec", "note"];
export interface MemoryEntry {
    __memory__: true;
    summary: string;
    updated_at: string;
    turns: number;
}
export interface CatalogItem {
    key: string;
    summary: string;
    updated_at: string;
}
export interface Curation {
    saved: {
        key: string;
        entry: MemoryEntry;
    } | null;
    recall: Array<{
        key: string;
        summary: string;
    }>;
    degraded?: string;
}
export type CuratorQuery = (prompt: string, opts?: Record<string, unknown>) => Promise<string>;
/**
 * RF-MEM-01/02: the naming specification. A valid key is lowercase snake_case
 * `<domain>_<subject>[_<detail>..]_<aspect>` (3 to 5 segments, 8..48 chars), no
 * numeric-only or filler segments, aspect from MEMORY_ASPECTS. A key whose
 * subject (every segment but the aspect) matches an existing memory resolves to
 * that memory (same subject -> update in place); a key held by plain user data is rejected.
 */
export declare function validateMemoryKey(key: unknown, state: Record<string, unknown>): {
    ok: true;
    key: string;
} | {
    ok: false;
    reason: string;
};
/** RF-MEM-03: memory entries only, newest first, bounded. */
export declare function memoryCatalog(state: Record<string, unknown>): CatalogItem[];
/** RF-MEM-10: `known` = keys the main agent already saw under the current (session, GOAL); never recalled again. */
export interface CuratorInput {
    goal: string;
    script: string;
    output: string;
    now?: () => string;
    known?: ReadonlySet<string>;
    /** RF-GOAL-OFF-04: root for the single GOAL kill-switch evaluator. */
    projectRoot?: string;
    /** RF-MEM-I18N: UI locale of the section, the fallback summary and the sub-LLM reply. */
    locale?: LocaleId;
}
/** RF-MEM-04: one bounded prompt for naming + recall. */
export declare function buildCuratorPrompt(input: CuratorInput & {
    catalog: CatalogItem[];
}): string;
/** First balanced, string-aware `{...}` object in `text` that parses as JSON; undefined when none. */
export declare function extractJsonObject(text: string): unknown;
/** RF-MEM-05: strict shape, tolerant framing (prose / <think> / fences around the object); null on anything malformed. */
export declare function parseCuratorReply(raw: string, catalogKeys: ReadonlySet<string>): {
    key: string;
    summary: string;
    recall: string[];
} | null;
/** RF-MEM-02/06/07 + RNF-MEM-01: one provider call; never throws. */
export declare function curateTurn(input: CuratorInput & {
    state: Record<string, unknown>;
}, query?: CuratorQuery): Promise<Curation>;
/** RF-MEM-06/09: body of the [MEMORY]/[MEMÓRIA] section; "" when nothing to show. */
export declare function renderMemorySection(c: Pick<Curation, "saved" | "recall" | "degraded">, locale?: LocaleId): string;
export declare const MEMORY_QUERY_MAX = 500;
export interface MemoryAnswer {
    question: string;
    answer: string;
    cited: Array<{
        key: string;
        summary: string;
    }>;
    degraded?: string;
}
export declare function buildMemoryQueryPrompt(question: string, catalog: CatalogItem[], locale?: LocaleId): string;
/** RF-MEM-11: one provider call; never throws; degrades to term overlap with a notice. */
export declare function answerMemoryQuery(question: string, state: Record<string, unknown>, query?: CuratorQuery, projectRoot?: string, locale?: LocaleId): Promise<MemoryAnswer>;
/** RF-MEM-11: the explicit-question block of the [MEMORY]/[MEMÓRIA] section. */
export declare function renderMemoryAnswer(a: MemoryAnswer, locale?: LocaleId): string;
