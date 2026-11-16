// tests/unit/repl/julia-sbcl-session-host-framing.test.ts
//
// RF-3101 / RF-3102 / RNF-3101 (+ RF-JR-31 / RF-LP-31 / RF-JR-32 / RF-LP-32 regression net):
// the HOST side of the Julia and SBCL nonce protocol — how `execute()` turns a raw stdout byte
// stream into results. A scriptable fake interpreter (tests/helpers/fake-frame-repl.ts) dictates
// the exact bytes and their chunking; the bridges themselves are covered by
// tests/integration/julia-sbcl-frame-fidelity.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { JuliaReplSession } from "../../../src/repl/julia-session.js";
import { SbclReplSession } from "../../../src/repl/sbcl-session.js";
import { fakeCode, writeFakeFrameRepl } from "../../helpers/fake-frame-repl.js";

interface Session {
  execute(code: string, timeoutMs?: number): Promise<{ ok: boolean; value: string; error?: string }>;
  kill(): void;
}

const BACKENDS = [
  { name: "Julia", envVar: "POLYREPL_JULIA", prefix: "JULIAREPL", make: (): Session => new JuliaReplSession("fake-framing-root") },
  { name: "SBCL", envVar: "POLYREPL_SBCL", prefix: "LISPREPL", make: (): Session => new SbclReplSession("fake-framing-root") },
] as const;

let fake: string;
beforeAll(() => { fake = writeFakeFrameRepl(); });

describe.each(BACKENDS)("$name host framing", ({ envVar, prefix, make }) => {
  const saved = process.env[envVar];
  let session: Session;
  const frame = (kind: "OK" | "ERR", payload: string): string => `<<${prefix}:{N}:${kind}:${payload}>>\n`;

  beforeAll(() => { process.env[envVar] = fake; });
  afterAll(() => { if (saved === undefined) delete process.env[envVar]; else process.env[envVar] = saved; });
  afterEach(() => session?.kill());
  const fresh = (): Session => (session = make());

  // ---- regression net (green before and after) ----

  it("RF-JR-31 / RF-LP-31: raw interpreter noise before the frame is ignored; the frame resolves the turn", async () => {
    const r = await fresh().execute(fakeCode({ text: "warning: noise\nmore >> noise\n" }, { text: frame("OK", "42") }), 5000);
    expect(r).toEqual({ ok: true, value: "42" });
  });

  it("RF-JR-31 / RF-LP-31: a frame dribbled one byte per write still resolves exactly once", async () => {
    // The nonce placeholder must stay whole; everything after it is split char-by-char.
    const [head, tail] = frame("OK", "dribbled").split("{N}");
    const r = await fresh().execute(fakeCode(
      { text: head + "{N}" },
      ...[...tail!].flatMap((ch) => [{ text: ch }, { sleep: 2 }]),
    ), 5000);
    expect(r).toEqual({ ok: true, value: "dribbled" });
  });

  it("RF-JR-32 / RF-LP-32: an ERR frame resolves as a failed turn carrying the decoded message", async () => {
    const r = await fresh().execute(fakeCode({ text: frame("ERR", "boom\\nline2") }), 5000);
    expect(r).toEqual({ ok: false, value: "", error: "boom\nline2" });
  });

  it("RF-JR-31 / RF-LP-31: the legacy line escapes \\n and \\r decode to real newline and CR", async () => {
    const r = await fresh().execute(fakeCode({ text: frame("OK", "a\\nb\\rc") }), 5000);
    expect(r.value).toBe("a\nb\rc");
  });

  it("RF-JR-31 / RF-LP-31: a frame for a foreign nonce is ignored; the turn waits for its own", async () => {
    const r = await fresh().execute(fakeCode(
      { text: `<<${prefix}:00000000deadbeef:OK:spoof>>\n` }, { sleep: 20 }, { text: frame("OK", "mine") },
    ), 5000);
    expect(r).toEqual({ ok: true, value: "mine" });
  });

  it("RF-JR-31 / RF-LP-31: concurrent turns resolve to their own frames even when answered out of order", async () => {
    const s = fresh();
    const slow = s.execute(fakeCode({ sleep: 150 }, { text: frame("OK", "slow") }), 5000);
    const quick = s.execute(fakeCode({ text: frame("OK", "quick") }), 5000);
    expect(await Promise.all([slow, quick])).toEqual([{ ok: true, value: "slow" }, { ok: true, value: "quick" }]);
  });

  it("RF-3102: 1.5 MB of frameless noise stays bounded and a later frame still resolves", async () => {
    const r = await fresh().execute(fakeCode({ text: "n".repeat(1024), repeat: 1536 }, { text: frame("OK", "after-noise") }), 10_000);
    expect(r).toEqual({ ok: true, value: "after-noise" });
  });

  it("RF-JR-32 / RF-LP-32: after a timeout kills a silent interpreter, the next turn recovers on a new process", async () => {
    const s = fresh();
    const stuck = await s.execute(fakeCode({ sleep: 5000 }), 300);
    expect(stuck).toEqual({ ok: false, value: "", error: "timeout after 300ms" });
    expect(await s.execute(fakeCode({ text: frame("OK", "recovered") }), 5000)).toEqual({ ok: true, value: "recovered" });
  });

  // ---- RF-3101 / RF-3102 / RNF-3101 (RED before the fix) ----

  it("RF-3101: the reversible escapes \\\\ and \\g decode to a backslash and '>' (no lossy rewriting)", async () => {
    const r = await fresh().execute(fakeCode({ text: frame("OK", "C:\\\\new\\\\table x \\g\\g 2 \\\\n") }), 5000);
    expect(r.value).toBe("C:\\new\\table x >> 2 \\n");
  });

  it("RF-3101: a multi-byte UTF-8 character split across two writes is decoded intact", async () => {
    const [head] = frame("OK", "").split("{N}");
    const r = await fresh().execute(fakeCode(
      { text: head + "{N}:OK:a" }, { bytes: [0xf0, 0x9f] }, { sleep: 30 }, { bytes: [0x9a, 0x80] }, { text: "ç>>\n" },
    ), 5000);
    expect(r).toEqual({ ok: true, value: "a🚀ç" });
  });

  it("RF-3102: a single result larger than the 1 MB noise cap is delivered whole, then the session keeps working", async () => {
    const s = fresh();
    const [head] = frame("OK", "").split("{N}");
    const big = await s.execute(fakeCode({ text: head + "{N}:OK:" }, { text: "abcdefgh".repeat(8192), repeat: 20 }, { text: ">>\n" }), 10_000);
    expect(big.ok).toBe(true);
    expect(big.value.length).toBe(8 * 8192 * 20);
    expect(big.value.slice(0, 16)).toBe("abcdefghabcdefgh");
    expect(await s.execute(fakeCode({ text: frame("OK", "still-alive") }), 5000)).toEqual({ ok: true, value: "still-alive" });
  });

  it("RNF-3101: a frame that never terminates fails FAST with 'output too large' instead of waiting for the timeout", async () => {
    const s = fresh();
    const [head] = frame("OK", "").split("{N}");
    const started = Date.now();
    const r = await s.execute(fakeCode({ text: head + "{N}:OK:" }, { text: "z".repeat(1 << 20), repeat: 40 }, { sleep: 60_000 }), 25_000);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/output too large/);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(await s.execute(fakeCode({ text: frame("OK", "fresh-process") }), 5000)).toEqual({ ok: true, value: "fresh-process" });
  }, 40_000);
});
