import { type LocaleId } from "../i18n/index.js";
export interface ReflectionProse {
    readonly raw: string;
    readonly score: number | null;
}
export type Priority = "restore" | "close-gaps" | "surgical-fix" | "conserve" | "lock-in";
export type RiskLevel = "minimal" | "low" | "moderate" | "high";
/**
 * Canonical subsection keys, in the order they must appear in
 * `consideredSubsections` and in the [REFLECTION] envelope (RF-172,
 * superseding the RF-170.canon axis order).
 *
 * The array is `as const` so each element keeps its literal type and the
 * derived `SubsectionKey` union is closed. The parser is required to honor
 * this order; any new key MUST be added here in its canonical slot, not at
 * the end.
 */
declare const CANONICAL_SUBSECTIONS: readonly ["what", "who", "when", "where", "why", "how", "how_much", "simplify", "prohibition", "reinforcement"];
export type SubsectionKey = (typeof CANONICAL_SUBSECTIONS)[number];
export interface NextActionPlan {
    readonly priority: Priority;
    readonly firstStep: string;
    /** Content from [what] lines. */
    readonly what: readonly string[];
    /** Content from [why] lines. */
    readonly why: readonly string[];
    /** Content from [where] lines. */
    readonly where: readonly string[];
    /** Content from [when] lines. */
    readonly when: readonly string[];
    /** Content from [who] lines. */
    readonly who: readonly string[];
    /** Content from [how] lines. */
    readonly how: readonly string[];
    /** Content from [how_much] lines. */
    readonly howMuch: readonly string[];
    /** Content from [simplify] lines (convenience alias — same as `simplify`). */
    readonly simplifyHints: readonly string[];
    /** Content from [prohibition] lines. */
    readonly prohibitions: readonly string[];
    /** Canonical subsection keys actually present in the prose, in CANONICAL_SUBSECTIONS order. */
    readonly consideredSubsections: readonly SubsectionKey[];
    readonly commitAllowed: boolean;
    readonly commitRecommended: boolean;
    readonly deferNonEssential: boolean;
    readonly riskLevel: RiskLevel;
}
/** Reset the consume-resolver cache (test isolation). */
export declare function consumeReflection(prose: ReflectionProse, locale?: LocaleId): NextActionPlan;
export {};
