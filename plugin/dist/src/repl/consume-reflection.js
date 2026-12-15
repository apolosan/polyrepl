// src/repl/consume-reflection.ts
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
//
// Pure function: parse [REFLECTION] prose from polyrepl output and produce a
// NextActionPlan that maximizes the next [reinforcement] score.
//
// Policy (RF-170, AGENTS.md section 10):
//   1. Read ALL canonical subsections of [REFLECTION] in the strict 5W2H
//      order (RF-172, supersedes the RF-170.canon axis order):
//        [what] [who] [when] [where] [why] [how] [how_much]
//        [simplify] [prohibition] [reinforcement]
//   2. Each subsection MUST appear at most once (RF-170.unique); a repeat
//      of the same marker is dropped (first occurrence wins; parser does
//      NOT throw — the policy is silently enforced).
//   3. Optimize specifically for [reinforcement] (the score axis).
//   4. Score scale: -10..+10. Next action aims to push score toward +10.
//
// RF-IO-15 (cycle 2026-09-01): subsection markers are localized per the
// active UI locale (en-us vs pt-br). The parser accepts the canonical
// English form AND every localized form defined in CATALOGS (cross-locale
// fallback). Diacritic-insensitive matching (NFD + strip combining marks)
// lets [o que] and [o que] resolve to the same canonical key. The active
// locale is optional — when omitted, the cross-locale registry handles
// every catalog form (defensive default for backward compatibility).
import { CATALOGS } from "../i18n/index.js";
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
const CANONICAL_SUBSECTIONS = [
    "what",
    "who",
    "when",
    "where",
    "why",
    "how",
    "how_much",
    "simplify",
    "prohibition",
    "reinforcement",
];
/**
 * Diacritic-insensitive, case-insensitive marker normalization (see
 * normalize-reflection.ts for the contract). Same NFD + strip-combining-
 * marks approach so [o que] and [o que] resolve to the same key.
 */
