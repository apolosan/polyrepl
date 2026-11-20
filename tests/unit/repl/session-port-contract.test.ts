// tests/unit/repl/session-port-contract.test.ts
//
// RF-SEAM-01 / RF-SEAM-05 (PLAN_ASYNC_MODE §3.3, §6): the SessionPort is the ONE
// seam every REPL session is consumed through — the job lane (phase 2) spawns a
// new session of ANY language and drives it exactly like the main one, so the
// port must be a real contract, not a rename.
//
// RF-SEAM-05 is the PHASE 0 characterization: the Julia/SBCL wire contract and
// the result shape must be unchanged by the extraction. The fake interpreter
// (tests/helpers/fake-frame-repl.ts) dictates the exact bytes, so this battery
// never spawns julia/sbcl and stays hermetic.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { JuliaReplSession } from "../../../src/repl/julia-session.js";
import { SbclReplSession } from "../../../src/repl/sbcl-session.js";
import {
  SESSION_PORT_MARKER,
  asSessionPort,
  isSessionPort,
  type SessionExecResult,
  type SessionPort,
} from "../../../src/repl/session-port.js";
import { fakeCode, writeFakeFrameRepl } from "../../helpers/fake-frame-repl.js";

/** The positional shape every existing session exposes (unchanged by this phase). */
/** Narrow a failed turn; the union is not narrowed by expect(). */
const failure = (r: SessionExecResult): { ok: false; value: string; error: string } => {
  if (r.ok) throw new Error("expected a failed turn");
  return r;
};

interface PositionalSession {
  language?: string;
  projectRoot?: string;
  start?(): void | Promise<void>;
  execute(code: string, timeoutMs?: number, signal?: AbortSignal): Promise<{ ok: boolean; value: string; error?: string }>;
  kill(): void;
}

const ROOT = "fake-port-root";
let fake = "";

beforeAll(() => { fake = writeFakeFrameRepl(); });
afterAll(() => {
  if (fake) { /* temp dir is owned by the helper */ }
});

const BACKENDS = [
  { name: "Julia", language: "julia", envVar: "POLYREPL_JULIA", prefix: "JULIAREPL", make: (): PositionalSession => new JuliaReplSession(ROOT) },
  { name: "SBCL", language: "lisp", envVar: "POLYREPL_SBCL", prefix: "LISPREPL", make: (): PositionalSession => new SbclReplSession(ROOT) },
] as const;

describe.each(BACKENDS)("RF-SEAM-01: $name satisfies SessionPort through the adapter", ({ envVar, language, prefix, make }) => {
  const saved = process.env[envVar];
  let port: SessionPort;
  const frame = (kind: "OK" | "ERR", payload: string): string => `<<${prefix}:{N}:${kind}:${payload}>>\n`;

  beforeAll(() => { process.env[envVar] = fake; });
  afterAll(() => { if (saved === undefined) delete process.env[envVar]; else process.env[envVar] = saved; });
  afterEach(() => { port?.kill(); });

  const fresh = (session: PositionalSession = make()): SessionPort =>
    (port = asSessionPort(session, { language, projectRoot: ROOT }));

  it("RF-SEAM-01: the adapter carries the language identity and is recognisable as a port", () => {
    const p = fresh();
    expect(p.language).toBe(language);
    expect(p.projectRoot).toBe(ROOT);
    expect(isSessionPort(p)).toBe(true);
    // The marker is the discriminator: a raw positional session is NOT a port yet.
    expect((p as unknown as Record<symbol, unknown>)[SESSION_PORT_MARKER]).toBe(true);
    expect(isSessionPort(make())).toBe(false);
  });

  it("RF-SEAM-01: execute() takes the options object and reaches the session's timeout", async () => {
    // The fake interpreter sleeps past the port budget: only a timeout that really
    // travelled into the session can produce this failure in bounded time.
    const r = await fresh().execute(fakeCode({ sleep: 3_000 }), { timeoutMs: 250 });
    expect(r.ok).toBe(false);
    expect(String(failure(r).error)).toMatch(/timeout/i);
  }, 15_000);

  it("RF-SEAM-01: an aborted signal fails the turn as cancelled before any work", async () => {
    const controller = new AbortController();
    controller.abort();
    const r = await fresh().execute("1 + 1", { timeoutMs: 5_000, signal: controller.signal });
    expect(r).toEqual({ ok: false, value: "", error: "cancelled" });
  });

  it("RF-SEAM-01: kill() through the port is followed by a clean restart on the next turn", async () => {
    const p = fresh();
    const first = await p.execute(fakeCode({ text: frame("OK", "before-kill") }), { timeoutMs: 5_000 });
    expect(first).toEqual({ ok: true, value: "before-kill" });
    p.kill();
    // The port re-spawns lazily: the same port object serves the next turn.
    const second = await p.execute(fakeCode({ text: frame("OK", "after-kill") }), { timeoutMs: 5_000 });
    expect(second).toEqual({ ok: true, value: "after-kill" });
  }, 20_000);

  it("RF-SEAM-01: the port exposes the interpreter pid for the job lane's killGroup", async () => {
    // PLAN_ASYNC_MODE §3.3 lists pid as a port member: phase 2 promotes the
    // running process to a job lane and must SIGTERM/SIGKILL its process GROUP,
    // so the ledger needs the live pid. Undefined before the spawn, gone after kill.
    const p = fresh();
    expect(p.pid).toBeUndefined();
    await p.execute(fakeCode({ text: frame("OK", "pid") }), { timeoutMs: 5_000 });
    expect(typeof p.pid).toBe("number");
    expect(p.pid as number).toBeGreaterThan(0);
    p.kill();
    expect(p.pid).toBeUndefined();
  }, 20_000);

  it("RF-SEAM-05: the result shape stays exactly {ok, value, error?} (no extra fields leak)", async () => {
    const ok = await fresh().execute(fakeCode({ text: frame("OK", "shape") }), { timeoutMs: 5_000 });
    expect(Object.keys(ok).sort()).toEqual(["ok", "value"]);
    const bad = await fresh().execute(fakeCode({ text: frame("ERR", "boom") }), { timeoutMs: 5_000 });
    expect(bad.ok).toBe(false);
    expect(Object.keys(bad).sort()).toEqual(["error", "ok", "value"]);
    expect(failure(bad).error).toBe("boom");
  }, 20_000);

  it("RF-SEAM-05: a value carrying '>' and newlines survives the escape round-trip through the port", async () => {
    // RF-3101 invariant: payloads never contain a raw '>', so the decoder must
    // reproduce it exactly — a port that re-encodes or trims would break this.
    const raw = "a > b\rc\\d >> e\nf";
    const escaped = raw.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/>/g, "\\g");
    const r = await fresh().execute(fakeCode({ text: frame("OK", escaped) }), { timeoutMs: 5_000 });
    expect(r).toEqual({ ok: true, value: raw });
  }, 20_000);
});

