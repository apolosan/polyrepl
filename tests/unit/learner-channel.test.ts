// RF-LEARN-WARM-01: the warm learner channel — ONE persistent Python child per session instead of
// two `execFileSync` cold starts per polyrepl turn (each with `uv` resolution, the
// `learning/__init__` graph and the 25 s timeout budget of `learning-v3.ts`).
//
// The contract under test (the channel owns the policy, the worker handle owns the pipe):
//   * lazy spawn, never eager;
//   * strictly one request in flight, correlated line-for-line;
//   * a timeout poisons the worker (next request respawns) and releases the queue;
//   * an abort releases the queue WITHOUT killing the shared worker (anti-deadlock invariant: a
//     stuck slot would hang every later turn);
//   * protocol noise on one line never kills the worker;
//   * the wire payload is exactly the JSON object `learning/worker.py` expects.
import { describe, expect, it } from "vitest";
import {
  createLearnerChannel,
  resetLearnerChannelForTests,
  type LearnerWorkerHandle,
  type LearnerWorkerOptions,
} from "../../src/repl/learner-channel.js";

interface FakeWorker {
  handle: LearnerWorkerHandle;
  written: string[];
  emit: (line: string) => void;
  exit: (reason: string) => void;
  disposeCount: () => number;
}

/** A worker double: the test drives every line the child would print. */
function fakeWorker(): FakeWorker {
  const written: string[] = [];
  let onLine: (line: string) => void = () => {};
  let onExit: (reason: string) => void = () => {};
  let disposed = 0;
  let exited = false;
  const handle: LearnerWorkerHandle = {
    write(line: string) {
      written.push(line);
    },
    onLine(cb: (line: string) => void) {
      onLine = cb;
    },
    onExit(cb: (reason: string) => void) {
      onExit = cb;
    },
    dispose() {
      disposed += 1;
    },
    get dead() {
      return disposed > 0 || exited;
    },
  };
  return {
    handle,
    written,
    emit: (line) => onLine(line),
    exit: (reason) => {
      exited = true;
      onExit(reason);
    },
    disposeCount: () => disposed,
  };
}

interface Harness {
  workers: FakeWorker[];
  spawned: LearnerWorkerOptions[];
  channel: ReturnType<typeof createLearnerChannel>;
}

function harness(): Harness {
  const workers: FakeWorker[] = [];
  const spawned: LearnerWorkerOptions[] = [];
  const channel = createLearnerChannel({
    command: "/opt/fake/python",
    runtimeDir: "/opt/fake/runtime",
    cwd: "/tmp",
    spawnWorker: (options) => {
      spawned.push(options);
      const worker = fakeWorker();
      workers.push(worker);
      return worker.handle;
    },
  });
  return { workers, spawned, channel };
}

const RECOMMEND = { op: "recommend" as const, projectRoot: "/proj", envText: "env body", topK: 3 };

