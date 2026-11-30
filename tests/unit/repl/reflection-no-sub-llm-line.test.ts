// RF-3117 (owner amendment 2026-11-29, supersedes the RF-3116 deterministic floor): when stage A of the
// [REFLECTION] produced no prose, the analysis body is ONE localized line — no evidence dump (status,
// duration, sizes, state diff, language, reason) and no deterministic 5W2H questions. The stage B verdict,
// when the model gave one, still follows it (RF-NARR-SCORE-01: never fabricated), and the typed cause
// stays on the result for the learner (RF-IO-15).
import { describe, expect, it } from "vitest";
import { mergeReflectionStages } from "../../../src/repl/reflection-stages.js";
import { formatReflection } from "../../../src/repl/reflection.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
import type { NarrativeDegradationCause } from "../../../src/repl/degradation-cause.js";

const ok = { input: "const raw = fs.readFileSync('data/in.csv');\nwrite(parse(raw));", output: "done", ok: true, stateKeys: [], durationMs: 42, scriptBytes: 140, outputBytes: 4, dumpOk: true };
const failed = { ...ok, ok: false, error: "ENOENT: no such file 'data/in.csv'" };
const CAUSES: NarrativeDegradationCause[] = ["budget", "provider", "reasoning-only", "truncated", "no-model"];
const LINE = { "en-us": "- analysis: (no sub-LLM output)", "pt-br": "- análise: (sem saída sub-LLM)" } as const;
const LOCALES = Object.keys(LINE) as Array<keyof typeof LINE>;
const VERDICT = "1. [reinforcement] The report was written. [score:+6]";
const merge = (inp: typeof ok, locale: keyof typeof LINE, cause: NarrativeDegradationCause, verdict?: string) =>
  mergeReflectionStages(
    { analysis: "", llmUsed: false, cause },
    verdict ? { reinforcementLine: verdict, llmUsed: true } : { llmUsed: false, cause },
    inp,
    locale,
    "js",
  );
const grid = LOCALES.flatMap((l) => CAUSES.flatMap((c) => [[l, c, ok], [l, c, failed]] as const));

describe("RF-3117 degraded [REFLECTION] analysis is one localized line", () => {
  it.each(grid)("RF-3117: %s / %s → the analysis is exactly the localized line", (locale, cause, inp) => {
    expect(merge(inp, locale, cause).analysis).toBe(LINE[locale]);
  });
  it.each(grid)("RF-3117: %s / %s → no evidence dump and no deterministic 5W2H question survives", (locale, cause, inp) => {
    const body = formatReflection(merge(inp, locale, cause));
    expect(body).not.toMatch(/^- (status|duration_ms|input_bytes|output_bytes|state_diff|language|reason):/m);
    expect(body).not.toMatch(/deterministic|determinística|5W2H/);
    expect(body).not.toMatch(/^- \[[^\]]+\] .*\?$/m);
  });
  it.each(LOCALES)("RF-3117: %s → the action line is rendered exactly once, above the analysis", (locale) => {
    const body = formatReflection(merge(failed, locale, "provider"));
    expect(body.split("\n").filter((l) => l.startsWith("action: ")).length).toBe(1);
    expect(body.endsWith(LINE[locale])).toBe(true);
  });
  it.each(LOCALES)("RF-3117 / RF-NARR-SCORE-01: %s → a model verdict follows the line and keeps its score", (locale) => {
    const merged = merge(ok, locale, "budget", VERDICT);
    expect(merged.analysis).toBe(`${LINE[locale]}\n${VERDICT}`);
    expect(parseReinforcementScore(formatReflection(merged))).toBe(6);
  });
  it.each(CAUSES)("RF-3117 / RF-IO-15: cause %s stays typed on the result and no score is invented", (cause) => {
    const merged = merge(ok, "en-us", cause);
    expect(merged.cause).toBe(cause);
    expect(merged.llmUsed).toBe(false);
    expect(parseReinforcementScore(formatReflection(merged))).toBeUndefined();
  });
});