describe("RF-SEAM-01: the ReplSession adapter maps TurnResult onto SessionPort", () => {
  // A positional session stub — no process, no discovery. The adapter must map
  // {ok, output, returns} -> {ok, value} and {error} on the failure branch,
  // because every non-Julia/SBCL backend reaches the port through this path.
  const stub = (result: Record<string, unknown>): PositionalSession => ({
    execute: async () => result as { ok: boolean; value: string; error?: string },
    kill: () => undefined,
  });

  it("RF-SEAM-01: a successful TurnResult exposes its output as the port value", async () => {
    const port = asSessionPort(stub({ ok: true, output: "hello\n", returns: ["hello"] }), {
      language: "lua",
      projectRoot: ROOT,
    });
    expect(await port.execute("print('hello')", { timeoutMs: 1_000 })).toEqual({ ok: true, value: "hello\n" });
  });

  it("RF-SEAM-01: a failed TurnResult keeps its error text and yields an empty value", async () => {
    const port = asSessionPort(stub({ ok: false, error: "lua: boom", output: "partial" }), {
      language: "lua",
      projectRoot: ROOT,
    });
    expect(await port.execute("boom()", { timeoutMs: 1_000 }))
      .toEqual({ ok: false, value: "", error: "lua: boom" });
  });

  it("RF-SEAM-01: a failed TurnResult without an error field still reports a non-empty reason", async () => {
    // The pipeline renders this string in [OUTPUT]; an empty reason would render
    // a failed turn with no explanation at all.
    const port = asSessionPort(stub({ ok: false, output: "" }), { language: "js", projectRoot: ROOT });
    const r = await port.execute("x", { timeoutMs: 1_000 });
    expect(r.ok).toBe(false);
    expect(failure(r).error.length).toBeGreaterThan(0);
  });

  it("RF-SEAM-01: the port reports the session pid, and undefined when the session has none", () => {
    // ReplSession owns a detached child (its own process group), so the pid is
    // the group leader phase 2 must kill.
    const withPid = asSessionPort(
      { pid: 4242, execute: async () => ({ ok: true, output: "" }), kill: () => undefined },
      { language: "lua", projectRoot: ROOT },
    );
    expect(withPid.pid).toBe(4242);
    // A mocked/stub session without a pid must not fabricate one.
    const without = asSessionPort(stub({ ok: true, output: "" }), { language: "lua", projectRoot: ROOT });
    expect(without.pid).toBeUndefined();
  });
});
