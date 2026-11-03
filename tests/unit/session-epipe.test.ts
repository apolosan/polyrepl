/**
 * tests/unit/session-epipe.test.ts
 *
 * RF-REPLCORE-08 (jev D22) — FINAL EPIPE GUARD, MINIMAL SCOPE.
 *
 * Shipped defect: `ReplSession.collect()` writes the turn line into the child's stdin
 * unconditionally. When the child is already dead, that write fails with EPIPE on the
 * stdin stream; with no `error` listener on that stream Node re-raises it as an
 * `uncaughtException`, which kills the worker instead of failing the turn.
 *
 * Contract asserted here:
 *   1. the write into a dead child yields the session's NORMAL failure transport
 *      (`{ ok: false, error: "repl process exited before sentinel" }`), never a throw
 *      and never a hang;
 *   2. the stream-level EPIPE never surfaces as an unhandled error;
 *   3. the guard is attached ONCE per child stream (no per-turn listener growth).
 *
 * Deliberately NOT asserted (out of scope for D22): any redesign of the session
 * lifecycle, respawn policy, or the spawn-time `error` event (ENOENT).
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ReplSession, type TurnResult } from "../../src/repl/session.js";

/** `collect()` is private by design; the battery drives the real method, no copy of it. */
interface CollectSurface {
  collect(line: string, timeoutMs: number, nonce: string): Promise<TurnResult>;
}

interface ChildSlot {
  child: unknown;
}

const roots: string[] = [];

function tmpRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-epipe-"));
  roots.push(dir);
  return dir;
}

/** A genuinely dead child: `/bin/true` exits before the read end of stdin can stay open. */
async function deadChild(): Promise<ReturnType<typeof spawn>> {
  const child = spawn("/bin/true", [], { stdio: ["pipe", "pipe", "pipe"] });
  await once(child, "exit");
  return child;
}

afterEach(() => {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("RF-REPLCORE-08: a write into a dead child fails the turn, never the worker", () => {
  it("RF-REPLCORE-08: a dead child's stdin resolves the turn as failed without an unhandled EPIPE", async () => {
    const root = tmpRoot();
    const dead = await deadChild();
    const session = new ReplSession(root);
    (session as unknown as ChildSlot).child = dead;

    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown): void => {
      uncaught.push(err);
    };
    process.on("uncaughtException", onUncaught);
    let result: TurnResult;
    try {
      result = await (session as unknown as CollectSurface).collect("return 1\n", 1000, "nonce-epipe");
      // The EPIPE is delivered on a later tick: give it a window INSIDE the guarded region,
      // otherwise the assertion would pass just because the error had not landed yet.
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    } finally {
      process.off("uncaughtException", onUncaught);
      (session as unknown as ChildSlot).child = null;
      dead.stdin?.destroy();
      dead.stdout?.destroy();
      dead.stderr?.destroy();
    }

    expect(uncaught, "stdin EPIPE must never surface as an unhandled error").toEqual([]);
    // Normal failure transport: the turn resolves (never throws) and never hangs forever.
    // `exited before sentinel` is the primary path (write callback / exit); a timeout is
    // the fallback normal path if the platform never reports the dead write.
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error(`expected a failed turn, got ok with ${result.output.length} bytes`);
    expect(result.error).toMatch(/exited before sentinel|timed out/i);
  });

  it("RF-REPLCORE-08: the stdin guard is attached once per child stream (no per-turn listener growth)", async () => {
    const root = tmpRoot();
    const dead = await deadChild();
    const session = new ReplSession(root);
    const surface = session as unknown as CollectSurface & ChildSlot;
    const stdin = dead.stdin;
    expect(stdin).not.toBeNull();

    try {
      surface.child = dead;
      const first = await surface.collect("return 1\n", 1000, "nonce-once-1");
      expect(first.ok).toBe(false);

      // `onExit` clears the session slot; re-inject the SAME dead stream for a second turn.
      surface.child = dead;
      const second = await surface.collect("return 2\n", 1000, "nonce-once-2");
      expect(second.ok).toBe(false);

      // One guard for the stream's whole life: a second turn must not stack another listener.
      expect(stdin!.listenerCount("error")).toBe(1);
    } finally {
      surface.child = null;
      dead.stdin?.destroy();
      dead.stdout?.destroy();
      dead.stderr?.destroy();
    }
  });
});
