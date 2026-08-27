// src/repl/reflection.ts — luarepl-specific execution reflection (P4E-inspired).
//
// After each INPUT execution + OUTPUT capture, the reflection engine analyzes
// the turn and generates a structured [REFLECTION] section with P4E-style
// categories: [reinforcement] (score -10..+10 + comment), 5W2H, [prohibition], [simplify].
//
// Design pattern: Strategy — each analyzer is a pure function (ReflectionAnalyzer)
// that receives ReflectionInput and returns optional ReflectionFinding.
// Chain of Responsibility — analyzers run in order, each contributes findings.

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
  /** Optional score for [reinforcement] axis: -10 (harmful) to +10 (excellent). */
  score?: number;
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

/** [what] — execution outcome, output line count, error messages. */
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

/** [reinforcement] — LLM-style score (-10..+10) + brief comment on the action. */
const analyzerReinforcement: ReflectionAnalyzer = (inp) => {
  let score = 0;
  const reasons: string[] = [];

  // Base score from outcome
  if (inp.ok) {
    score += inp.outputBytes > 0 ? 7 : 4;
    reasons.push(inp.outputBytes > 0 ? "success with output" : "success, no output");
  } else {
    score -= 5;
    reasons.push("execution failed");
  }

  // Truncation penalty
  if (inp.truncated) {
    score -= 1;
    reasons.push("output truncated");
  }

  // Slow execution penalty
  if (inp.durationMs > 30_000) {
    score -= 2;
    reasons.push("slow execution");
  }

  // State change bonus (action had effect)
  const prev = new Set(inp.prevStateKeys ?? []);
  const curr = new Set(inp.stateKeys);
  const stateChanged = [...curr].some((k) => !prev.has(k)) || [...prev].some((k) => !curr.has(k));
  if (stateChanged) {
    score += 1;
    reasons.push("state modified");
  }

  // Output quality heuristic
  if (inp.ok && inp.outputBytes > 0) {
    const hasErrors = /error|exception|fail/i.test(inp.output);
    if (hasErrors) {
      score -= 2;
      reasons.push("output contains error patterns");
    }
  }

  // Clamp to [-10, 10]
  score = Math.max(-10, Math.min(10, score));

  return {
    axis: "reinforcement",
    text: `Score: ${score > 0 ? "+" : ""}${score}/10 — ${reasons.join(", ")}.`,
    score,
  };
};

/** [who] — who/what is affected by this action. */
const analyzerWho: ReflectionAnalyzer = (inp) => {
  const code = inp.input;
  const affected: string[] = [];

  if (/\b(fs\.|io\.|file|read_file|write_file|os\.remove)\b/i.test(code)) {
    affected.push("files/directories");
  }
  if (/\b(sh\.|os\.execute|io\.popen|proc\.|shell)\b/i.test(code)) {
    affected.push("system processes");
  }
  if (/\b(AGENT_STATE|state\.set|state\.get)\b/i.test(code)) {
    affected.push("agent state");
  }
  if (/\b(mcp\.|web\.|curl)\b/i.test(code)) {
    affected.push("external services");
  }
  if (/\b(session\.|repl)\b/i.test(code)) {
    affected.push("REPL session");
  }

  if (affected.length === 0) {
    return { axis: "who", text: "Agent context (no external side effects detected)." };
  }
  return { axis: "who", text: `Affected: ${affected.join(", ")}.` };
};

/** [when] — when/under what conditions this action matters. */
const analyzerWhen: ReflectionAnalyzer = (inp) => {
  if (!inp.ok) {
    if (/timeout|timed out/i.test(inp.error ?? "")) {
      return { axis: "when", text: "Action failed due to timeout — retry may help." };
    }
    return { axis: "when", text: "Action failed — investigate error before retrying." };
  }
  if (inp.truncated) {
    return { axis: "when", text: "Output was truncated — review full content in .agent/last-full-output.log." };
  }
  if (inp.durationMs > 10_000) {
    return { axis: "when", text: "Long-running action — consider breaking into smaller steps." };
  }
  return { axis: "when", text: "Action completed normally within expected timeframe." };
};

