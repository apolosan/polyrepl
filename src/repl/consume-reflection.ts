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

export function consumeReflection(prose: ReflectionProse): NextActionPlan {
  const score = clampScore(prose.score);
  const priority = scoreToPriority(score);
  const subsections = parseSubsections(prose.raw ?? "");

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

function parseSubsections(raw: string): ParsedSubsections {
  const result = emptySubsections();
  if (!raw) return result;
  const seen = new Set<SubsectionKey>();
  for (const line of raw.split("\n")) {
    for (const key of CANONICAL_SUBSECTIONS) {
      // Consume any prefix (numbering, leading whitespace) up to and including
      // the [key] marker plus any trailing whitespace, so the captured body is
      // the actual content the agent must act on.
      const re = new RegExp(`.*\\[${key}\\]\\s*`);
      if (re.test(line)) {
        // Uniqueness invariant (RF-170.unique): drop repeats of the same key.
        // The first occurrence is kept; subsequent matches are silently
        // discarded. The parser NEVER throws on duplicate subsections.
        if (!seen.has(key)) {
          result[key].push(line.replace(re, "").trim());
          seen.add(key);
        }
        break;
      }
    }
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
