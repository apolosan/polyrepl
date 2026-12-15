import { type LocaleId } from "../i18n/index.js";
import type { Component } from "@earendil-works/pi-tui";
/** S14 (RF-736): hard budget for the [ENV] body, measured in bytes. */
export declare const ENV_MAX_BYTES = 240;
/** RF-3275: envelope environment payload — one variant per language. */
export type EnvelopeEnv = {
    libs?: string;
    lua: string;
    rep: string;
    polyrepl: string;
} | {
    lang: "python";
    py: string;
    ipykernel: string;
    jc: string;
    zmq: string;
    rep: string;
    polyrepl: string;
} | {
    lang: "js";
    node: string;
    rep: string;
    polyrepl: string;
} | {
    lang: "julia";
    julia?: string; /** @deprecated alias of `julia` */
    node?: string;
    rep: string;
    polyrepl: string;
} | {
    lang: "lisp";
    sbcl?: string; /** @deprecated alias of `sbcl` */
    node?: string;
    rep: string;
    polyrepl: string;
} | {
    lang: "shell";
    bash: string;
    node: string;
    rep: string;
    polyrepl: string;
};
/*** RF-UX-NODUMP: snapshot bookkeeping type. */
export type EnvelopeDump = {
    ok: true;
    path: string;
    bytes: number;
    keyCount: number;
    shared?: {
        path: string;
        keys: number;
        removed?: number;
    } | {
        path: string;
        error: string;
    };
} | {
    ok: false;
    reason: string;
};
export interface EnvelopeInput {
    /** RF-2003: [SITUATION] body (RLM interpretation of the execution environment, <= 2000 chars). */
    situation?: string;
    /** RF-2008: [RECOMMENDED_ACTIONS] body (top-K pairs + advisory notice). */
    recommendedActions?: string;
    env: EnvelopeEnv;
    stateKeys: string[];
    agentVersion: number;
    input: string;
    output: string;
    /** RF-66: optional one-shot helper catalog text rendered between [ENV] and [STATE]. */
    helpers?: string;
    /** RF-NMCP-010: optional one-shot [MCP] body (native MCP servers/call convention). */
    mcp?: string;
    /** Optional execution reflection (P4E-style [REFLECTION] section). */
    reflection?: string;
    /** RF-SF-06: strict-follow reflection switch — the closing notice is mandatory. */
    strictFollowReflection?: boolean;
    /** RF-74: rolling session context — context_general only, plain user-facing language. */
    context?: string;
    /** RF-616: body of the [LEARNING] section; absent when the learner has no card yet. */
    learning?: string;
    /**
     * Snapshot bookkeeping passed by every backend. ACCEPTED but NOT RENDERED
     * since RF-UX-NODUMP — the [DUMP] section was retired (kept in
     * ENVELOPE_CANONICAL_LABELS so legacy envelopes still parse).
     */
    dump?: EnvelopeDump;
    /** RF-3275: queue status — rendered on every turn while async mode is on; absent = no [QUEUE]. */
    queue?: {
        running?: string[];
        test?: string | null;
        completed?: Array<{
            id: string;
            status: string;
            acked?: boolean;
        }>;
        /** RF-ASYNC-06: outcomes of the helper requests drained after the previous turn. */
        notes?: string[];
    };
}
interface EnvelopeSection {
    /**
     * Section marker label (e.g. "ENV", "STATE", "INPUT", "OUTPUT", "END").
     * "DUMP" is deliberately ABSENT (RF-UX-NODUMP): this union is the WRITER's
     * vocabulary. The READER (ParsedSection.label: string) still accepts a
     * legacy `## [DUMP]` header from envelopes built before the section retired.
     */
    label: "ENV" | "MCP" | "HELPERS" | "SITUATION" | "LEARNING" | "STATE" | "QUEUE" | "INPUT" | "RECOMMENDED_ACTIONS" | "OUTPUT" | "REFLECTION" | "CONTEXT" | "END";
    /** Markdown body for this section (no surrounding fence). */
    body: string;
    /** Optional syntax hint for fenced code blocks (e.g. "lua", "text"). */
    lang?: string;
}
/**
 * RF-330-b / RF-348: every envelope section has a canonical English label
 * (the parser always uses canonical) AND a per-locale translation (the
 * renderer uses the translation). The parser must therefore recognize any
 * localized form and resolve it back to canonical.
 *
 * This constant is the canonical list of envelope labels. The reverse-map
 * (built once at module load via buildCanonicalLabelMap()) maps every known
 * localized variant — across every entry of CATALOGS — back to its canonical
 * English key. Used by parseEnvelopeSections + sectionBody so the parser
 * works regardless of which UI locale the envelope was rendered under.
 */
