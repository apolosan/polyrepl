// tests/unit/repl/reflection-deterministic-floor.test.ts
//
// RF-3116 (I10 / owner decision D6 of docs/5W2H_SUBSECTION_OPTIMIZATION.html): when no model produced
// the 5W2H prose, the [REFLECTION] still carries 5W2H content — deterministic questions derived from
// the script and its result — and never reads as an error ("unavailable", "failed"). The typed cause
// stays VISIBLE and localized (RF-IO-15), the WASM-mirrored evidence body is unchanged, the verdict is
// never fabricated (RF-NARR-SCORE-01), and the degraded body keeps exactly one NUMBERED line
// (RF-NARR-ENUM-02): the deterministic questions are bullet items.
import { describe, expect, it } from "vitest";
import { mergeReflectionStages, deterministicReflectionAxes } from "../../../src/repl/reflection-stages.js";
import { formatReflection } from "../../../src/repl/reflection.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
import type { NarrativeDegradationCause } from "../../../src/repl/degradation-cause.js";

const SCRIPT = [
  "const raw = fs.readFileSync('data/input.csv', 'utf8');",
  "const rows = parseCsv(raw);",
  "fs.writeFileSync('out/report.json', JSON.stringify(rows));",
].join("\n");
const ok = { input: SCRIPT, output: "done", ok: true, stateKeys: [], durationMs: 42, scriptBytes: 140, outputBytes: 4, dumpOk: true };
const failed = { ...ok, ok: false, error: "ENOENT: no such file 'data/input.csv'" };
const VERDICT = "1. [reinforcement] The report was written. [score:+6]";
const CAUSES: NarrativeDegradationCause[] = ["budget", "provider", "reasoning-only", "truncated", "no-model"];

function degraded(inp = ok, locale?: "pt-br" | "en-us", cause: NarrativeDegradationCause = "provider", verdict?: string) {
  return formatReflection(
    mergeReflectionStages(
      { analysis: "", llmUsed: false, cause },
      verdict ? { reinforcementLine: verdict, llmUsed: true } : { llmUsed: false, cause },
      inp,
      locale,
      "js",
    ),
  );
}
const bullets = (body: string) => body.split("\n").filter((l) => /^- \[[^\]]+\] .+\?$/.test(l));

describe("RF-3116 deterministic 5W2H floor", () => {
  it.each(CAUSES)("RF-3116: cause %s still yields grounded 5W2H questions", (cause) => {
    const body = degraded(ok, undefined, cause);
    const qs = bullets(body);
    expect(qs.length).toBeGreaterThanOrEqual(3);
    expect(body).toMatch(/^- \[what\] .*readFileSync\('data\/input\.csv', 'utf8'\).*\?$/m);
    expect(body).toMatch(/^- \[where\] .*data\/input\.csv.*out\/report\.json.*\?$/m);
    expect(body).toMatch(/^- \[how\] .*readFileSync.*parseCsv.*writeFileSync.*\?$/m);
    expect(body).toMatch(/^- \[how_much\] .*140 B.*4 B.*\?$/m);
  });

  it("RF-3116: a failing script gets a [why] question that quotes the error", () => {
    expect(degraded(failed)).toMatch(/^- \[why\] .*ENOENT: no such file 'data\/input\.csv'.*\?$/m);
    expect(degraded(ok)).not.toMatch(/^- \[why\]/m);
  });

  it("RF-3116: the questions follow the canonical 5W2H order", () => {
    const axes = bullets(degraded(failed)).map((l) => /^- \[([^\]]+)\]/.exec(l)![1]);
    const order = ["what", "who", "when", "where", "why", "how", "how_much", "simplify", "prohibition"];
    expect(axes).toEqual([...axes].sort((a, b) => order.indexOf(a!) - order.indexOf(b!)));
  });

  it.each([
    ["en-us", /deterministic 5W2H reading/, /unavailable|failed:/i],
    ["pt-br", /leitura 5W2H determinística/, /indisponível|falha na geração/i],
  ] as const)("RF-3116 / RF-IO-15: %s names the cause without error wording", (locale, provenance, errorWording) => {
    const body = degraded(ok, locale, "budget");
    expect(body).toMatch(provenance);
    expect(body).not.toMatch(errorWording);
    // The typed cause stays visible, in the active locale.
    expect(body).toContain(locale === "pt-br" ? "prazo narrativo esgotado" : "narrative deadline exceeded");
  });

  it("RF-3116: pt-br questions use the localized axis markers", () => {
    const body = degraded(ok, "pt-br");
    expect(body).toMatch(/^- \[o que\] .+\?$/m);
    expect(body).not.toMatch(/^- \[what\]/m);
  });

  it("RF-NARR-ENUM-02 (regression): with a model verdict the degraded body has exactly ONE numbered line", () => {
    const body = degraded(ok, undefined, "provider", VERDICT);
    expect(body.split("\n").filter((l) => /^\d+\.\s/.test(l))).toEqual([VERDICT]);
    expect(parseReinforcementScore(body)).toBe(6);
  });

  it("RF-NARR-SCORE-01 (regression): without a model verdict no score is ever published", () => {
    const body = degraded(ok, undefined, "provider");
    expect(parseReinforcementScore(body)).toBeUndefined();
    expect(body).not.toMatch(/\[score:/);
  });

  it("RF-NARR-RES-06 (regression): the WASM-mirrored evidence body is still present verbatim", () => {
    const body = degraded(ok);
    for (const line of ["- status: ok", "- duration_ms: 42", "- input_bytes: 140", "- output_bytes: 4", "- language: js"]) {
      expect(body).toContain(line);
    }
  });

  it("RF-3116: the floor is deterministic — identical evidence, identical text", () => {
    expect(degraded(failed, "pt-br", "budget")).toBe(degraded(failed, "pt-br", "budget"));
  });

  it("RF-3116: a one-line script without paths or calls still gets what + how_much, nothing invented", () => {
    const axes = deterministicReflectionAxes({ ...ok, input: "x = 1", scriptBytes: 5 }, "lua");
    expect(axes.map((a) => a.axis)).toEqual(["what", "how_much"]);
  });

  it("RF-3116: a model-backed reflection never carries the deterministic questions", () => {
    const body = formatReflection(
      mergeReflectionStages({ analysis: "1. [what] Which CSV is parsed?", llmUsed: true }, { reinforcementLine: VERDICT, llmUsed: true }, ok, undefined, "js"),
    );
    expect(bullets(body)).toEqual([]);
    expect(body).not.toMatch(/deterministic 5W2H reading/);
  });
});
