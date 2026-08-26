// src/repl/reflection.ts — luarepl-specific execution reflection (P4E-inspired).
//
// After each INPUT execution + OUTPUT capture, the reflection engine analyzes
// the turn and generates a structured [REFLECTION] section with P4E-style
// categories: [reinforcement], 5W2H ([what]/[who]/[when]/[where]/[why]/[how]/[how_much]),
// [prohibition], and [simplify].
//
// Design pattern: Strategy — each analyzer is a pure function (ReflectionAnalyzer)
// that receives ReflectionInput and returns optional ReflectionFinding.
// Chain of Responsibility — analyzers run in order, each contributes findings.
// All analyzers are heuristic (no LLM call required at this layer).

export type ReflectionAxis =
  | "reinforcement"
  | "what"
  | "who"
  | "when"
  | "where"
  | "why"
  | "how"
  | "how_much"
  | "prohibition"
  | "simplify";

export interface ReflectionFinding {
  axis: ReflectionAxis;
  text: string;
}

export interface ReflectionInput {
  /** The Lua script that was executed. */
  input: string;
  /** The captured output (printed results). */
  output: string;
  /** Whether execution succeeded or errored. */
  ok: boolean;
  /** Error message when ok=false. */
  error?: string;
  /** AGENT_STATE keys after execution. */
  stateKeys: string[];
  /** AGENT_STATE keys before execution (for diff). */
  prevStateKeys?: string[];
  /** Duration in milliseconds. */
  durationMs: number;
  /** Script byte length. */
  scriptBytes: number;
  /** Output byte length. */
  outputBytes: number;
  /** Whether output was truncated. */
  truncated?: boolean;
  /** Whether snapshot dump succeeded. */
  dumpOk: boolean;
}

export interface ReflectionResult {
  ok: boolean;
  findings: ReflectionFinding[];
  /** Summary line: "action: <desc> → <status> · <bytes> (<ms>)" */
  actionSummary: string;
}

export type ReflectionAnalyzer = (input: ReflectionInput) => ReflectionFinding | null;

// ── Built-in analyzers ──────────────────────────────────────

const analyzerOutcome: ReflectionAnalyzer = (inp) => {
  if (!inp.ok) {
    return { axis: "what", text: `Execution failed: ${inp.error ?? "unknown error"}` };
  }
  const lineCount = inp.output.split("\n").filter((l) => l.length > 0).length;
  return {
    axis: "what",
    text: inp.outputBytes === 0
      ? "Script executed successfully with no output (print nothing)."
      : `Script executed successfully, produced ${lineCount} line(s) (${inp.outputBytes} bytes).`,
  };
};

const analyzerStateChange: ReflectionAnalyzer = (inp) => {
  const prev = new Set(inp.prevStateKeys ?? []);
  const curr = new Set(inp.stateKeys);
  const added = [...curr].filter((k) => !prev.has(k));
  const removed = [...prev].filter((k) => !curr.has(k));
  if (added.length === 0 && removed.length === 0) {
    return { axis: "reinforcement", text: "AGENT_STATE unchanged this turn." };
  }
  const parts: string[] = [];
  if (added.length > 0) parts.push(`added: ${added.join(", ")}`);
  if (removed.length > 0) parts.push(`removed: ${removed.join(", ")}`);
  return { axis: "reinforcement", text: `AGENT_STATE modified — ${parts.join("; ")}.` };
};

const analyzerTruncation: ReflectionAnalyzer = (inp) => {
  if (!inp.truncated) return null;
  return {
    axis: "how_much",
    text: "Output was truncated — full content written to .agent/last-full-output.log.",
  };
};

const analyzerDuration: ReflectionAnalyzer = (inp) => {
  if (inp.durationMs > 30_000) {
    return { axis: "how_much", text: `Slow execution (${inp.durationMs}ms) — consider optimizing.` };
  }
  return null;
};

const analyzerProhibition: ReflectionAnalyzer = (inp) => {
  const code = inp.input.toLowerCase();
  const dangerous = [
    /\b(os\.execute|io\.popen)\b/,
    /\brm\s+-rf\b/,
    /\bgit\s+push\b/,
    /\bjj\s+(abandon|new)\b/,
    /\bos\.remove\b/,
  ];
  for (const pat of dangerous) {
    if (pat.test(code)) {
      return {
        axis: "prohibition",
        text: "Potentially destructive or irreversible command detected — verify approval.",
      };
    }
  }
  return null;
};

const analyzerSimplify: ReflectionAnalyzer = (inp) => {
  const lines = inp.input.split("\n").length;
  if (lines > 50) {
    return {
      axis: "simplify",
      text: `Script is ${lines} lines — consider splitting into smaller helper functions.`,
    };
  }
  return null;
};

const analyzerDump: ReflectionAnalyzer = (inp) => {
  if (!inp.dumpOk) {
    return {
      axis: "why",
      text: "Snapshot dump failed — state may not persist to next turn.",
    };
  }
  return null;
};

const DEFAULT_ANALYZERS: ReflectionAnalyzer[] = [
  analyzerOutcome,
  analyzerStateChange,
  analyzerTruncation,
  analyzerDuration,
  analyzerProhibition,
  analyzerSimplify,
  analyzerDump,
];

// ── Public API ──────────────────────────────────────────────

export function generateReflection(
  inp: ReflectionInput,
  analyzers: ReflectionAnalyzer[] = DEFAULT_ANALYZERS,
): ReflectionResult {
  const status = inp.ok ? "ok" : "error";
  const actionSummary = `action: lua script → ${status} · ${inp.outputBytes}B (${inp.durationMs}ms)`;
  const findings: ReflectionFinding[] = [];
  for (const analyzer of analyzers) {
    const finding = analyzer(inp);
    if (finding) findings.push(finding);
  }
  return { ok: inp.ok, findings, actionSummary };
}

export function formatReflection(result: ReflectionResult): string {
  if (result.findings.length === 0) {
    return `${result.actionSummary}\nanalysis: (no observations)`;
  }
  const lines = result.findings.map((f, i) => `${i + 1}. [${f.axis}] ${f.text}`);
  return `${result.actionSummary}\nanalysis:\n${lines.join("\n")}`;
}
