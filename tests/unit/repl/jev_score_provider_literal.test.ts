/**
 * tests/unit/repl/jev_score_provider_literal.test.ts
 *
 * RF-typesafeai-score-snippet-literal: the Python snippet built by the provider MUST
 * embed the evidence JSON in a form the Python parser accepts.
 *
 * Defect (round 6): buildSnippet applied `evidenceJson.replace(/"/g, "'")`, which turns
 * valid JSON into a Python dict literal that `json.loads` REJECTS — JSON requires
 * double-quoted property names. The exception aborted the snippet BEFORE
 * `print(json.dumps(result))`, so every production turn surfaced
 * "(Jev unavailable: invalid_json)" and the [reinforcement] axis silently fell back to
 * the sub-LLM self-score. The pre-existing T9 assertion (`capturedCode).toContain("1234")`)
 * could not detect it: a substring check passes on a corrupted literal.
 *
 * These tests EXECUTE the snippet with a REAL Python interpreter against a stub
 * `helpers.jev_score` module (no network, no Jev quota, deterministic). Execution is the
 * only regression-sensitive oracle here.
 *
 * Battery (L1-L12):
 *   L1.  production path              -> provider returns a NUMERIC score (end-to-end)
 *   L2.  double quotes in error text  -> snippet still executes
 *   L3.  backslashes (win path)       -> snippet still executes
 *   L4.  embedded newlines            -> snippet still executes
 *   L5.  embedded triple quote        -> snippet still executes
 *   L6.  embedded single quote        -> snippet still executes
 *   L7.  non-ASCII (accents + emoji)  -> snippet still executes
 *   L8.  regression sentinel          -> snippet carries no single-quoted JSON keys
 *   L9.  round-trip fidelity          -> every field arrives in Python byte-identical
 *   L10. failure class eliminated     -> no adversarial payload yields invalid_json
 *   L11. RNF bounded cost             -> 8 snippets execute in one process, bounded time
 *   L12. empty/degenerate evidence    -> snippet still executes
 */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createJevScoreProvider,
  type JevScoreProviderInput,
} from "../../../src/repl/jev_score_provider.js";

const PYTHON = process.env.PYREPL_PYTHON || "python3";

/** Stub module: echoes the evidence it received, then returns a fixed score. */
const STUB_SOURCE = [
  "import json",
  "",
  "def score_reflection(evidence):",
  '    print("EVIDENCE:" + json.dumps(evidence, ensure_ascii=False, sort_keys=True))',
  '    return {"score": 2.5, "reason": None}',
  "",
].join("\n");

/** Runs N snippets inside ONE interpreter, isolating stdout and exceptions per snippet. */
const RUNNER = [
  "import io, json, sys",
  'CASES = json.loads(open(sys.argv[1], "r", encoding="utf-8").read())',
  "out = {}",
  "for name, code in CASES.items():",
  "    buf = io.StringIO()",
  "    real = sys.stdout",
  "    sys.stdout = buf",
  "    try:",
  '        exec(compile(code, "<snippet:%s>" % name, "exec"), {})',
  '        out[name] = {"ok": True, "stdout": buf.getvalue(), "error": None}',
  "    except BaseException as e:",
  '        out[name] = {"ok": False, "stdout": buf.getvalue(), "error": "%s: %s" % (type(e).__name__, e)}',
  "    finally:",
  "        sys.stdout = real",
  "print(json.dumps(out))",
].join("\n");

interface SnippetResult {
  ok: boolean;
  stdout: string;
  error: string | null;
}

const base: JevScoreProviderInput = {
  ok: true,
  error: "",
  durationMs: 567,
  scriptBytes: 89,
  outputBytes: 8,
  outputTruncated: false,
  stateKeys: ["alpha"],
  prevStateKeys: [],
};

const CASES: Array<{ id: string; evidence: JevScoreProviderInput }> = [
  { id: "plain", evidence: { ...base } },
  { id: "dquote", evidence: { ...base, error: 'TypeError: missing required "criteria" arg' } },
  { id: "backslash", evidence: { ...base, error: "opened C:\\tmp\\new\\file.txt" } },
  { id: "newline", evidence: { ...base, error: "line one\nline two\r\nline three" } },
  { id: "triplequote", evidence: { ...base, error: 'docstring """block""" here' } },
  { id: "squote", evidence: { ...base, error: "it's a quote ' and more" } },
  { id: "unicode", evidence: { ...base, error: "falha: acentuação ção 中文 🚀" } },
  { id: "empty", evidence: { ok: false, error: "", stateKeys: [], prevStateKeys: [] } },
];