export declare const ENVELOPE_CANONICAL_LABELS: readonly ["ENV", "MCP", "HELPERS", "SITUATION", "LEARNING", "STATE", "INPUT", "RECOMMENDED_ACTIONS", "OUTPUT", "REFLECTION", "CONTEXT", "END"];
/**
 * RF-77 + RF-IO-14 + RF-IO-14-LOCALE/MARKER/SWITCH: REFLECTION_NOTICE is
 * locale-aware via `t("reflection.notice")`, which auto-resolves to the
 * active UI locale (en-us -> `[notice] The previous questions...`,
 * pt-br -> `[aviso] As perguntas anteriores...`). NO module-load cache and
 * NO `globalThis.__RF_NOTICE_CACHE__` — those masked locale switches after
 * the first call. Call this function (or `t("reflection.notice")` directly)
 * every time you need the current notice text.
 *
 * The legacy `REFLECTION_NOTICE` constant has been removed; callers must
 * invoke `getReflectionNotice()` to get the current notice text.
 *
 * RF-SF-02: the notice is chosen by a NAMED option (`{ strict }`) so a
 * production call states what it is switching on. The bare-boolean shape was
 * never used by any caller (repo-wide grep) and is gone.
 */
export declare function getReflectionNotice(options?: {
    strict?: boolean;
}): string;
/**
 * Build a Markdown-flavoured envelope as a sequence of sections.
 *
 * The Markdown renderer in pi-tui turns ```lua blocks into syntax-highlighted
 * code (via cli-highlight exposed by highlightCode from pi-coding-agent);
 * ```text blocks render as monospace plain text.
 */
export declare function buildEnvelope(input: EnvelopeInput, opts?: {
    projectRoot?: string;
}): string;
/** RF-3275/RF-3278: [QUEUE] body — one summary line, then one line per unacked completion. */
export declare function buildQueueBody(queue: NonNullable<EnvelopeInput["queue"]>): string;
/** RF-3276/RF-ASYNC-07: host-side [QUEUE] insertion right after [STATE] (before [END] when [STATE] is absent). */
export declare function insertQueueSection(envelope: string, queue: NonNullable<EnvelopeInput["queue"]>): string;
export declare function buildEnvelopeSections(input: EnvelopeInput): EnvelopeSection[];
/**
 * RF-3222: render the active-goal section in the standard `## [LABEL]` + text fence
 * style and place it immediately BEFORE the closing `## [END]` header (appended when absent).
 */
export declare function insertGoalSection(envelope: string, body: string): string;
/** RF-3222 / RF-MEM-06: insert a host-side section (canonical label, localized header) before `## [END]`. */
/** RF-ENV-COND-01: the run conditions shown in [ENV], one terse key=value line. */
export interface RunConditions {
    turn: number;
    locale: string;
    clm: string;
    learning: false | "knn" | "xmeans";
    strictFollow: {
        reflection: boolean;
        recommended_actions: boolean;
    };
    async: boolean;
    goal: boolean;
}
export declare function conditionsLine(c: RunConditions): string;
/** RF-ENV-COND-02: put `line` right after the REPL line of the [ENV] section; anything else is returned unchanged. */
export declare function insertEnvConditions(envelope: string, line: string): string;
export declare function insertSectionBeforeEnd(envelope: string, label: "GOAL" | "MEMORY" | "OUTPUT" | "CLM", body: string, locale?: LocaleId): string;
/** Body lines of a section, excluding fence lines and blank padding. */
/**
 * Body lines of a section, excluding fence lines and blank padding.
 *
 * RF-330-b: `section.label` is the canonical English form WITHOUT the bracket
 * wrapper (e.g. "ENV"), so we compare against the bare label here.
 */
/** RF-MEM-08: plain text of one rendered section (canonical label; any UI locale). */
export declare function envelopeSectionText(envelope: string, label: string): string;
export declare function buildCollapsedPreview(envelope: string, 
/** RF-93: active REPL tool's language. Default "lua" for backward compatibility. */
language?: "lua" | "python" | "js" | "julia" | "lisp" | "shell"): string;
interface IntelligenceSection {
    advice: {
        missing_imports: string[];
        risk_flags: string[];
        suggested_helpers: string[];
    };
}
export declare function renderIntelligenceSection(payload: IntelligenceSection | null, options?: {
    flagOn: boolean;
}): string;
export { t } from "../i18n/index.js";
/** Every line exactly `width` columns; null when `text` has no fenced section (the caller keeps Markdown). */
export declare function renderEnvelopeFrames(text: string, width: number): string[] | null;
/** RF-PI-FRAME-12..15: one outer frame per turn, titled "polyrepl #N", enclosing every section frame (drawn at width-4). */
export declare function renderTurnFrame(text: string, width: number): string[] | null;
export declare const hasEnvelopeSections: (text: string) => boolean;
export declare class FramedEnvelope implements Component {
    private readonly text;
    constructor(text: string);
    render(width: number): string[];
    invalidate(): void;
}
