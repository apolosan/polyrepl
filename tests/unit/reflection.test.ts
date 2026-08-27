// tests/unit/reflection.test.ts — TDD tests for luarepl [REFLECTION] section.
//
// RF-R1..R12: generateReflection tests.
// RF-F1..F4: formatReflection tests.
// RF-S1..S4: score tests for [reinforcement].
// RF-W1..W4: [who] analyzer tests.
// RF-T1..T3: [when] analyzer tests.
// RF-L1..L3: [where] analyzer tests.
// RF-H1..H4: [how] analyzer tests.

import { describe, it, expect } from "vitest";
import {
  generateReflection,
  formatReflection,
  type ReflectionInput,
  type ReflectionAnalyzer,
} from "../../src/repl/reflection.js";

function baseInput(overrides?: Partial<ReflectionInput>): ReflectionInput {
  return {
    input: 'print("hello")',
    output: "hello\n",
    ok: true,
    stateKeys: ["settings"],
    prevStateKeys: ["settings"],
    durationMs: 50,
    scriptBytes: 14,
    outputBytes: 6,
    dumpOk: true,
    ...overrides,
  };
}

// ── Core ────────────────────────────────────────────────────

describe("generateReflection", () => {
  it("RF-R1: returns ok=true when execution succeeded", () => {
    expect(generateReflection(baseInput()).ok).toBe(true);
  });

  it("RF-R1: returns ok=false when execution failed", () => {
    expect(generateReflection(baseInput({ ok: false, error: "syntax error" })).ok).toBe(false);
  });

  it("RF-R2: actionSummary contains status and metrics", () => {
    const r = generateReflection(baseInput({ durationMs: 123, outputBytes: 42 }));
    expect(r.actionSummary).toContain("ok");
    expect(r.actionSummary).toContain("123ms");
    expect(r.actionSummary).toContain("42B");
  });

  it("RF-R2: actionSummary shows error status on failure", () => {
    expect(generateReflection(baseInput({ ok: false })).actionSummary).toContain("error");
  });

  it("RF-R3: includes [what] finding", () => {
    const r = generateReflection(baseInput({ output: "a\nb\nc\n", outputBytes: 6 }));
    const what = r.findings.find((f) => f.axis === "what");
    expect(what).toBeDefined();
    expect(what!.text).toContain("3 line(s)");
  });

  it("RF-R3: [what] notes no output", () => {
    const what = generateReflection(baseInput({ output: "", outputBytes: 0 }))
      .findings.find((f) => f.axis === "what");
    expect(what!.text).toContain("no output");
  });

  it("RF-R4: [what] reports error message on failure", () => {
    const what = generateReflection(baseInput({ ok: false, error: "timeout exceeded" }))
      .findings.find((f) => f.axis === "what");
    expect(what!.text).toContain("timeout exceeded");
  });

  it("RF-R10: [why] reports dump failure", () => {
    const why = generateReflection(baseInput({ dumpOk: false }))
      .findings.find((f) => f.axis === "why");
    expect(why).toBeDefined();
    expect(why!.text).toContain("dump failed");
  });

  it("RF-R10: [why] reports syntax error", () => {
    const why = generateReflection(baseInput({ ok: false, error: "syntax error near 'if'" }))
      .findings.find((f) => f.axis === "why");
    expect(why!.text).toContain("Syntax error");
  });

  it("RF-R11: accepts custom analyzers", () => {
    const custom: ReflectionAnalyzer = () => ({ axis: "who", text: "custom" });
    const r = generateReflection(baseInput(), [custom]);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]!.axis).toBe("who");
  });

  it("RF-R12: analyzers run in order", () => {
    const a1: ReflectionAnalyzer = () => ({ axis: "when", text: "first" });
    const a2: ReflectionAnalyzer = () => ({ axis: "where", text: "second" });
    const r = generateReflection(baseInput(), [a1, a2]);
    expect(r.findings[0]!.text).toBe("first");
    expect(r.findings[1]!.text).toBe("second");
  });
});

// ── [reinforcement] score ───────────────────────────────────

describe("[reinforcement] score", () => {
  it("RF-S1: success with output scores positive", () => {
    const r = generateReflection(baseInput());
    const rein = r.findings.find((f) => f.axis === "reinforcement");
    expect(rein).toBeDefined();
    expect(rein!.score).toBeGreaterThanOrEqual(5);
    expect(rein!.text).toContain("+");
  });

  it("RF-S1: success without output scores lower", () => {
    const r = generateReflection(baseInput({ output: "", outputBytes: 0 }));
    const rein = r.findings.find((f) => f.axis === "reinforcement");
    expect(rein!.score).toBeGreaterThan(0);
    expect(rein!.score).toBeLessThan(7);
  });

  it("RF-S2: failure scores negative", () => {
    const r = generateReflection(baseInput({ ok: false, error: "crash" }));
    const rein = r.findings.find((f) => f.axis === "reinforcement");
    expect(rein!.score).toBeLessThan(0);
  });

  it("RF-S3: truncation reduces score", () => {
    const r = generateReflection(baseInput({ truncated: true }));
    const rein = r.findings.find((f) => f.axis === "reinforcement");
    const r2 = generateReflection(baseInput({ truncated: false }));
    const rein2 = r2.findings.find((f) => f.axis === "reinforcement");
    expect(rein!.score).toBeLessThan(rein2!.score!);
  });

  it("RF-S4: score is clamped to [-10, 10]", () => {
    const worst = generateReflection(baseInput({
      ok: false, error: "fatal", truncated: true, durationMs: 60_000,
    }));
    const rein = worst.findings.find((f) => f.axis === "reinforcement");
    expect(rein!.score).toBeGreaterThanOrEqual(-10);
  });

  it("RF-S4: score comment includes reasons", () => {
    const r = generateReflection(baseInput());
    const rein = r.findings.find((f) => f.axis === "reinforcement");
    expect(rein!.text).toContain("success");
  });
});

