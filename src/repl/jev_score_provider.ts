// src/repl/jev_score_provider.ts
//
// RF-typesafeai-score-provider: TS adapter that fills the JevScoreDeps seam
// in src/repl/reflection.ts. Calls the Python helper helpers.jev_score.score_reflection
// via the PYREPL kernel and parses the JSON shape into JevScoreResult.
//
// Bug being fixed (pi_debug_typesafeai_round4_session):
//   Even when TYPESAFE_API_KEY is loaded into process.env, the production callers
//   (luarepl.ts:358, pyrepl.ts:451) did not pass `jevDeps` to generateReflection,
//   so the Jev path was unreachable. This TS adapter fills the seam in production
//   by running a tiny Python snippet that imports the helper and prints JSON.
//
// Contract:
//   input  : JevScoreProviderInput (subset of ReflectionInput)
//   output : { score: number | null, reason?: string }   — never throws
//
// Scale (RF-typesafeai-score-direct-scale): the score is the expected value the Python
// helper computed DIRECTLY on the integer [-10, +10] scale; this adapter only clamps
// defensively to that band — there is no [0, 3] remap here.
//
// Failure modes (all returned, never raised):
//   "no_kernel"     — kernel handle is undefined (Lua mode / no PYREPL)
//   "kernel_error"  — kernel.execute() threw
//   "empty_output"  — kernel returned "" or whitespace
//   "invalid_json"  — kernel returned non-JSON or non-string
//   "null_score"    — JSON has score=null (passes reason through if present)
//   "out_of_range"  — score < -10 or > +10 before clamping is a defensive check
//
// Design patterns:
//   - Adapter : wraps PYREPL kernel.execute(code) into a typed async function
//   - Façade  : createJevScoreProvider hides the transport (Python / future HTTP)
//   - Strategy: same surface as ReflectionLlmQuery but for a different provider
//
// Reference:
//   src/python/helpers/jev_score.py — the Python helper this adapter wraps.

/** Subset of ReflectionInput that helpers.jev_score.score_reflection accepts. */
export interface JevScoreProviderInput {
  ok: boolean;
  error?: string;
  durationMs?: number;
  scriptBytes?: number;
  outputBytes?: number;
  outputTruncated?: boolean;
  stateKeys?: string[];
  prevStateKeys?: string[];
  /** RF-J1: literal script text, minified + sent to Jev for execution-quality scoring. */
  input?: string;
  /** RF-J2: literal REPL output, minified + sent to Jev for execution-quality scoring. */
  output?: string;
}

/** Failure / null outcome returned by scoreReflection. */
export type JevScoreFailureReason =
  | "no_kernel"
  | "kernel_error"
  | "empty_output"
  | "invalid_json"
  | "null_score"
  | "out_of_range";

/**
 * Provider result shape. score is null on any failure; reason is set on failure.
 * Mirrors src/repl/reflection.ts::JevScoreResult for type compat.
 */
export interface JevScoreProviderResult {
  score: number | null;
  reason?: string;
}

/** Minimal kernel contract — kept tiny so tests can mock it. */
export interface JevScoreProviderKernel {
  execute: (code: string) => Promise<unknown>;
}

/** The actual provider (the Strategy object that reflection.ts receives). */
export interface JevScoreProvider {
  scoreReflection: (input: JevScoreProviderInput) => Promise<JevScoreProviderResult>;
}

const SCORE_MIN = -10;
const SCORE_MAX = 10;

/**
 * Build the Python snippet that imports helpers.jev_score and prints a single
 * JSON line. The snippet is intentionally self-contained (no helpers package
 * side-effects beyond the targeted import) so the helpers/__init__.py framework
 * auto-register noise does not leak into stderr.
 *
 * The evidence is embedded as a Python STRING LITERAL, never as a Python dict
 * literal: `json.loads` requires double-quoted property names, so substituting
 * the JSON quotes (`replace(/"/g, "'")`) produced a `JSONDecodeError` that
 * aborted the snippet BEFORE its `print` — every production turn then reported
 * `(Jev unavailable: invalid_json)` and the [reinforcement] axis silently fell
 * back to the sub-LLM self-score (RF-typesafeai-score-snippet-literal).
 *
 * Serialization: JSON.stringify yields a valid JS/JSON string literal, and every
 * character that JSON escapes (backslash, quote, newline, tab, control chars) is
 * escaped identically inside a Python double-quoted literal. The single
 * remaining gap is Python's own line separators (U+2028/U+2029), which JSON
 * leaves raw and Python would accept as a physical newline — they are escaped
 * explicitly.
 */
function pythonStringLiteral(value: string): string {
  return JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function buildSnippet(evidenceJson: string): string {
  return [
    "import sys, json",
    "from helpers import jev_score",
    `evidence = json.loads(${pythonStringLiteral(evidenceJson)})`,
    "result = jev_score.score_reflection(evidence)",
    "print(json.dumps(result))",
  ].join("\n");
}

function clampScore(value: number): number {
  return Math.max(SCORE_MIN, Math.min(SCORE_MAX, value));
}

/**
 * Try to parse a JSON string into JevScoreProviderResult. Returns null on parse
 * error so the caller can produce a structured failure (never throws).
 */
function parseProviderJson(raw: string): JevScoreProviderResult | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  const obj = data as Record<string, unknown>;
  if (!("score" in obj)) {
    return null;
  }
  const score = obj.score;
  const reason = typeof obj.reason === "string" ? obj.reason : undefined;
  if (score === null || score === undefined) {
    return { score: null, reason: reason ?? "null_score" };
  }
  if (typeof score !== "number" || !Number.isFinite(score)) {
    return { score: null, reason: reason ?? "invalid_score_type" };
  }
  return { score: clampScore(score), reason };
}

