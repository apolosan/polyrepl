// src/repl/normalize-reflection.ts — deterministic [REFLECTION] analysis normalizer.
//
// RF-172: canonical 5W2H axis order — what, who, when, where, why, how,
//         how_much, simplify, prohibition — with reinforcement LAST
//         (user decision 2026-08-29; supersedes the RF-170.canon axis order).
// RF-173: uniqueness enforced DETERMINISTICALLY on the printed analysis:
//         repeated axes are deduped (first occurrence wins) and wrapped
//         continuation lines join their parent finding — prompt rules alone
//         proved insufficient (duplicated axes recurred in 2026-08-29 sessions).
// RF-174: [reinforcement] is ALWAYS present and ALWAYS carries [score: ±N];
//         the harness synthesizes the line ([score: +0]) when the sub-LLM
//         omits it or omits the score.
//
// RF-IO-15 (cycle 2026-09-01): subsection markers ([what], [o que], [quem],
//         [reforco], ...) are localized per the active UI locale. The
//         normalizer accepts the canonical English form AND every localized
//         form defined in CATALOGS (cross-locale fallback). The marker TEXT
//         in the output preserves whatever the sub-LLM produced (no
//         over-canonicalization). Diacritic-insensitive matching (NFD +
//         strip combining marks) lets [o que] and [o que] resolve to the
//         same canonical axis.
//
// Design pattern: Pure Function (design-patterns MCP 2026-08-29 + 2026-09-01)
// — a side-effect-free string→string transform, unit-testable without any
// LLM. Marker resolution is delegated to a registry built once from
// CATALOGS — same pattern as envelope.ts::buildCanonicalLabelMap.

import { CATALOGS, type LocaleId } from "../i18n/index.js";

export const CANONICAL_REFLECTION_AXES = [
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
] as const;

export type ReflectionAxis = (typeof CANONICAL_REFLECTION_AXES)[number];

const SCORE_RE = /\[score:\s*[+-]?\d+\]/;
/**
 * RF-NARR-SCORE-01: the marker that identifies a HARNESS-synthesized score.
 * A synthesized score is not the model's — it must never reach the learner as
 * a reinforcement signal (the corpus would fill with zeros).
 */
export const SYNTHESIZED_REINFORCEMENT_MARKER = "(synthesized by harness";
export const SYNTHESIZED_REINFORCEMENT =
  "(synthesized by harness: sub-LLM omitted the mandatory reinforcement line) [score: +0]";

/**
 * Diacritic-insensitive, case-insensitive marker normalization. NFD
 * decomposes "ê" into "e" + combining circumflex; the second pass strips
 * combining marks. Result: "O Que" / "o que" / "o que" all normalize to
 * "o que" — the same canonical lookup key.
 */
function normalizeMarker(s: string): string {
  // RF-3115: "how_much" / "how much" / "how-much" are one marker.
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\s_-]+/g, " ").trim();
}

/**
 * RF-3115: one answer line as `{ marker, body }` when it opens a finding, whatever list or emphasis
 * dressing the model used: `1. [what]`, `1) **[what]**`, `- [**what**]`, `### [what]`, `What:`,
 * `**What:**`. A `Word:` heading counts only when the word resolves to an axis (`Note:` does not).
 */
const LINE_PREFIX_RE = /^\s*(?:#{1,6}\s+)?(?:(?:\d+[.)]|[-*•])\s+)?/;
const BRACKET_RE = /^[*_]{0,3}\[\s*[*_]{0,3}([^\]]+?)[*_]{0,3}\s*\][*_]{0,3}\s*[:\u2013\u2014-]?\s*(.*)$/;
const HEADING_RE = /^[*_]{0,3}([A-Za-z\u00C0-\u00FF][A-Za-z\u00C0-\u00FF _-]{0,24}?)[*_]{0,3}\s*:\s*[*_]{0,3}\s*(.+)$/;
export function parseFindingLine(
  line: string,
  resolve: (marker: string) => ReflectionAxis | null,
): { axis: ReflectionAxis; marker: string; body: string } | null {
  const rest = line.replace(LINE_PREFIX_RE, "");
  const bracket = BRACKET_RE.exec(rest);
  if (bracket) {
    const marker = bracket[1]!.trim();
    const axis = resolve(marker);
    return axis === null ? null : { axis, marker, body: bracket[2]!.trim() };
  }
  const heading = HEADING_RE.exec(rest);
  if (heading) {
    const axis = resolve(heading[1]!);
    if (axis !== null) return { axis, marker: heading[1]!.trim().toLowerCase(), body: heading[2]!.trim() };
  }
  return null;
}

