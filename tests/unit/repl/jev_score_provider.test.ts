/**
 * tests/unit/repl/jev_score_provider.test.ts
 *
 * RF-typesafeai-score-provider: TS adapter that calls helpers/jev_score.score_reflection
 * via the PYREPL kernel. Returns { score: number | null, reason?: string }.
 *
 * Bug being fixed (pi_debug_typesafeai_round4_session):
 *   Even when TYPESAFE_API_KEY is loaded into process.env, the production callers
 *   (luarepl.ts:358, pyrepl.ts:451) did not pass `jevDeps` to generateReflection, so
 *   the Jev path was unreachable. This TS adapter fills the seam in production: it
 *   wraps the PYREPL kernel.execute(code) call, runs the Python helper, and parses
 *   the JSON shape into JevScoreResult.
 *
 * Battery (T1-T11):
 *   T1.  no kernel                       → { score: null, reason: "no_kernel" }
 *   T2.  kernel throws                   → { score: null, reason: "kernel_error" }
 *   T3.  invalid JSON output             → { score: null, reason: "invalid_json" }
 *   T4.  valid JSON with score           → { score: X }
 *   T5.  empty stdout                    → { score: null, reason: "empty_output" }
 *   T6.  score > +10                     → clamped to +10
 *   T7.  score < -10                     → clamped to -10
 *   T8.  null score field                → { score: null, reason: <echoed> }
 *   T9.  evidence is passed as JSON arg  → kernel receives a snippet containing it
 *   T10. never throws                    → always returns a result object
 *   T11. non-string stdout (number)     → { score: null, reason: "invalid_json" }
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createJevScoreProvider,
  type JevScoreProviderKernel,
  type JevScoreProviderInput,
} from "../../../src/repl/jev_score_provider.js";

const baseEvidence: JevScoreProviderInput = {
  ok: true,
  error: undefined,
  durationMs: 567,
  scriptBytes: 89,
  outputBytes: 8,
  outputTruncated: false,
};

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RF-typesafeai-score-provider — TS adapter over helpers.jev_score", () => {
  it("T1: no kernel → { score: null, reason: 'no_kernel' }", async () => {
    const provider = createJevScoreProvider(undefined);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe("no_kernel");
  });

  it("T2: kernel throws → { score: null, reason: 'kernel_error' }", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => {
        throw new Error("kernel exploded");
      }),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe("kernel_error");
  });

  it("T3: invalid JSON output → { score: null, reason: 'invalid_json' }", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => "not json at all"),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe("invalid_json");
  });

  it("T4: valid JSON with score → { score: X }, no reason", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => JSON.stringify({ score: 1.5 })),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBe(1.5);
    expect(r.reason).toBeUndefined();
  });

  it("T5: empty stdout → { score: null, reason: 'empty_output' }", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => ""),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe("empty_output");
  });

  it("T6: score > +10 → clamped to +10", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => JSON.stringify({ score: 99.0 })),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBe(10);
  });

  it("T7: score < -10 → clamped to -10", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => JSON.stringify({ score: -99.0 })),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBe(-10);
  });

  it("T24: negative score inside the band is preserved (direct scale)", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => JSON.stringify({ score: -1.0 })),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBe(-1.0);
  });

  it("T8: null score field with reason → { score: null, reason: <echoed> }", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () =>
        JSON.stringify({ score: null, reason: "missing_key" }),
      ),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe("missing_key");
  });

  it("T9: evidence is passed to Python as JSON arg (kernel receives a snippet that contains the evidence)", async () => {
    let capturedCode = "";
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async (code: string) => {
        capturedCode = code;
        return JSON.stringify({ score: 1.0 });
      }),
    };
    const provider = createJevScoreProvider(kernel);
    await provider.scoreReflection({ ...baseEvidence, durationMs: 1234 });
    expect(capturedCode).toMatch(/score_reflection|helpers\.jev_score|import\s+helpers/);
    // The serialized evidence must contain the durationMs value
    expect(capturedCode).toContain("1234");
  });

  it("T10: never throws — always returns a result object (even with broken kernel)", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => {
        throw new TypeError("totally broken");
      }),
    };
    const provider = createJevScoreProvider(kernel);
    let result;
    try {
      result = await provider.scoreReflection(baseEvidence);
    } catch (e) {
      throw new Error(`provider.scoreReflection must never throw, but it did: ${String(e)}`);
    }
    expect(result).toBeDefined();
    expect(result.score).toBeNull();
  });

  it("T11: non-string stdout (number from kernel.execute) → { score: null, reason: 'invalid_json' }", async () => {
    const kernel: JevScoreProviderKernel = {
      execute: vi.fn(async () => 42 as unknown as string),
    };
    const provider = createJevScoreProvider(kernel);
    const r = await provider.scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe("invalid_json");
  });
});

// ---------------------------------------------------------------------------
// RF-typesafeai-score-stream-parse (round 5): the PYREPL kernel MERGES stderr
// into the captured output, so the payload reaches the adapter surrounded by
// `helpers.jev_score` diagnostics (logging.lastResort writes WARNING+ to stderr).
// The adapter MUST recover the JSON payload and MUST surface the payload's own
// `reason` instead of masking it as `invalid_json`.
//
// Recorded provenance of REAL_NOISE (real `python3 -c` run against src/python, 2.04 s):
//   stdout: {"score": null, "reason": "unexpected: TypeError: Missing required argument 'criteria'"}\n
//   stderr: unexpected error from jev: Missing required argument 'criteria'\n
//
// Battery (T12-T23):
//   T12. diagnostic BEFORE payload      -> score recovered
//   T13. diagnostic AFTER payload       -> score recovered
//   T14. multi-line diagnostics         -> score recovered
//   T15. noise + null-score payload     -> payload reason surfaced (not invalid_json)
//   T16. unrelated JSON before payload  -> payload wins
//   T17. diagnostics containing braces  -> payload wins
//   T18. CRLF + blank lines             -> score recovered
//   T19. JSON without a score field     -> invalid_json (contract preserved)
//   T20. out-of-range score + noise     -> clamped
//   T21. several scored payloads        -> LAST one wins
//   T22. pretty-printed payload + noise -> recovered
//   T23. 2000 noisy lines               -> bounded time (RNF)
// ---------------------------------------------------------------------------
describe("RF-typesafeai-score-stream-parse — payload recovered from a merged stdout+stderr stream", () => {
  const REAL_NOISE = "unexpected error from jev: Missing required argument 'criteria'\n";

  const withOutput = (output: string) =>
    createJevScoreProvider({ execute: vi.fn(async () => output) });

  it("T12: diagnostic line BEFORE the payload -> the score is still recovered", async () => {
    const r = await withOutput(`${REAL_NOISE}${JSON.stringify({ score: 2.19 })}\n`).scoreReflection(baseEvidence);
    expect(r.score).toBeCloseTo(2.19, 5);
    expect(r.reason).toBeUndefined();
  });

  it("T13: diagnostic line AFTER the payload -> the score is still recovered", async () => {
    const r = await withOutput(`${JSON.stringify({ score: 1.25 })}\n${REAL_NOISE}`).scoreReflection(baseEvidence);
    expect(r.score).toBeCloseTo(1.25, 5);
    expect(r.reason).toBeUndefined();
  });

  it("T14: payload surrounded by several diagnostics -> recovered", async () => {
    const noise = ["warning: warm-up", "deprecation: legacy shape", "hint: check TYPESAFE_API_KEY"]
      .map((line) => `stderr | ${line}`)
      .join("\n");
    const r = await withOutput(`${noise}\n${JSON.stringify({ score: 0.75 })}\n${noise}\n`).scoreReflection(baseEvidence);
    expect(r.score).toBeCloseTo(0.75, 5);
  });

  it("T15: noise + null-score payload -> the payload's own reason is surfaced (no masking)", async () => {
    const payload = { score: null, reason: "unexpected: TypeError: Missing required argument 'criteria'" };
    const r = await withOutput(`${REAL_NOISE}${JSON.stringify(payload)}\n`).scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe(payload.reason);
    expect(r.reason).not.toBe("invalid_json");
  });

  it("T16: an unrelated JSON object before the payload does not hijack the result", async () => {
    const r = await withOutput(
      `${JSON.stringify({ note: "diagnostic, not the payload" })}\n${JSON.stringify({ score: 2 })}\n`,
    ).scoreReflection(baseEvidence);
    expect(r.score).toBe(2);
  });

  it("T17: diagnostics that contain braces are not mistaken for the payload", async () => {
    const r = await withOutput(
      `warn: {not json}, {score: bogus}\n${JSON.stringify({ score: 1.5 })}\nstray }\n`,
    ).scoreReflection(baseEvidence);
    expect(r.score).toBeCloseTo(1.5, 5);
  });

  it("T18: CRLF line endings and blank lines around the payload -> recovered", async () => {
    const r = await withOutput(
      `${REAL_NOISE.replace(/\n/g, "\r\n")}\r\n\r\n${JSON.stringify({ score: 2.5 })}\r\n`,
    ).scoreReflection(baseEvidence);
    expect(r.score).toBeCloseTo(2.5, 5);
  });

  it("T19: JSON without a score field anywhere -> still 'invalid_json' (contract preserved)", async () => {
    const r = await withOutput(
      `${JSON.stringify({ note: "no score here" })}\n${REAL_NOISE}`,
    ).scoreReflection(baseEvidence);
    expect(r.score).toBeNull();
    expect(r.reason).toBe("invalid_json");
  });

  it("T20: out-of-range score inside a noisy stream -> clamped to +10", async () => {
    const r = await withOutput(`${REAL_NOISE}${JSON.stringify({ score: 99.5 })}\n`).scoreReflection(baseEvidence);
    expect(r.score).toBe(10);
  });

  it("T21: the LAST scored payload wins when diagnostics also print JSON", async () => {
    const r = await withOutput(
      `${JSON.stringify({ score: 9 })}\n${REAL_NOISE}${JSON.stringify({ score: 1 })}\n`,
    ).scoreReflection(baseEvidence);
    expect(r.score).toBe(1);
  });

  it("T22: multi-line (pretty-printed) payload surrounded by diagnostics -> recovered", async () => {
    const pretty = JSON.stringify({ score: 2.75, reason: null }, null, 2);
    const r = await withOutput(`${REAL_NOISE}${pretty}\n${REAL_NOISE}`).scoreReflection(baseEvidence);
    expect(r.score).toBeCloseTo(2.75, 5);
  });

  it("T23: 2000 noisy diagnostic lines do not degrade parsing (RNF: bounded time)", async () => {
    const flood = Array.from(
      { length: 2000 },
      (_, i) => `stderr | warning line ${i} {payload-shaped text}`,
    ).join("\n");
    const started = Date.now();
    const r = await withOutput(`${flood}\n${JSON.stringify({ score: 2 })}\n${flood}`).scoreReflection(baseEvidence);
    const elapsed = Date.now() - started;
    expect(r.score).toBe(2);
    expect(elapsed).toBeLessThan(750);
  });
});