/**
 * Factory — creates a JevScoreProvider bound to a specific PYREPL kernel.
 * Production callers in luarepl.ts / pyrepl.ts pass the real kernel; tests pass
 * a vi.fn() mock.
 */
/**
 * Extract the score payload from the kernel stream (stdout + stderr merged).
 *
 * The snippet prints exactly ONE JSON line, but `helpers.jev_score` writes its own
 * diagnostics to stderr, which the PYREPL kernel folds into the captured output —
 * a pristine-JSON demand therefore reported every diagnostic as `invalid_json`.
 *
 * Strategy, in order (the LAST scored object wins — it is the one the snippet printed):
 *   1. single-line candidates, scanned from the end (the common case)
 *   2. balanced-brace candidates, scanned from the end (multi-line payloads)
 * Returns "" when no candidate carries a usable score, so the caller keeps
 * reporting `invalid_json`.
 */
function extractPayload(text: string): string {
  for (const candidate of payloadCandidates(text)) {
    if (candidate && parseProviderJson(candidate) !== null) return candidate;
  }
  return "";
}

/** Candidate JSON snippets, last-first. Lazy: the brace scan runs only if needed. */
function* payloadCandidates(text: string): Generator<string> {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (line.length >= 2 && line.startsWith("{")) yield line;
  }

  const spans: string[] = [];
  const openings: number[] = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") openings.push(i);
    else if (ch === "}") {
      const start = openings.pop();
      if (start !== undefined) spans.push(text.slice(start, i + 1));
    }
  }
  for (let i = spans.length - 1; i >= 0; i -= 1) yield spans[i] ?? "";
}

export function createJevScoreProvider(
  kernel: JevScoreProviderKernel | undefined,
): JevScoreProvider {
  return {
    async scoreReflection(input: JevScoreProviderInput): Promise<JevScoreProviderResult> {
      // 1. No kernel (e.g. Lua mode without a PYREPL backend).
      if (!kernel || typeof kernel.execute !== "function") {
        return { score: null, reason: "no_kernel" };
      }

      // 2. Build the snippet + JSON payload. Defensive against weird inputs.
      let evidenceJson: string;
      try {
        evidenceJson = JSON.stringify({
          ok: !!input.ok,
          error: input.error ?? "",
          durationMs: typeof input.durationMs === "number" ? input.durationMs : null,
          scriptBytes: typeof input.scriptBytes === "number" ? input.scriptBytes : null,
          outputBytes: typeof input.outputBytes === "number" ? input.outputBytes : null,
          outputTruncated: !!input.outputTruncated,
          stateKeys: Array.isArray(input.stateKeys) ? input.stateKeys : [],
          prevStateKeys: Array.isArray(input.prevStateKeys) ? input.prevStateKeys : [],
          // RF-J1 + RF-J2: pass the literal script + REPL output to the Python
          // helper so it can minify them and embed in the Jev rubric state.
          // The Python helper does the minification; we just transport.
          input: typeof input.input === "string" ? input.input : "",
          output: typeof input.output === "string" ? input.output : "",
        });
      } catch {
        return { score: null, reason: "invalid_json" };
      }
      const snippet = buildSnippet(evidenceJson);

      // 3. Execute through the kernel. NEVER throw — translate every failure
      //    path into a structured result so reflection.ts can stay graceful.
      let raw: unknown;
      try {
        raw = await kernel.execute(snippet);
      } catch {
        // Don't leak kernel internals into `reason` — keep a stable, machine-parseable
        // code. The actual error message is observable in journal.ts if needed.
        return { score: null, reason: "kernel_error" };
      }

      // 4. Coerce the kernel output to a string. Some kernels return objects.
      let out: string;
      if (typeof raw === "string") {
        out = raw.trim();
      } else if (raw && typeof raw === "object" && "output" in (raw as Record<string, unknown>)) {
        // Some kernels wrap stdout in { output: "..." } — handle that.
        const inner = (raw as { output: unknown }).output;
        out = typeof inner === "string" ? inner.trim() : "";
      } else if (raw == null) {
        out = "";
      } else {
        // Non-string, non-wrapped object — treat as invalid.
        return { score: null, reason: "invalid_json" };
      }

      if (!out) {
        return { score: null, reason: "empty_output" };
      }

      // 5. Parse + return. parseProviderJson returns null on parse error.
      //    The kernel MERGES stderr into the captured output, so the payload is
      //    extracted from the stream first (the last scored object wins); a
      //    diagnostic line must never mask the payload's own `reason`.
      const parsed = parseProviderJson(extractPayload(out));
      if (parsed === null) {
        return { score: null, reason: "invalid_json" };
      }
      return parsed;
    },
  };
}
