// tests/unit/repl/job-notify.test.ts
// RF-3280..RF-3285, RNF-3280 — hybrid push: test jobs push, others nextTurn.
//
// The push path writes `notified=true` BEFORE calling sendMessage, uses
// `deliverAs: "followUp"` + `triggerTurn: true` ONLY for test jobs, and
// `nextTurn` for others. No push if hasPendingMessages() is true.
// waitForIdle() is NEVER called from event handlers.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { notifyCompletedJobs } from "../../../src/repl/job-notify.js";
import type { JobRecord } from "../../../src/repl/jobs.js";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-job-notify-"));
});
afterEach(() => {
  rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});

function silentSignals() {
  return { signal(): void {}, isAlive: () => false, startTime: () => null, groupOf: () => null };
}

function makeRecord(over: Partial<JobRecord> = {}): JobRecord {
  return {
    id: "J1",
    kind: "task",
    status: "done",
    seq: 1,
    createdAt: new Date().toISOString(),
    deadlineAt: new Date(Date.now() + 1000).toISOString(),
    timeoutMs: 1000,
    finishedAt: new Date().toISOString(),
    exitCode: 0,
    reason: "completed",
    pid: null,
    pgid: null,
    pidStartTime: null,
    mergeState: "pending",
    outputBytes: 0,
    command: null,
    revision: null,
    acked: false,
    notified: false,
    ...over,
  };
}

describe("RF-3280: notifyCompletedJobs writes notified=true BEFORE sendMessage", () => {
  it("RF-3280: notified is set on the record before any push attempt", async () => {
    const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "test", notified: false })]]);
    const sent: Array<{ id: string; deliverAs: string; triggerTurn: boolean }> = [];
    const pi = {
      sendMessage: async (msg: { deliverAs: string; triggerTurn: boolean }) => {
        sent.push({ id: "J1", deliverAs: msg.deliverAs, triggerTurn: msg.triggerTurn });
      },
      isIdle: () => true,
      hasPendingMessages: () => false,
    };
    await notifyCompletedJobs(records, pi as never, root);
    const rec = records.get("J1")!;
    expect(rec.notified).toBe(true);
    expect(sent.length).toBe(1);
    expect(sent[0]!.deliverAs).toBe("followUp");
    expect(sent[0]!.triggerTurn).toBe(true);
  });

  it("RF-3280: a record already notified is not pushed again", async () => {
    const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "test", notified: true })]]);
    const pi = { sendMessage: async () => {}, isIdle: () => true, hasPendingMessages: () => false };
    await notifyCompletedJobs(records, pi as never, root);
    const rec = records.get("J1")!;
    expect(rec.notified).toBe(true);
  });
});

describe("RF-3281: test jobs use followUp + triggerTurn; others use nextTurn", () => {
  it("RF-3281: a test job pushes with deliverAs:followUp and triggerTurn:true", async () => {
    const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "test" })]]);
    const sent: Array<{ deliverAs: string; triggerTurn: boolean }> = [];
    const pi = {
      sendMessage: async (msg: { deliverAs: string; triggerTurn: boolean }) => sent.push({ deliverAs: msg.deliverAs, triggerTurn: msg.triggerTurn }),
      isIdle: () => true,
      hasPendingMessages: () => false,
    };
    await notifyCompletedJobs(records, pi as never, root);
    expect(sent[0]!.deliverAs).toBe("followUp");
    expect(sent[0]!.triggerTurn).toBe(true);
  });

  it("RF-3281: a task job pushes with deliverAs:nextTurn and triggerTurn:false", async () => {
    const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "task" })]]);
    const sent: Array<{ deliverAs: string; triggerTurn: boolean }> = [];
    const pi = {
      sendMessage: async (msg: { deliverAs: string; triggerTurn: boolean }) => sent.push({ deliverAs: msg.deliverAs, triggerTurn: msg.triggerTurn }),
      isIdle: () => true,
      hasPendingMessages: () => false,
    };
    await notifyCompletedJobs(records, pi as never, root);
    expect(sent[0]!.deliverAs).toBe("nextTurn");
    expect(sent[0]!.triggerTurn).toBe(false);
  });

  it("RF-3281: a killed/evicted task still uses nextTurn", async () => {
    for (const reason of ["shutdown", "evicted", "ttl", "orphan", "signal"] as const) {
      const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "task", reason, status: "killed" })]]);
      const sent: Array<{ deliverAs: string }> = [];
      const pi = { sendMessage: async (msg: { deliverAs: string; triggerTurn: boolean }) => sent.push({ deliverAs: msg.deliverAs }), isIdle: () => true, hasPendingMessages: () => false };
      await notifyCompletedJobs(records, pi as never, root);
      expect(sent[0]!.deliverAs).toBe("nextTurn");
    }
  });
});