// ── [who] ───────────────────────────────────────────────────

describe("[who] analyzer", () => {
  it("RF-W1: detects file operations", () => {
    const r = generateReflection(baseInput({ input: 'fs.read_file("test.txt")' }));
    const who = r.findings.find((f) => f.axis === "who");
    expect(who!.text).toContain("files");
  });

  it("RF-W2: detects shell commands", () => {
    const r = generateReflection(baseInput({ input: "sh.run('ls -la')" }));
    const who = r.findings.find((f) => f.axis === "who");
    expect(who!.text).toContain("system");
  });

  it("RF-W3: detects state changes", () => {
    const r = generateReflection(baseInput({ input: "AGENT_STATE.x = 1" }));
    const who = r.findings.find((f) => f.axis === "who");
    expect(who!.text).toContain("agent state");
  });

  it("RF-W4: reports no side effects for pure code", () => {
    const r = generateReflection(baseInput({ input: "local x = 1 + 2" }));
    const who = r.findings.find((f) => f.axis === "who");
    expect(who!.text).toContain("no external side effects");
  });
});

// ── [when] ──────────────────────────────────────────────────

describe("[when] analyzer", () => {
  it("RF-T1: timeout detected", () => {
    const r = generateReflection(baseInput({ ok: false, error: "execution timed out" }));
    const when = r.findings.find((f) => f.axis === "when");
    expect(when!.text).toContain("timeout");
  });

  it("RF-T2: truncation noted", () => {
    const r = generateReflection(baseInput({ truncated: true }));
    const when = r.findings.find((f) => f.axis === "when");
    expect(when!.text).toContain("truncated");
  });

  it("RF-T3: normal completion", () => {
    const r = generateReflection(baseInput());
    const when = r.findings.find((f) => f.axis === "when");
    expect(when!.text).toContain("normally");
  });
});

// ── [where] ─────────────────────────────────────────────────

describe("[where] analyzer", () => {
  it("RF-L1: extracts file paths", () => {
    const r = generateReflection(baseInput({ input: 'fs.read_file("src/main.ts")' }));
    const where = r.findings.find((f) => f.axis === "where");
    expect(where!.text).toContain("src/main.ts");
  });

  it("RF-L2: reports REPL scope for no paths", () => {
    const r = generateReflection(baseInput({ input: "local x = 1" }));
    const where = r.findings.find((f) => f.axis === "where");
    expect(where!.text).toContain("REPL session");
  });
});

// ── [how] ───────────────────────────────────────────────────

describe("[how] analyzer", () => {
  it("RF-H1: suggests refactoring for long scripts", () => {
    const long = Array(35).fill("print('x')").join("\n");
    const r = generateReflection(baseInput({ input: long }));
    const how = r.findings.find((f) => f.axis === "how");
    expect(how!.text).toContain("helper functions");
  });

  it("RF-H2: suggests fs helpers over io.open", () => {
    const r = generateReflection(baseInput({ input: "local f = io.open('test.txt')" }));
    const how = r.findings.find((f) => f.axis === "how");
    expect(how!.text).toContain("fs.read_file");
  });

  it("RF-H3: suggests sh.run over os.execute", () => {
    const r = generateReflection(baseInput({ input: "os.execute('ls')" }));
    const how = r.findings.find((f) => f.axis === "how");
    expect(how!.text).toContain("sh.run");
  });

  it("RF-H4: no suggestions for clean short scripts", () => {
    const r = generateReflection(baseInput());
    const how = r.findings.find((f) => f.axis === "how");
    expect(how!.text).toContain("No improvement suggestions");
  });
});

// ── formatReflection ────────────────────────────────────────

describe("formatReflection", () => {
  it("RF-F1: numbered list with axis tags", () => {
    expect(formatReflection(generateReflection(baseInput()))).toMatch(/^\d+\. \[\w+\]/m);
  });

  it("RF-F2: actionSummary is first line", () => {
    const r = generateReflection(baseInput());
    expect(formatReflection(r).split("\n")[0]).toBe(r.actionSummary);
  });

  it("RF-F3: no observations when empty", () => {
    expect(formatReflection(generateReflection(baseInput(), []))).toContain("no observations");
  });

  it("RF-F4: score rendered in reinforcement line", () => {
    const r = generateReflection(baseInput());
    const formatted = formatReflection(r);
    expect(formatted).toContain("[score:");
  });

  it("RF-F5: all 10 axes renderable", () => {
    const axes = [
      "reinforcement", "what", "who", "when", "where",
      "why", "how", "how_much", "prohibition", "simplify",
    ] as const;
    for (const axis of axes) {
      const r: import("../../src/repl/reflection.js").ReflectionResult = {
        ok: true, actionSummary: "test",
        findings: [{ axis, text: `test ${axis}`, score: axis === "reinforcement" ? 5 : undefined }],
      };
      expect(formatReflection(r)).toContain(`[${axis}]`);
    }
  });
});