function normalizeMarker(s) {
    return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
/**
 * Build the marker -> canonical-key registry for the given locale (or
 * cross-locale when omitted). Same precedence rules as the normalizer:
 * canonical English baseline, then active-locale localized forms, then
 * cross-locale fallback.
 */
function buildMarkerKeyResolver(locale) {
    const map = new Map();
    for (const key of CANONICAL_SUBSECTIONS) {
        map.set(normalizeMarker(key), key);
    }
    if (locale !== undefined) {
        for (const key of CANONICAL_SUBSECTIONS) {
            const localized = CATALOGS[locale]?.[`subsection.marker.${key}`];
            if (typeof localized === "string" && localized.length > 0) {
                map.set(normalizeMarker(localized), key);
            }
        }
    }
    for (const loc of Object.keys(CATALOGS)) {
        if (loc === locale)
            continue;
        for (const key of CANONICAL_SUBSECTIONS) {
            const localized = CATALOGS[loc]?.[`subsection.marker.${key}`];
            if (typeof localized === "string" && localized.length > 0) {
                const k = normalizeMarker(localized);
                if (!map.has(k))
                    map.set(k, key);
            }
        }
    }
    return (marker) => map.get(normalizeMarker(marker)) ?? null;
}
const _consumeResolverCache = new Map();
function getConsumeResolver(locale) {
    const cacheKey = locale ?? "__any__";
    let r = _consumeResolverCache.get(cacheKey);
    if (r === undefined) {
        r = buildMarkerKeyResolver(locale);
        _consumeResolverCache.set(cacheKey, r);
    }
    return r;
}
/** Reset the consume-resolver cache (test isolation). */
export function consumeReflection(prose, locale) {
    const score = clampScore(prose.score);
    const priority = scoreToPriority(score);
    const subsections = parseSubsections(prose.raw ?? "", locale);
    // Build consideredSubsections in canonical order. Uniqueness is enforced
    // by the parser (parseSubsections tracks a Set of seen keys).
    const presentSubsections = [];
    for (const key of CANONICAL_SUBSECTIONS) {
        if (subsections[key].length > 0)
            presentSubsections.push(key);
    }
    // The plan is constructed via `as const satisfies NextActionPlan`:
    //   - `as const`   -> literal types are preserved (priority keeps its union,
    //                     riskLevel keeps its union, consideredSubsections is
    //                     typed as the readonly tuple of subsection keys).
    //   - `satisfies`  -> the shape is statically checked against
    //                     NextActionPlan without widening the inferred type.
    const plan = {
        priority,
        firstStep: firstStepFor(priority, subsections),
        what: subsections.what,
        why: subsections.why,
        where: subsections.where,
        when: subsections.when,
        who: subsections.who,
        how: subsections.how,
        howMuch: subsections.how_much,
        simplifyHints: subsections.simplify,
        prohibitions: subsections.prohibition,
        consideredSubsections: presentSubsections,
        commitAllowed: score >= 7,
        commitRecommended: score >= 9,
        deferNonEssential: score <= 0,
        riskLevel: scoreToRisk(score),
    };
    return plan;
}
function clampScore(s) {
    if (s === null || s === undefined || Number.isNaN(s))
        return 0;
    return Math.max(-10, Math.min(10, Math.round(s)));
}
function scoreToPriority(score) {
    if (score <= 0)
        return "restore";
    if (score <= 6)
        return "close-gaps";
    if (score <= 8)
        return "surgical-fix";
    if (score === 9)
        return "conserve";
    return "lock-in";
}
function scoreToRisk(score) {
    if (score >= 7)
        return "minimal";
    if (score >= 4)
        return "low";
    if (score >= 1)
        return "moderate";
    return "high";
}
function emptySubsections() {
    return {
        what: [],
        why: [],
        where: [],
        when: [],
        who: [],
        how: [],
        how_much: [],
        simplify: [],
        prohibition: [],
        reinforcement: [],
    };
}
function parseSubsections(raw, locale) {
    const result = emptySubsections();
    if (!raw)
        return result;
    const resolver = getConsumeResolver(locale);
    const seen = new Set();
    // Match `N. [marker] body...` — marker is anything up to the closing `]`
    // (so localized forms with spaces / diacritics match).
    const LINE_RE = /^\s*(?:\d+\.\s*)?\[([^\]]+)\]\s*/;
    for (const line of raw.split("\n")) {
        const m = LINE_RE.exec(line);
        if (!m)
            continue;
        const marker = m[1].trim();
        const key = resolver(marker);
        if (key === null)
            continue; // unknown marker — silently skipped
        if (seen.has(key))
            continue; // RF-170.unique — first wins
        // Strip the leading "N. [key] " prefix from the line to capture body.
        const body = line.replace(LINE_RE, "").trim();
        result[key].push(body);
        seen.add(key);
    }
    return result;
}
function firstStepFor(priority, subsections) {
    // Prefer the most specific signal: a named [why] (cause) for restore, or
    // a named [what] (gap) for close-gaps/surgical-fix. This keeps the
    // firstStep concrete instead of generic when evidence is available.
    const why = subsections.why[0];
    const what = subsections.what[0];
    switch (priority) {
        case "restore":
            if (why !== undefined)
                return `restore: fix ${why}`;
            if (what !== undefined)
                return `restore: address ${what}`;
            return "restore: investigate regression";
        case "close-gaps":
            if (what !== undefined)
                return `close-gap: address ${what}`;
            return "close-gap: review [what] section";
        case "surgical-fix":
            if (what !== undefined)
                return `surgical-fix: ${what}`;
            return "surgical-fix: minimal targeted change";
        case "conserve":
            return "conserve: commit/finalize without risky changes";
        case "lock-in":
            return "lock-in: no further improvement possible";
        default: {
            const _exhaustive = priority;
            return _exhaustive;
        }
    }
}
