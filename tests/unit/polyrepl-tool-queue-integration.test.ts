// RF-QA-04..08 + RNF-QA-04..06 + P-01/P-05/P-06/P-12/P-22/P-23:
// polyreplTool.execute wraps the underlying delegate call in serializeSession
// keyed by projectRoot so concurrent calls on the same cwd are serialized.
//
// Strategy: warm up the Python kernel subprocess via a single cold-boot call
// (which may take 30-60s in test env due to bridge.py subprocess startup +
// ipykernel handshake). After warm-up, fire 3 concurrent print() calls with
// small per-call timeout and assert ordering via captured stdout.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSessionQueueForTests } from "../../src/tools/_session_queue.js";

const WARMUP_TIMEOUT_MS = 120000;
const PER_CALL_TIMEOUT_MS = 120_000;
const ROOT = "/tmp/polyrepl-integration-root";

describe("polyreplTool integration with serializeSession", () => {
  beforeEach(async () => {
    resetSessionQueueForTests();
    vi.resetModules();
    const mod = await import("../../src/tools/polyrepl.js");
    // Restriction 15 exception (b), user-authorized 2026-12-02: this test exercises the Python
    // kernel (`pass`, warm-up); since RF-140 (amended) the default REPL is Lua, so pin Python in ROOT.
    mod.rememberLanguage("python", ROOT);
    (globalThis as { __polyreplTool?: { execute: (...args: unknown[]) => unknown } }).__polyreplTool =
      mod.polyreplTool as { execute: (...args: unknown[]) => unknown };
  });

  afterEach(() => {
    resetSessionQueueForTests();
    vi.resetModules();
    delete (globalThis as { __polyreplTool?: unknown }).__polyreplTool;
  });

  it("Integration-RF-QA-04a: concurrent calls on the same cwd execute sequentially", async () => {
    const polyreplTool = (globalThis as {
      __polyreplTool?: { execute: (...args: unknown[]) => unknown };
    }).__polyreplTool as unknown as { execute: (...args: unknown[]) => unknown };
    expect(polyreplTool).toBeDefined();
    type PolyreplFn = (
      toolCallId: string,
      params: { code: string; timeout_ms?: number },
      signal: undefined,
      onUpdate: undefined,
      ctx: { cwd?: string },
    ) => Promise<{ content: Array<{ type: string; text: string }> }>;
    const fn = polyreplTool.execute as unknown as PolyreplFn;

    // Warm up: trigger Python kernel cold-boot + handshake. After this, the
    // session is cached in the ReplSessionManager so subsequent calls reuse
    // the warm subprocess and finish quickly. Cold-boot under shared test
    // load can intermittently hit the helpersLoadChunk kernel-error path;
    // retry once with a fresh kernel before surfacing the failure.
    let warmup!: { content: Array<{ type: string; text: string }> };
    let warmupOk = false;
    for (let attempt = 1; attempt <= 2 && !warmupOk; attempt++) {
      try {
        warmup = await fn(
          "call-warmup-" + attempt,
          { code: "pass", timeout_ms: WARMUP_TIMEOUT_MS },
          undefined,
          undefined,
          { cwd: ROOT },
        );
        warmupOk = true;
      } catch {
        if (attempt === 2) throw new Error("warmup kernel died twice");
      }
    }
    expect(warmup!.content[0]!.text).toBeDefined();

    // Now fire 3 concurrent calls and verify they serialize.
    const captured: string[] = [];
    const calls: Promise<{ content: Array<{ type: string; text: string }> }>[] = [];
    for (const tag of ["a", "b", "c"]) {
      const p = fn(
        "call-" + tag,
        { code: `print('${tag}')`, timeout_ms: PER_CALL_TIMEOUT_MS },
        undefined,
        undefined,
        { cwd: ROOT },
      );
      calls.push(p);
    }
    for (const p of calls) {
      const r = await p;
      captured.push(r.content[0]!.text);
    }
    // Each envelope must contain its tag (in [OUTPUT] section) and must not
    // contain the prior tag's print() invocation in its raw stdout (proves
    // that the prior call's stdout was fully consumed before this one started).
    expect(captured[0]).toMatch(/'a'/);
    expect(captured[1]).toMatch(/'b'/);
    expect(captured[2]).toMatch(/'c'/);
    expect(captured[1]).not.toMatch(/print\('a'\)/);
    expect(captured[2]).not.toMatch(/print\('b'\)/);
  }, 600_000);
});