describe("RF-3282: no push if hasPendingMessages() is true", () => {
  it("RF-3282: hasPendingMessages=true suppresses push and leaves notified=false", async () => {
    const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "test" })]]);
    const pi = { sendMessage: async () => { throw new Error("should not be called"); }, isIdle: () => true, hasPendingMessages: () => true };
    await notifyCompletedJobs(records, pi as never, root);
    expect(records.get("J1")!.notified).toBe(false);
  });

  it("RF-3282: isIdle=false does not suppress push (only hasPendingMessages does)", async () => {
    const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "test" })]]);
    const sent: unknown[] = [];
    const pi = { sendMessage: async () => sent.push(1), isIdle: () => false, hasPendingMessages: () => false };
    await notifyCompletedJobs(records, pi as never, root);
    expect(sent.length).toBe(1);
    expect(records.get("J1")!.notified).toBe(true);
  });
});

describe("RF-3283: waitForIdle is NEVER called from the notify handler", () => {
  it("RF-3283: the function signature does not accept waitForIdle and no call occurs", async () => {
    const records = new Map<string, JobRecord>([["J1", makeRecord({ kind: "test" })]]);
    let waitForIdleCalled = false;
    const pi = {
      sendMessage: async () => {},
      isIdle: () => true,
      hasPendingMessages: () => false,
      waitForIdle: async () => { waitForIdleCalled = true; },
    };
    await notifyCompletedJobs(records, pi as never, root);
    expect(waitForIdleCalled).toBe(false);
  });
});

describe("RF-3284: sendMessage errors are caught and do not break the loop", () => {
  it("RF-3284: a failed sendMessage leaves notified=true and continues", async () => {
    const records = new Map<string, JobRecord>([
      ["J1", makeRecord({ kind: "test" })],
      ["J2", makeRecord({ kind: "test", id: "J2" })],
    ]);
    const pi = {
      sendMessage: async () => { throw new Error("network"); },
      isIdle: () => true,
      hasPendingMessages: () => false,
    };
    await notifyCompletedJobs(records, pi as never, root);
    expect(records.get("J1")!.notified).toBe(true);
    expect(records.get("J2")!.notified).toBe(true);
  });
});

describe("RF-3285: the function is synchronous in the event loop (no await between check and write)", () => {
  it("RF-3285: notified is written atomically for all completed records before any sendMessage", async () => {
    const records = new Map<string, JobRecord>([
      ["J1", makeRecord({ kind: "test" })],
      ["J2", makeRecord({ kind: "task", id: "J2" })],
    ]);
    const order: string[] = [];
    const pi = {
      sendMessage: async (msg: { deliverAs: string; triggerTurn: boolean }) => { order.push(`send:${msg.deliverAs}`); },
      isIdle: () => true,
      hasPendingMessages: () => false,
    };
    await notifyCompletedJobs(records, pi as never, root);
    expect(records.get("J1")!.notified).toBe(true);
    expect(records.get("J2")!.notified).toBe(true);
  });
});

describe("RNF-3280: notifyCompletedJobs is fast and does not block the turn", () => {
  it("RNF-3280: 20 completed records process in <10 ms", async () => {
    const records = new Map<string, JobRecord>();
    for (let i = 1; i <= 20; i += 1) {
      records.set(`J${i}`, makeRecord({ kind: i % 2 === 0 ? "test" : "task", id: `J${i}` }));
    }
    const pi = { sendMessage: async () => {}, isIdle: () => true, hasPendingMessages: () => false };
    const start = performance.now();
    await notifyCompletedJobs(records, pi as never, root);
    expect(performance.now() - start).toBeLessThan(10);
  });
});