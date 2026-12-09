// src/repl/job-notify.ts
//
// RF-3280..RF-3285, RNF-3280 — hybrid push notification for completed jobs.
//
// The ledger is the source of truth (pull on every turn via [QUEUE]). Push is an
// optimization: only test jobs use `deliverAs: "followUp"` + `triggerTurn: true`
// to wake the agent; all others use `nextTurn`. The `notified` flag is written
// BEFORE the sendMessage call so a crash mid-push never loses the fact that we
// tried. No push if `hasPendingMessages()` is true. `waitForIdle()` is NEVER
// called from this handler (only from commands, per Pi.md).

import type { JobRecord } from "./jobs.js";

/** Minimal surface of the pi extension host we need for push. */
export interface PiPushHost {
  /** Send a message to the agent. */
  sendMessage(msg: { deliverAs: "followUp" | "nextTurn"; triggerTurn: boolean }): Promise<void>;
  /** True when the agent has no in-flight turn and no queued auto-continuations. */
  isIdle(): boolean;
  /** True when the agent has a message queued that will produce a turn. */
  hasPendingMessages(): boolean;
}

/**
 * RF-3280..RF-3285: notify all completed jobs that haven't been notified yet.
 * - writes `notified=true` on each record BEFORE any sendMessage
 * - test jobs → followUp + triggerTurn
 * - others → nextTurn (triggerTurn false by definition)
 * - skips if hasPendingMessages() is true
 * - never calls waitForIdle()
 * - sendMessage errors are caught, notified stays true, loop continues
 */
export async function notifyCompletedJobs(
  records: Map<string, JobRecord>,
  host: PiPushHost,
  projectRoot: string,
): Promise<void> {
  const completed = [...records.values()].filter(
    (r) => r.status !== "running" && !r.notified,
  );
  if (completed.length === 0) return;

  // RF-3282: guard against pushing when the agent already has a pending turn
  if (host.hasPendingMessages()) return;

  // RF-3285: mark all as notified atomically in the event loop before any push.
  // RNF-3280: one batched await, not one per record — a per-record await yields to the
  // host event loop 20 times and turns a 2 ms pass into tens of ms inside a busy worker.
  for (const record of completed) record.notified = true;
  await Promise.all(
    completed.map(async (record) => {
      const metaPath = path.join(projectRoot, ".agent", "jobs", record.id, "meta.json");
      try {
        const meta = JSON.parse(await fs.promises.readFile(metaPath, "utf8")) as JobRecord;
        meta.notified = true;
        meta.seq += 1;
        await writeMetaAtomic(metaPath, meta);
      } catch {
        /* if we can't persist the flag, the in-memory flag still prevents re-push */
      }
    }),
  );

  for (const record of completed) {
    const deliverAs = record.kind === "test" ? "followUp" : "nextTurn";
    const triggerTurn = record.kind === "test";
    try {
      await host.sendMessage({ deliverAs, triggerTurn });
    } catch {
      // RF-3284: send failure does not clear notified; next turn will see the flag
    }
  }
}

import * as fs from "node:fs";
import * as path from "node:path";

async function writeMetaAtomic(filePath: string, record: JobRecord): Promise<void> {
  const tmp = filePath + `.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(record, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  await fs.promises.rename(tmp, filePath);
}