/**
 * Build the marker -> canonical-axis resolver for the given locale (or
 * cross-locale when omitted). The map is built once per call; callers
 * MUST treat it as read-only.
 *
 * Precedence (later overrides earlier):
 *   1. canonical English (always — so the parser is backward-compatible).
 *   2. active-locale localized forms (when `locale` is supplied).
 *   3. cross-locale localized forms (defensive — only fills gaps).
 */
function buildMarkerResolver(locale?: LocaleId): (marker: string) => ReflectionAxis | null {
  const map = new Map<string, ReflectionAxis>();

  // 1. canonical English baseline
  for (const axis of CANONICAL_REFLECTION_AXES) {
    map.set(normalizeMarker(axis), axis);
  }

  // 2. active-locale localized forms override canonical if they collide
  if (locale !== undefined) {
    for (const axis of CANONICAL_REFLECTION_AXES) {
      const localized = CATALOGS[locale]?.[`subsection.marker.${axis}`];
      if (typeof localized === "string" && localized.length > 0) {
        map.set(normalizeMarker(localized), axis);
      }
    }
  }

  // 3. cross-locale fallback — fills any remaining gap
  const localeIds = Object.keys(CATALOGS) as LocaleId[];
  for (const loc of localeIds) {
    if (loc === locale) continue;
    for (const axis of CANONICAL_REFLECTION_AXES) {
      const localized = CATALOGS[loc]?.[`subsection.marker.${axis}`];
      if (typeof localized === "string" && localized.length > 0) {
        const key = normalizeMarker(localized);
        if (!map.has(key)) map.set(key, axis);
      }
    }
  }

  return (marker: string) => map.get(normalizeMarker(marker)) ?? null;
}

// Cached resolvers — built lazily, keyed by locale id (or "any"). The
// normalizer is called once per turn; building the registry each call is
// O(axes × locales) ≈ 20 ops, negligible, but caching keeps the hot path
// allocation-free.
const _resolverCache = new Map<string, (marker: string) => ReflectionAxis | null>();
function getResolver(locale?: LocaleId): (marker: string) => ReflectionAxis | null {
  const key = locale ?? "__any__";
  let r = _resolverCache.get(key);
  if (r === undefined) {
    r = buildMarkerResolver(locale);
    _resolverCache.set(key, r);
  }
  return r;
}

/** Reset the resolver cache (test isolation). */
/**
 * Normalize a sub-LLM analysis body: dedupe axes (first wins), join wrapped
 * continuation lines into their parent finding, reorder into the canonical
 * 5W2H sequence, renumber sequentially, and guarantee a scored [reinforcement]
 * line in the final position.
 *
 * Marker resolution is locale-aware when `locale` is supplied (the active UI
 * locale). When omitted, the cross-locale fallback registry handles every
 * catalog form (defensive default for backward compatibility).
 *
 * The marker TEXT in the output is preserved verbatim from the input — the
 * normalizer never re-canonicalizes the visible marker. Internal axis keys
 * (dedupe, order, renumber) are always canonical English.
 */
export function normalizeReflectionAnalysis(raw: string, locale?: LocaleId): string {
  const resolver = getResolver(locale);
  const findings = new Map<ReflectionAxis, { marker: string; body: string }>();
  let lastAxis: ReflectionAxis | null = null;
  for (const line of raw.split("\n")) {
    // RF-3115: a code fence is dressing, never content.
    if (/^\s*```/.test(line)) continue;
    const finding = parseFindingLine(line, resolver);
    if (finding !== null) {
      if (!findings.has(finding.axis)) {
        findings.set(finding.axis, { marker: finding.marker, body: finding.body });
        lastAxis = finding.axis;
      } else {
        // RF-173: duplicate finding dropped; its continuation lines must
        // not join the kept occurrence.
        lastAxis = null;
      }
      continue;
    }
    const trimmed = line.trim();
    if (trimmed && lastAxis !== null) {
      const f = findings.get(lastAxis)!;
      findings.set(lastAxis, { marker: f.marker, body: `${f.body} ${trimmed}` });
    }
  }

  // RF-174: reinforcement is mandatory, scored, and last.
  const existing = findings.get("reinforcement");
  if (existing === undefined) {
    findings.set("reinforcement", { marker: "reinforcement", body: SYNTHESIZED_REINFORCEMENT });
  } else if (!SCORE_RE.test(existing.body)) {
    findings.set("reinforcement", {
      marker: existing.marker,
      body: `${existing.body} [score: +0]`.trim(),
    });
  }

  const out: string[] = [];
  let n = 0;
  for (const axis of CANONICAL_REFLECTION_AXES) {
    const f = findings.get(axis);
    if (f === undefined) continue;
    n += 1;
    out.push(`${n}. [${f.marker}] ${f.body}`.trimEnd());
  }
  return out.join("\n");
}
