// tests/unit/session-timeout-policy.test.ts
//
// RF-FIX-LIB-03/04/05: Two-Phase Termination pattern for writeAndCollect.
//
// The 5th parameter `opts.gracefulOnTimeout` distinguishes two policies:
//
//   * opts.gracefulOnTimeout = true  (bootstrap calls: preamble, globalsChunk,
//     helpersLoadChunk, restoreSnippet during session.start())
//     → on timeout: resolve with error, do NOT simulateCrash()
//     → preserves session.child so a retry can re-use the bridge
//
//   * opts.gracefulOnTimeout = false (default; user-code via session.execute())
//     → on timeout: simulateCrash() — SIGKILL bridge + kernel (legacy RNF-02)
//     → next call re-spawns fresh
//
// We override the session's `killGroup` to count invocations — a more
// reliable proxy for "did simulateCrash run?" than vi.spyOn on a class
// prototype method (the spy is bypassed when the method is bound).

import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { LuaReplSession } from "../../src/repl/session.js";

// ---------------------------------------------------------------------------
// Synthetic ChildProcess — has stdin + stdout, emits "exit" on demand.
// ---------------------------------------------------------------------------
function makeFakeChild(): { child: any; emitExit: () => void; emitStdout: (data: string) => void } {
  const ee = new EventEmitter();
  const stdout = new PassThrough();
  const stdin = new PassThrough();
  stdin.write = ((_chunk: any, ..._rest: any[]) => true) as any;
  const child: any = Object.assign(ee, {
    stdout,
    stdin,
    pid: 999_999,
    killed: false,
    kill: (sig?: NodeJS.Signals) => {
      child.killed = true;
      child.killSig = sig ?? "SIGKILL";
      setImmediate(() => child.emit("exit", null, sig ?? "SIGKILL"));
      return true;
    },
    killSig: undefined as NodeJS.Signals | undefined,
  });
  return {
    child,
    emitExit: () => child.emit("exit", null, "SIGKILL"),
    emitStdout: (data: string) => stdout.write(data),
  };
}

// ---------------------------------------------------------------------------
// Build a session WITHOUT calling .start() — we only need in-memory fields.
// Override killGroup to count calls (proxy for "did simulateCrash fire?").
// ---------------------------------------------------------------------------
function freshSessionWithCrashCounter(): { session: LuaReplSession; crashCalls: () => number } {
  const session = new LuaReplSession("/tmp/polyrepl-unit-noop-" + Date.now() + "-" + Math.random());
  let calls = 0;
  // killGroup is called by simulateCrash (when child.pid is set). Counting
  // these calls is the most direct way to detect the legacy RNF-02 SIGKILL.
  (session as any).killGroup = (..._args: any[]) => {
    calls++;
    // Don't actually try to kill the non-existent OS process.
  };
  return { session, crashCalls: () => calls };
}

describe("LuaReplSession.writeAndCollect — Two-Phase Termination timeout policy", () => {
  let session: LuaReplSession | null = null;

  afterEach(() => {
    try { session?.kill(); } catch { /* gone */ }
    session = null;
  });

  // ------------------------------------------------------------------
  // RF-FIX-LIB-03 (RED on current code, GREEN after fix):
  //   opts.gracefulOnTimeout=true on a bootstrap call must NOT call killGroup
  //   (i.e. must NOT trigger simulateCrash's SIGKILL escalation).
  // ------------------------------------------------------------------
  it("RF-FIX-LIB-03: opts.gracefulOnTimeout=true does NOT call killGroup (graceful path)", async () => {
    const { session: s, crashCalls } = freshSessionWithCrashCounter();
    session = s;
    const fake = makeFakeChild();
    (session as any).child = fake.child;
    (session as any).firstReadDone = true;

    const controller = new AbortController();
    const result = await (session as any).writeAndCollect(
      "[==[noop]==]",
      80,
      "graceful-" + Date.now(),
      controller.signal,
      { gracefulOnTimeout: true },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/timed out after 80ms/);
    }
    // RED: on current code this fails because killGroup is always called.
    // GREEN after fix: gracefulOnTimeout=true suppresses the SIGKILL.
    expect(crashCalls()).toBe(0);
    // Bridge survives: session.child still has the fake's pid.
    expect((session as any).child?.pid).toBe(999_999);
  });

  // ------------------------------------------------------------------
  // RF-FIX-LIB-04 (regression sentinel — currently GREEN, must stay GREEN):
  //   opts.gracefulOnTimeout omitted (defaults to false) → user-code timeout
  //   still calls killGroup (legacy RNF-02 behavior preserved).
  // ------------------------------------------------------------------
  it("RF-FIX-LIB-04: default timeout policy (no opts.gracefulOnTimeout) still calls killGroup", async () => {
    const { session: s, crashCalls } = freshSessionWithCrashCounter();
    session = s;
    const fake = makeFakeChild();
    (session as any).child = fake.child;
    (session as any).firstReadDone = true;

    const controller = new AbortController();
    const result = await (session as any).writeAndCollect(
      "[==[infinite-loop]==]",
      80,
      "user-code-" + Date.now(),
      controller.signal,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/timed out after 80ms/);
    }
    // Default policy must still escalate to SIGKILL — the bootstrap path
    // opts in via gracefulOnTimeout:true, but raw user-code does not.
    expect(crashCalls()).toBe(1);
  });

  // ------------------------------------------------------------------
  // RF-FIX-LIB-05: the returned TurnResult shape carries a details.policy
  // discriminator so callers can tell graceful vs hard apart.
  // ------------------------------------------------------------------
  it("RF-FIX-LIB-05.a: details.policy === 'graceful' for opts.gracefulOnTimeout=true", async () => {
    const { session: s } = freshSessionWithCrashCounter();
    session = s;
    const fake = makeFakeChild();
    (session as any).child = fake.child;
    (session as any).firstReadDone = true;

    const controller = new AbortController();
    const resA = await (session as any).writeAndCollect(
      "[==[A]==]",
      50,
      "nA-" + Date.now(),
      controller.signal,
      { gracefulOnTimeout: true },
    );

    expect(resA.ok).toBe(false);
    expect((resA as any).details?.policy).toBe("graceful");
  });

  it("RF-FIX-LIB-05.b: details.policy === 'hard' for default (no gracefulOnTimeout)", async () => {
    const { session: s } = freshSessionWithCrashCounter();
    session = s;
    const fake = makeFakeChild();
    (session as any).child = fake.child;
    (session as any).firstReadDone = true;

    const controller = new AbortController();
    const resB = await (session as any).writeAndCollect(
      "[==[B]==]",
      50,
      "nB-" + Date.now(),
      controller.signal,
    );

    expect(resB.ok).toBe(false);
    expect((resB as any).details?.policy).toBe("hard");
  });

  // ------------------------------------------------------------------
  // RF-FIX-LIB-05.c: backward compatibility — the existing call signature
  // (4 args, no opts) MUST keep working unchanged.
  // ------------------------------------------------------------------
  it("RF-FIX-LIB-05.c: backward-compatible — 4-arg call signature still works (no opts)", async () => {
    const { session: s } = freshSessionWithCrashCounter();
    session = s;
    const fake = makeFakeChild();
    (session as any).child = fake.child;
    (session as any).firstReadDone = true;

    const controller = new AbortController();
    const result = await (session as any).writeAndCollect(
      "[==[legacy]==]",
      50,
      "legacy-" + Date.now(),
      controller.signal,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/timed out after 50ms/);
    }
  });
});
