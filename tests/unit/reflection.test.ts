// tests/unit/reflection.test.ts — TDD tests for luarepl [REFLECTION] section.
//
// RF-new: [REFLECTION] section with P4E-style categories.
// RED: these tests MUST fail before implementation, GREEN after.

import { describe, it, expect } from "vitest";
import {
  generateReflection,
  formatReflection,
  type ReflectionInput,
  type ReflectionAnalyzer,
} from "../../src/repl/reflection.js";

// ── Helpers ─────────────────────────────────────────────────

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

// ── Tests ───────────────────────────────────────────────────

describe("generateReflection", () => {
  it("RF-R1: returns ok=true when execution succeeded", () => {
    const result = generateReflection(baseInput());
    expect(result.ok).toBe(true);
  });

  it("RF-R1: returns ok=false when execution failed", () => {
    const result = generateReflection(baseInput({ ok: false, error: "syntax error" }));
    expect(result.ok).toBe(false);
  });

  it("RF-R2: actionSummary contains status and metrics", () => {
    const result = generateReflection(baseInput({ durationMs: 123, outputBytes: 42 }));
    expect(result.actionSummary).toContain("ok");
    expect(result.actionSummary).toContain("123ms");
    expect(result.actionSummary).toContain("42B");
  });

  it("RF-R2: actionSummary shows error status on failure", () => {
    const result = generateReflection(baseInput({ ok: false }));
    expect(result.actionSummary).toContain("error");
  });

  it("RF-R3: includes [what] finding with output line count", () => {
    const result = generateReflection(baseInput({ output: "line1\nline2\nline3\n", outputBytes: 18 }));
    const what = result.findings.find((f) => f.axis === "what");
    expect(what).toBeDefined();
    expect(what!.text).toContain("3 line(s)");
  });

  it("RF-R3: [what] notes no output when outputBytes is 0", () => {
    const result = generateReflection(baseInput({ output: "", outputBytes: 0 }));
    const what = result.findings.find((f) => f.axis === "what");
    expect(what).toBeDefined();
    expect(what!.text).toContain("no output");
  });

  it("RF-R4: [what] reports error message on failure", () => {
    const result = generateReflection(baseInput({ ok: false, error: "timeout exceeded" }));
    const what = result.findings.find((f) => f.axis === "what");
    expect(what).toBeDefined();
    expect(what!.text).toContain("timeout exceeded");
  });

  it("RF-R5: [reinforcement] reports state unchanged when keys match", () => {
    const result = generateReflection(baseInput({ stateKeys: ["a", "b"], prevStateKeys: ["a", "b"] }));
    const rein = result.findings.find((f) => f.axis === "reinforcement");
    expect(rein).toBeDefined();
    expect(rein!.text).toContain("unchanged");
  });

  it("RF-R5: [reinforcement] reports added keys", () => {
    const result = generateReflection(baseInput({ stateKeys: ["a", "b", "c"], prevStateKeys: ["a", "b"] }));
    const rein = result.findings.find((f) => f.axis === "reinforcement");
    expect(rein).toBeDefined();
    expect(rein!.text).toContain("added: c");
  });

  it("RF-R5: [reinforcement] reports removed keys", () => {
    const result = generateReflection(baseInput({ stateKeys: ["a"], prevStateKeys: ["a", "b"] }));
    const rein = result.findings.find((f) => f.axis === "reinforcement");
    expect(rein).toBeDefined();
    expect(rein!.text).toContain("removed: b");
  });

  it("RF-R6: [how_much] reports truncation", () => {
    const result = generateReflection(baseInput({ truncated: true }));
    const how_much = result.findings.find((f) => f.axis === "how_much");
    expect(how_much).toBeDefined();
    expect(how_much!.text).toContain("truncated");
  });

  it("RF-R6: no [how_much] truncation finding when not truncated", () => {
    const result = generateReflection(baseInput({ truncated: false }));
    const how_much = result.findings.find((f) => f.axis === "how_much" && f.text.includes("truncat"));
    expect(how_much).toBeUndefined();
  });

  it("RF-R7: [how_much] warns on slow execution (>30s)", () => {
    const result = generateReflection(baseInput({ durationMs: 35_000 }));
    const how_much = result.findings.find((f) => f.axis === "how_much" && f.text.includes("Slow"));
    expect(how_much).toBeDefined();
  });

  it("RF-R8: [prohibition] detects os.execute", () => {
    const result = generateReflection(baseInput({ input: "os.execute('rm -rf /')" }));
    const proh = result.findings.find((f) => f.axis === "prohibition");
    expect(proh).toBeDefined();
    expect(proh!.text).toContain("destructive");
  });

  it("RF-R8: [prohibition] detects rm -rf", () => {
    const result = generateReflection(baseInput({ input: "sh.run('rm -rf /tmp/test')" }));
    const proh = result.findings.find((f) => f.axis === "prohibition");
    expect(proh).toBeDefined();
  });

  it("RF-R8: no [prohibition] for safe commands", () => {
    const result = generateReflection(baseInput({ input: "print('hello')" }));
    const proh = result.findings.find((f) => f.axis === "prohibition");
    expect(proh).toBeUndefined();
  });

  it("RF-R9: [simplify] warns for long scripts (>50 lines)", () => {
    const longScript = Array(51).fill("print('x')").join("\n");
    const result = generateReflection(baseInput({ input: longScript }));
    const simp = result.findings.find((f) => f.axis === "simplify");
    expect(simp).toBeDefined();
    expect(simp!.text).toContain("51 lines");
  });

  it("RF-R9: no [simplify] for short scripts", () => {
    const result = generateReflection(baseInput({ input: "print('hi')" }));
    const simp = result.findings.find((f) => f.axis === "simplify");
    expect(simp).toBeUndefined();
  });

  it("RF-R10: [why] reports dump failure", () => {
    const result = generateReflection(baseInput({ dumpOk: false }));
    const why = result.findings.find((f) => f.axis === "why");
    expect(why).toBeDefined();
    expect(why!.text).toContain("dump failed");
  });

  it("RF-R11: accepts custom analyzers", () => {
    const custom: ReflectionAnalyzer = () => ({ axis: "who", text: "custom finding" });
    const result = generateReflection(baseInput(), [custom]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.axis).toBe("who");
    expect(result.findings[0]!.text).toBe("custom finding");
  });

  it("RF-R12: analyzers run in order, all contribute", () => {
    const a1: ReflectionAnalyzer = () => ({ axis: "when", text: "first" });
    const a2: ReflectionAnalyzer = () => ({ axis: "where", text: "second" });
    const result = generateReflection(baseInput(), [a1, a2]);
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0]!.text).toBe("first");
    expect(result.findings[1]!.text).toBe("second");
  });
});

describe("formatReflection", () => {
  it("RF-F1: formats findings as numbered list with axis tags", () => {
    const result = generateReflection(baseInput());
    const formatted = formatReflection(result);
    expect(formatted).toMatch(/^\d+\. \[\w+\]/m);
  });

  it("RF-F2: actionSummary is the first line", () => {
    const result = generateReflection(baseInput());
    const formatted = formatReflection(result);
    const firstLine = formatted.split("\n")[0]!;
    expect(firstLine).toBe(result.actionSummary);
  });

  it("RF-F3: returns '(no observations)' when no findings", () => {
    const result = generateReflection(baseInput(), []);
    const formatted = formatReflection(result);
    expect(formatted).toContain("no observations");
  });

  it("RF-F4: all P4E axes are renderable", () => {
    const axes = [
      "reinforcement", "what", "who", "when", "where",
      "why", "how", "how_much", "prohibition", "simplify",
    ] as const;
    for (const axis of axes) {
      const result: import("../../src/repl/reflection.js").ReflectionResult = {
        ok: true,
        actionSummary: "test",
        findings: [{ axis, text: `test for ${axis}` }],
      };
      const formatted = formatReflection(result);
      expect(formatted).toContain(`[${axis}]`);
    }
  });
});
