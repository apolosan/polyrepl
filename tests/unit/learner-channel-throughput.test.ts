// RF-OS-04 regression: the warm channel must put `throughput` on the wire. Found in production
// data (personalidade, 1 of 171 pairs carried a throughput): the encoder whitelisted fields and
// silently dropped it, so only the cold-CLI fallback ever stored the value.
import { describe, expect, it } from "vitest";
import { createLearnerChannel, resetLearnerChannelForTests, type LearnerWorkerHandle } from "../../src/repl/learner-channel.js";

function channelWithWire() {
  const written: string[] = [];
  const handle: LearnerWorkerHandle = {
    write: (line: string) => { written.push(line); },
    onLine: () => {}, onExit: () => {}, dispose: () => {}, dead: false,
  };
  const channel = createLearnerChannel({ command: "python3", runtimeDir: "/r", cwd: "/tmp", spawnWorker: () => handle });
  return { written, channel };
}
const RECORD = { op: "record-turn" as const, projectRoot: "/p", envText: "e", actionText: "a", score: 5 };

describe("RF-OS-04 warm channel wire carries the turn throughput", () => {
  it.each([[2048], [0.5], [551.9125683060109]])("RF-OS-04: throughput %s B/s reaches the worker line verbatim", (tp) => {
    resetLearnerChannelForTests();
    const { written, channel } = channelWithWire();
    void channel.request({ ...RECORD, throughput: tp }, { timeoutMs: 20 });
    expect(JSON.parse(written[0]!)).toMatchObject({ op: "record-turn", score: 5, throughput: tp });
  });

  it("RNF-OS-02: no throughput -> the key stays off the wire", () => {
    resetLearnerChannelForTests();
    const { written, channel } = channelWithWire();
    void channel.request(RECORD, { timeoutMs: 20 });
    expect(JSON.parse(written[0]!)).not.toHaveProperty("throughput");
  });
});
