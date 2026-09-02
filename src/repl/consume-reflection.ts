// src/repl/consume-reflection.ts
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

import { CATALOGS, type LocaleId } from "../i18n/index.js";

export interface ReflectionProse {
  readonly raw: string;
  readonly score: number | null;
}

export type Priority =
  | "restore"
  | "close-gaps"
  | "surgical-fix"
  | "conserve"
  | "lock-in";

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
export const CANONICAL_SUBSECTIONS = [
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

export type SubsectionKey = (typeof CANONICAL_SUBSECTIONS)[number];

/**
 * Per-key content captured from the prose, in declaration order
 * (NOT the order keys appear in the raw text). Each entry is the
 * list of body strings extracted from lines whose marker matched
 * that key — for the current policy this is either 0 or 1 entry per key.
 */
interface ParsedSubsections {
  what: string[];
  why: string[];
  where: string[];
  when: string[];
  who: string[];
  how: string[];
  how_much: string[];
  simplify: string[];
  prohibition: string[];
  reinforcement: string[];
}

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

/**
 * Diacritic-insensitive, case-insensitive marker normalization (see
 * normalize-reflection.ts for the contract). Same NFD + strip-combining-
 * marks approach so [o que] and [o que] resolve to the same key.
 */
function normalizeMarker(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/**
 * Build the marker -> canonical-key registry for the given locale (or
 * cross-locale when omitted). Same precedence rules as the normalizer:
 * canonical English baseline, then active-locale localized forms, then
 * cross-locale fallback.
 */
function buildMarkerKeyResolver(locale?: LocaleId): (marker: string) => SubsectionKey | null {
  const map = new Map<string, SubsectionKey>();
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
  for (const loc of Object.keys(CATALOGS) as LocaleId[]) {
    if (loc === locale) continue;
    for (const key of CANONICAL_SUBSECTIONS) {
      const localized = CATALOGS[loc]?.[`subsection.marker.${key}`];
      if (typeof localized === "string" && localized.length > 0) {
        const k = normalizeMarker(localized);
        if (!map.has(k)) map.set(k, key);
      }
    }
  }
  return (marker: string) => map.get(normalizeMarker(marker)) ?? null;
}

const _consumeResolverCache = new Map<string, (marker: string) => SubsectionKey | null>();
function getConsumeResolver(locale?: LocaleId): (marker: string) => SubsectionKey | null {
  const cacheKey = locale ?? "__any__";
  let r = _consumeResolverCache.get(cacheKey);
  if (r === undefined) {
    r = buildMarkerKeyResolver(locale);
    _consumeResolverCache.set(cacheKey, r);
  }
  return r;
}

/** Reset the consume-resolver cache (test isolation). */
export function resetConsumeResolverForTests(): void {
  _consumeResolverCache.clear();
}

export function consumeReflection(
  prose: ReflectionProse,
  locale?: LocaleId,
): NextActionPlan {
  const score = clampScore(prose.score);
  const priority = scoreToPriority(score);
  const subsections = parseSubsections(prose.raw ?? "", locale);

  // Build consideredSubsections in canonical order. Uniqueness is enforced
  // by the parser (parseSubsections tracks a Set of seen keys).
  const presentSubsections: SubsectionKey[] = [];
  for (const key of CANONICAL_SUBSECTIONS) {
    if (subsections[key].length > 0) presentSubsections.push(key);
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
  } as const satisfies NextActionPlan;
  return plan;
}

function clampScore(s: number | null | undefined): number {
  if (s === null || s === undefined || Number.isNaN(s)) return 0;
  return Math.max(-10, Math.min(10, Math.round(s)));
}

function scoreToPriority(score: number): Priority {
  if (score <= 0) return "restore";
  if (score <= 6) return "close-gaps";
  if (score <= 8) return "surgical-fix";
  if (score === 9) return "conserve";
  return "lock-in";
}

function scoreToRisk(score: number): RiskLevel {
  if (score >= 7) return "minimal";
  if (score >= 4) return "low";
  if (score >= 1) return "moderate";
  return "high";
}

function emptySubsections(): ParsedSubsections {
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

function parseSubsections(raw: string, locale?: LocaleId): ParsedSubsections {
  const result = emptySubsections();
  if (!raw) return result;
  const resolver = getConsumeResolver(locale);
  const seen = new Set<SubsectionKey>();
  // Match `N. [marker] body...` — marker is anything up to the closing `]`
  // (so localized forms with spaces / diacritics match).
  const LINE_RE = /^\s*(?:\d+\.\s*)?\[([^\]]+)\]\s*/;
  for (const line of raw.split("\n")) {
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const marker = m[1]!.trim();
    const key = resolver(marker);
    if (key === null) continue; // unknown marker — silently skipped
    if (seen.has(key)) continue; // RF-170.unique — first wins
    // Strip the leading "N. [key] " prefix from the line to capture body.
    const body = line.replace(LINE_RE, "").trim();
    result[key].push(body);
    seen.add(key);
  }
  return result;
}

function firstStepFor(
  priority: Priority,
  subsections: ParsedSubsections,
): string {
  // Prefer the most specific signal: a named [why] (cause) for restore, or
  // a named [what] (gap) for close-gaps/surgical-fix. This keeps the
  // firstStep concrete instead of generic when evidence is available.
  const why: string | undefined = subsections.why[0];
  const what: string | undefined = subsections.what[0];
  switch (priority) {
    case "restore":
      if (why !== undefined) return `restore: fix ${why}`;
      if (what !== undefined) return `restore: address ${what}`;
      return "restore: investigate regression";
    case "close-gaps":
      if (what !== undefined) return `close-gap: address ${what}`;
      return "close-gap: review [what] section";
    case "surgical-fix":
      if (what !== undefined) return `surgical-fix: ${what}`;
      return "surgical-fix: minimal targeted change";
    case "conserve":
      return "conserve: commit/finalize without risky changes";
    case "lock-in":
      return "lock-in: no further improvement possible";
    default: {
      const _exhaustive: never = priority;
      return _exhaustive;
    }
  }
}