describe("RF-typesafeai-score-snippet-literal — the emitted snippet must be executable Python", () => {
  let stubRoot = "";
  let casesFile = "";
  const snippets = new Map<string, string>();
  const results = new Map<string, SnippetResult>();
  let elapsedMs = 0;

  beforeAll(async () => {
    // 1. A stub `helpers` package: importable, offline, deterministic.
    stubRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jev-literal-"));
    fs.mkdirSync(path.join(stubRoot, "helpers"), { recursive: true });
    fs.writeFileSync(path.join(stubRoot, "helpers", "__init__.py"), "");
    fs.writeFileSync(path.join(stubRoot, "helpers", "jev_score.py"), STUB_SOURCE);

    // 2. Capture one snippet per case through the PUBLIC provider surface.
    for (const c of CASES) {
      const provider = createJevScoreProvider({
        execute: async (code: string) => {
          snippets.set(c.id, code);
          return "";
        },
      });
      await provider.scoreReflection(c.evidence);
    }

    // 3. Execute every snippet in a single real interpreter.
    casesFile = path.join(stubRoot, "cases.json");
    fs.writeFileSync(casesFile, JSON.stringify(Object.fromEntries(snippets)));

    const started = Date.now();
    const stdout = execFileSync(PYTHON, ["-c", RUNNER, casesFile], {
      encoding: "utf-8",
      timeout: 60_000,
      env: { ...process.env, PYTHONPATH: stubRoot, PYTHONDONTWRITEBYTECODE: "1" },
    });
    elapsedMs = Date.now() - started;

    const parsed = JSON.parse(stdout.trim()) as Record<string, SnippetResult>;
    for (const [id, value] of Object.entries(parsed)) results.set(id, value);
  }, 90_000);

  afterAll(() => {
    if (stubRoot) fs.rmSync(stubRoot, { recursive: true, force: true });
  });

  /** Score parsed from a snippet's own stdout, using the provider's own recovery rules. */
  function scoreFrom(id: string): number | null {
    const r = results.get(id);
    if (!r) throw new Error(`no result captured for case ${id}`);
    const scored = r.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("{"))
      .pop();
    if (!scored) return null;
    const obj = JSON.parse(scored) as { score?: number | null };
    return typeof obj.score === "number" ? obj.score : null;
  }

  it("L1: production path — the provider returns a NUMERIC score end-to-end", async () => {
    const provider = createJevScoreProvider({
      execute: async (code: string) =>
        execFileSync(PYTHON, ["-c", code], {
          encoding: "utf-8",
          timeout: 60_000,
          env: { ...process.env, PYTHONPATH: stubRoot, PYTHONDONTWRITEBYTECODE: "1" },
        }),
    });
    const r = await provider.scoreReflection(base);
    expect(r.reason).toBeUndefined();
    expect(r.score).not.toBeNull();
    expect(r.score).toBeCloseTo(2.5, 5);
  }, 90_000);

  it("L2: an error text containing double quotes does not corrupt the snippet", () => {
    const r = results.get("dquote");
    expect(r?.error).toBeNull();
    expect(scoreFrom("dquote")).toBeCloseTo(2.5, 5);
  });

  it("L3: backslash-heavy evidence (Windows path) survives the literal", () => {
    const r = results.get("backslash");
    expect(r?.error).toBeNull();
    expect(scoreFrom("backslash")).toBeCloseTo(2.5, 5);
  });

  it("L4: embedded newlines survive the literal", () => {
    const r = results.get("newline");
    expect(r?.error).toBeNull();
    expect(scoreFrom("newline")).toBeCloseTo(2.5, 5);
  });

  it("L5: an embedded triple quote does not terminate the literal early", () => {
    const r = results.get("triplequote");
    expect(r?.error).toBeNull();
    expect(scoreFrom("triplequote")).toBeCloseTo(2.5, 5);
  });

  it("L6: an embedded single quote does not break the literal", () => {
    const r = results.get("squote");
    expect(r?.error).toBeNull();
    expect(scoreFrom("squote")).toBeCloseTo(2.5, 5);
  });

  it("L7: non-ASCII evidence (accents, CJK, emoji) survives the literal", () => {
    const r = results.get("unicode");
    expect(r?.error).toBeNull();
    expect(scoreFrom("unicode")).toBeCloseTo(2.5, 5);
  });

  it("L8: regression sentinel — no snippet carries single-quoted JSON keys", () => {
    for (const [id, code] of snippets) {
      expect(code, `snippet ${id} still corrupts JSON with single quotes`).not.toMatch(/\{\s*'/);
    }
  });

  it("L9: round-trip fidelity — every field arrives in Python unchanged", () => {
    const r = results.get("dquote");
    const echo = (r?.stdout ?? "")
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("EVIDENCE:"));
    expect(echo).toBeDefined();
    const received = JSON.parse((echo as string).slice("EVIDENCE:".length)) as Record<string, unknown>;
    expect(received.ok).toBe(true);
    expect(received.error).toBe('TypeError: missing required "criteria" arg');
    expect(received.durationMs).toBe(567);
    expect(received.scriptBytes).toBe(89);
    expect(received.outputBytes).toBe(8);
    expect(received.outputTruncated).toBe(false);
    expect(received.stateKeys).toEqual(["alpha"]);
    expect(received.prevStateKeys).toEqual([]);
  });

  it("L10: no adversarial payload may degrade to invalid_json", async () => {
    for (const c of CASES) {
      const provider = createJevScoreProvider({
        execute: async (code: string) =>
          execFileSync(PYTHON, ["-c", code], {
            encoding: "utf-8",
            timeout: 60_000,
            env: { ...process.env, PYTHONPATH: stubRoot, PYTHONDONTWRITEBYTECODE: "1" },
          }),
      });
      const r = await provider.scoreReflection(c.evidence);
      expect(r.reason, `case ${c.id} degraded to ${String(r.reason)}`).not.toBe("invalid_json");
      expect(r.score, `case ${c.id} produced no score`).toBeCloseTo(2.5, 5);
    }
  }, 120_000);

  it("L11: RNF — 8 snippets execute inside one process within a bounded time", () => {
    expect(results.size).toBe(CASES.length);
    expect(elapsedMs).toBeLessThan(20_000);
  });

  it("L12: degenerate evidence (no keys) still produces an executable snippet", () => {
    const r = results.get("empty");
    expect(r?.error).toBeNull();
    expect(scoreFrom("empty")).toBeCloseTo(2.5, 5);
  });
});