describe("RF-LEARN-WARM-01: warm learner channel lifecycle", () => {
  it("RF-LEARN-WARM-01.1: lazy spawn, then one worker reused by every later request", async () => {
    resetLearnerChannelForTests();
    const { workers, spawned, channel } = harness();
    expect(spawned).toHaveLength(0); // creating the channel must not start a process

    const first = channel.request(RECOMMEND);
    expect(spawned).toHaveLength(1);
    workers[0]!.emit(JSON.stringify({ ok: true, result: { mode: "recommend", active: true } }));
    expect(await first).toEqual({ ok: true, result: { mode: "recommend", active: true } });

    const second = channel.request({ ...RECOMMEND, topK: 1 });
    expect(spawned).toHaveLength(1); // warm: no second cold start
    workers[0]!.emit(JSON.stringify({ ok: true, result: { mode: "recommend", topK: 1 } }));
    expect(await second).toEqual({ ok: true, result: { mode: "recommend", topK: 1 } });
    expect(workers[0]!.disposeCount()).toBe(0);
  });

  it("RF-LEARN-WARM-01.2: one request in flight — the second line is written only after the first reply", async () => {
    resetLearnerChannelForTests();
    const { workers, channel } = harness();

    const first = channel.request(RECOMMEND);
    const second = channel.request({ ...RECOMMEND, op: "record-turn", score: 7 });
    const worker = workers[0]!;
    expect(worker.written).toHaveLength(1); // serialized on the wire

    worker.emit(JSON.stringify({ ok: true, result: { mode: "recommend" } }));
    expect(await first).toEqual({ ok: true, result: { mode: "recommend" } });
    expect(worker.written).toHaveLength(2); // the queued request now went out
    expect(JSON.parse(worker.written[1]!)).toMatchObject({ op: "record-turn", score: 7 });

    worker.emit(JSON.stringify({ ok: true, result: { mode: "record-turn" } }));
    expect(await second).toEqual({ ok: true, result: { mode: "record-turn" } });
  });

  it("RF-LEARN-WARM-01.3: a timeout poisons the worker, releases the queue and respawns on demand", async () => {
    resetLearnerChannelForTests();
    const { workers, spawned, channel } = harness();

    const timedOut = channel.request(RECOMMEND, { timeoutMs: 5 });
    expect(await timedOut).toEqual({ ok: false, reason: "timeout" });
    expect(workers[0]!.disposeCount()).toBe(1);

    const retried = channel.request(RECOMMEND);
    expect(spawned).toHaveLength(2); // fresh child
    workers[1]!.emit(JSON.stringify({ ok: true, result: { mode: "recommend" } }));
    expect(await retried).toEqual({ ok: true, result: { mode: "recommend" } });
  });

  it("RF-LEARN-WARM-01.4: a dying child fails the pending request and the next one respawns", async () => {
    resetLearnerChannelForTests();
    const { workers, spawned, channel } = harness();

    const pending = channel.request(RECOMMEND);
    workers[0]!.exit("Traceback: ModuleNotFoundError: zstandard");
    expect(await pending).toEqual({ ok: false, reason: "worker exited: Traceback: ModuleNotFoundError: zstandard" });

    const next = channel.request(RECOMMEND);
    expect(spawned).toHaveLength(2);
    workers[1]!.emit(JSON.stringify({ ok: true, result: { mode: "recommend" } }));
    expect(await next).toEqual({ ok: true, result: { mode: "recommend" } });
  });

  it("RF-LEARN-WARM-01.5: aborting one request poisons the worker so no stale answer reaches the next one", async () => {
    resetLearnerChannelForTests();
    const { workers, spawned, channel } = harness();
    const controller = new AbortController();

    const aborted = channel.request(RECOMMEND, { signal: controller.signal });
    controller.abort();
    expect(await aborted).toEqual({ ok: false, reason: "aborted" });
    // RF-NARR-REG (D50): the worker is POISONED on abort. The abandoned job keeps
    // running on it and its late answer would be matched POSITIONALLY to the next
    // request — a wrong result delivered as a valid one. The worker is not reused.
    expect(workers[0]!.disposeCount()).toBe(1);

    const next = channel.request(RECOMMEND);
    expect(spawned).toHaveLength(2); // fresh child — the queue is not deadlocked
    workers[1]!.emit(JSON.stringify({ ok: true, result: { mode: "recommend" } }));
    expect(await next).toEqual({ ok: true, result: { mode: "recommend" } });
  });

  it("RF-LEARN-WARM-01.6: protocol noise on a line degrades that request only", async () => {
    resetLearnerChannelForTests();
    const { workers, spawned, channel } = harness();

    const noisy = channel.request(RECOMMEND);
    workers[0]!.emit("Traceback (most recent call last):");
    expect(await noisy).toEqual({ ok: false, reason: "malformed worker response" });

    const clean = channel.request(RECOMMEND);
    expect(spawned).toHaveLength(1); // same worker, still usable
    workers[0]!.emit(JSON.stringify({ ok: true, result: { mode: "recommend" } }));
    expect(await clean).toEqual({ ok: true, result: { mode: "recommend" } });
  });

  it("RF-LEARN-WARM-01.7: a worker-reported failure is propagated verbatim", async () => {
    resetLearnerChannelForTests();
    const { workers, channel } = harness();
    const pending = channel.request(RECOMMEND);
    workers[0]!.emit(JSON.stringify({ ok: false, error: "ModuleNotFoundError: zstandard" }));
    expect(await pending).toEqual({ ok: false, reason: "ModuleNotFoundError: zstandard" });
  });

  it("RF-LEARN-WARM-01.8: the wire payload is JSON with only the defined fields", async () => {
    resetLearnerChannelForTests();
    const { workers, channel } = harness();
    const pending = channel.request({ op: "record-turn", projectRoot: "/proj", actionText: "act", score: 7 });
    workers[0]!.emit(JSON.stringify({ ok: true, result: {} }));
    await pending;
    expect(JSON.parse(workers[0]!.written[0]!)).toEqual({
      op: "record-turn",
      projectRoot: "/proj",
      actionText: "act",
      score: 7,
    });
  });
});
