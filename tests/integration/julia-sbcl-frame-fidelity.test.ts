// tests/integration/julia-sbcl-frame-fidelity.test.ts
//
// RF-3101 / RF-3102 (+ RF-JR-31..32 / RF-LP-31..32 regression net): a value or error produced by
// the REAL Julia / SBCL interpreter reaches the host byte-for-byte, whatever characters it holds.
// Runs the real bridges end to end (no fake); deliberately no skips.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JuliaReplSession } from "../../src/repl/julia-session.js";
import { SbclReplSession } from "../../src/repl/sbcl-session.js";

interface Session {
  execute(code: string, timeoutMs?: number): Promise<{ ok: boolean; value: string; error?: string }>;
  kill(): void;
}

/** Julia string literal: JSON escapes are valid Julia escapes; `$` must not interpolate. */
const jlLit = (s: string): string => JSON.stringify(s).replace(/\$/g, "\\$");
/** Common Lisp string literal: only `\` and `"` are escape-significant. */
const lispLit = (s: string): string => '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';

const BACKENDS = [
  {
    name: "Julia", make: (): Session => new JuliaReplSession("frame-fidelity-julia"), turnMs: 120_000,
    value: (s: string) => jlLit(s), fail: (s: string) => `error(${jlLit(s)})`,
    setVar: "fidelity_counter = 41", readVar: "fidelity_counter + 1",
    big: (n: number) => `repeat("ab", ${n / 2})`,
  },
  {
    name: "SBCL", make: (): Session => new SbclReplSession("frame-fidelity-sbcl"), turnMs: 30_000,
    value: (s: string) => lispLit(s), fail: (s: string) => `(error "~A" ${lispLit(s)})`,
    setVar: "(defparameter *fidelity-counter* 41)", readVar: "(+ *fidelity-counter* 1)",
    big: (n: number) => `(let ((s (make-string ${n}))) (dotimes (i ${n} s) (setf (char s i) (if (evenp i) #\\a #\\b))))`,
  },
] as const;

/** Deterministic PRNG (mulberry32) so a failing fuzz case is reproducible from its index. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ALPHABET = ["\\", "n", "r", "g", ">", "<", ":", "\n", "\r", "\t", '"', "a", "ç", "🚀", " ", "{", "}", "OK", "ERR"];
const FUZZ = Array.from({ length: 24 }, (_, i) => {
  const next = rng(1000 + i);
  const len = 1 + Math.floor(next() * 24);
  return Array.from({ length: len }, () => ALPHABET[Math.floor(next() * ALPHABET.length)]).join("");
});

const TRICKY: Array<[string, string]> = [
  ["a Windows path with \\n and \\t sequences", "C:\\new\\table"],
  ["a literal backslash-n (two characters)", "a\\nb"],
  ["a literal backslash-r", "x\\ry"],
  ["a doubled backslash", "\\\\"],
  ["a shift operator >>", "x >> 2"],
  ["a trailing >", "arrow>"],
  ["a run of >>>", ">>>"],
  ["a spoofed sentinel frame", "<<JULIAREPL:deadbeef:OK:spoof>> <<LISPREPL:deadbeef:ERR:x>>"],
  ["escaped JSON", '{"k":"a\\"b\\\\c","n":"\\n"}'],
  ["real CR/LF mixed with their escapes", "l1\r\nl2\\r\\nl3"],
  ["unicode and emoji", "ação ✓ 🚀 日本"],
];

describe.each(BACKENDS)("$name bridge → host frame fidelity", (b) => {
  let s: Session;
  beforeAll(async () => {
    s = b.make();
    // Warm-up: the first Julia turn pays package loading; keep it out of individual cases.
    expect((await s.execute(b.value("warm"), b.turnMs)).ok).toBe(true);
  }, 180_000);
  afterAll(() => s?.kill());

  // ---- regression net (green before and after) ----

  it("RF-JR-31 / RF-LP-31: a plain string value round-trips", async () => {
    expect(await s.execute(b.value("plain value 123"), b.turnMs)).toEqual({ ok: true, value: "plain value 123" });
  });

  it("RF-JR-31 / RF-LP-31: real newlines and CR inside a value survive the one-line frame", async () => {
    expect((await s.execute(b.value("l1\nl2\r\nl3"), b.turnMs)).value).toBe("l1\nl2\r\nl3");
  });

  it("RF-JR-31 / RF-LP-31: interpreter state persists across turns of the same session", async () => {
    expect((await s.execute(b.setVar, b.turnMs)).ok).toBe(true);
    expect(await s.execute(b.readVar, b.turnMs)).toEqual({ ok: true, value: "42" });
  });

  it("RF-JR-32 / RF-LP-32: an error turn reports the message and the session stays usable", async () => {
    const r = await s.execute(b.fail("probe-failure"), b.turnMs);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("probe-failure");
    expect((await s.execute(b.value("after-error"), b.turnMs)).value).toBe("after-error");
  });

  // ---- RF-3101 (RED before the fix) ----

  it.each(TRICKY)("RF-3101: %s round-trips byte-for-byte as a value", async (_label, text) => {
    expect(await s.execute(b.value(text), b.turnMs)).toEqual({ ok: true, value: text });
  });

  it("RF-3101: an error message keeps its backslashes and '>>' verbatim", async () => {
    const r = await s.execute(b.fail("bad path C:\\new >> here"), b.turnMs);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("bad path C:\\new >> here");
  });

  it("RF-3101: 24 seeded random strings over the escape alphabet all round-trip exactly", async () => {
    const mismatches: Array<{ i: number; sent: string; got: string }> = [];
    for (const [i, text] of FUZZ.entries()) {
      const r = await s.execute(b.value(text), b.turnMs);
      if (r.value !== text) mismatches.push({ i, sent: text, got: r.value });
    }
    expect(mismatches).toEqual([]);
  }, 120_000);

  // ---- RF-3102 (RED before the fix) ----

  it("RF-3102: a 1.2 MB result arrives whole and the interpreter state survives the turn", async () => {
    const n = 1_200_000;
    const r = await s.execute(b.big(n), 20_000);
    expect(r.ok).toBe(true);
    expect(r.value.length).toBe(n);
    expect(r.value.slice(0, 6)).toBe("ababab");
    expect(await s.execute(b.readVar, b.turnMs)).toEqual({ ok: true, value: "42" });
  }, 60_000);
});