/** [where] — where (files, locations, contexts) this action applies. */
const analyzerWhere: ReflectionAnalyzer = (inp) => {
  const code = inp.input;
  const locations: string[] = [];

  // Extract file paths from code
  const pathMatches = code.match(/["']([\/\w.\-]+\.\w+)["']/g);
  if (pathMatches) {
    const unique = [...new Set(pathMatches.map((p) => p.replace(/["']/g, "")))];
    locations.push(...unique.slice(0, 3)); // cap at 3
  }

  if (locations.length === 0) {
    return { axis: "where", text: "Within the REPL session scope." };
  }
  return { axis: "where", text: `Locations: ${locations.join(", ")}.` };
};

/** [how] — how this action could be improved or optimized. */
const analyzerHow: ReflectionAnalyzer = (inp) => {
  const suggestions: string[] = [];
  const code = inp.input;

  if (code.split("\n").length > 30) {
    suggestions.push("Script is long — consider extracting into helper functions");
  }
  if (/\b(io\.open|io\.read|io\.write)\b/.test(code)) {
    suggestions.push("Use fs.read_file/fs.write_file helpers for safer file I/O");
  }
  if (/\b(os\.execute)\b/.test(code) && !/\b(sh\.run)\b/.test(code)) {
    suggestions.push("Use sh.run() for better error capture and exit code handling");
  }
  if (inp.durationMs > 5_000 && inp.ok) {
    suggestions.push("Consider caching results or using rlm helpers for large data");
  }
  if (inp.outputBytes > 10_000) {
    suggestions.push("Large output — use text.peek or text.truncate to inspect selectively");
  }

  if (suggestions.length === 0) {
    return { axis: "how", text: "No improvement suggestions — action looks clean." };
  }
  return { axis: "how", text: suggestions.join("; ") + "." };
};

/** [how_much] — impact/scale metrics. */
const analyzerHowMuch: ReflectionAnalyzer = (inp) => {
  const metrics: string[] = [];
  metrics.push(`${inp.scriptBytes}B script`);
  metrics.push(`${inp.outputBytes}B output`);
  metrics.push(`${inp.durationMs}ms`);

  if (inp.truncated) {
    metrics.push("output truncated");
  }
  if (inp.durationMs > 30_000) {
    metrics.push("SLOW");
  }

  return { axis: "how_much", text: `Impact: ${metrics.join(", ")}.` };
};

/** [prohibition] — does this action violate any rules? */
const analyzerProhibition: ReflectionAnalyzer = (inp) => {
  const code = inp.input.toLowerCase();
  const dangerous = [
    [/\b(os\.execute|io\.popen)\b/, "shell command without sh.run safety"],
    [/\brm\s+-rf\b/, "recursive delete"],
    [/\bgit\s+push\b/, "git push (agent uses jj)"],
    [/\bjj\s+(abandon|new)\b/, "jj destructive operation"],
    [/\bos\.remove\b/, "direct file removal"],
    [/\bpassword|secret|api.?key|token\b/i, "potential secret in code"],
  ];
  for (const [pat, desc] of dangerous) {
    if (pat.test(code)) {
      return {
        axis: "prohibition",
        text: `Restriction check: ${desc} detected — verify approval before proceeding.`,
      };
    }
  }
  return null;
};

/** [simplify] — is there a simpler way? */
const analyzerSimplify: ReflectionAnalyzer = (inp) => {
  const lines = inp.input.split("\n").length;
  if (lines > 50) {
    return {
      axis: "simplify",
      text: `Script is ${lines} lines — consider splitting into smaller, focused scripts.`,
    };
  }
  if (lines > 20 && inp.ok && inp.outputBytes === 0) {
    return {
      axis: "simplify",
      text: `${lines}-line script produced no output — verify the logic is intentional.`,
    };
  }
  return null;
};

/** [why] — why did this happen / what went wrong? */
const analyzerWhy: ReflectionAnalyzer = (inp) => {
  if (!inp.dumpOk) {
    return {
      axis: "why",
      text: "Snapshot dump failed — state may not persist to next turn.",
    };
  }
  if (!inp.ok) {
    // Extract the most relevant error context
    const err = inp.error ?? "unknown";
    if (/syntax/i.test(err)) {
      return { axis: "why", text: `Syntax error in Lua script: ${err}` };
    }
    if (/timeout/i.test(err)) {
      return { axis: "why", text: `Script exceeded time limit: ${err}` };
    }
    return { axis: "why", text: `Script error: ${err}` };
  }
  return null;
};

const DEFAULT_ANALYZERS: ReflectionAnalyzer[] = [
  analyzerOutcome,
  analyzerReinforcement,
  analyzerWho,
  analyzerWhen,
  analyzerWhere,
  analyzerHowMuch,
  analyzerProhibition,
  analyzerSimplify,
  analyzerHow,
  analyzerWhy,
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
  const lines = result.findings.map((f, i) => {
    const scoreStr = f.score !== undefined ? ` [score: ${f.score > 0 ? "+" : ""}${f.score}]` : "";
    return `${i + 1}. [${f.axis}]${scoreStr} ${f.text}`;
  });
  return `${result.actionSummary}\nanalysis:\n${lines.join("\n")}`;
}
