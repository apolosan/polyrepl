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
// Design pattern: Pure Function (design-patterns MCP 2026-08-29) — a
// side-effect-free string→string transform, unit-testable without any LLM.
// Alternatives discarded: prompt-only enforcement (proven insufficient by
// recurrence), parser-side dedupe only (does not fix the PRINTED envelope).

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

const AXIS_SET: ReadonlySet<string> = new Set(CANONICAL_REFLECTION_AXES);
// Numbered or bare "[axis] text" findings; unknown tags fall through to the
// continuation branch so their content is preserved, never dropped.
const FINDING_RE = /^\s*(?:\d+\.\s*)?\[([a-z_]+)\]\s*(.*)$/;
const SCORE_RE = /\[score:\s*[+-]?\d+\]/;
const SYNTHESIZED_REINFORCEMENT =
  "(synthesized by harness: sub-LLM omitted the mandatory reinforcement line) [score: +0]";

/**
 * Normalize a sub-LLM analysis body: dedupe axes (first wins), join wrapped
 * continuation lines into their parent finding, reorder into the canonical
 * 5W2H sequence, renumber sequentially, and guarantee a scored [reinforcement]
 * line in the final position.
 */
export function normalizeReflectionAnalysis(raw: string): string {
  const findings = new Map<ReflectionAxis, string>();
  let lastAxis: ReflectionAxis | null = null;
  for (const line of raw.split("\n")) {
    const m = FINDING_RE.exec(line);
    if (m && AXIS_SET.has(m[1]!)) {
      const axis = m[1] as ReflectionAxis;
      if (!findings.has(axis)) {
        findings.set(axis, m[2]!.trim());
        lastAxis = axis;
      } else {
        // RF-173: duplicate finding dropped; its continuation lines must not
        // join the kept occurrence.
        lastAxis = null;
      }
      continue;
    }
    const trimmed = line.trim();
    if (trimmed && lastAxis !== null) {
      findings.set(lastAxis, `${findings.get(lastAxis)!} ${trimmed}`);
    }
  }

  // RF-174: reinforcement is mandatory, scored, and last.
  const existing = findings.get("reinforcement");
  if (existing === undefined) {
    findings.set("reinforcement", SYNTHESIZED_REINFORCEMENT);
  } else if (!SCORE_RE.test(existing)) {
    findings.set("reinforcement", `${existing} [score: +0]`.trim());
  }

  const out: string[] = [];
  let n = 0;
  for (const axis of CANONICAL_REFLECTION_AXES) {
    const text = findings.get(axis);
    if (text === undefined) continue;
    n += 1;
    out.push(`${n}. [${axis}] ${text}`.trimEnd());
  }
  return out.join("\n");
}
